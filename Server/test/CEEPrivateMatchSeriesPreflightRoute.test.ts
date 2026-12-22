import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import {
  ceePrivateMatchSeriesPreflightRoutes,
  type CEEPrivateMatchSeriesPreflight,
} from "../src/transport/routes/CEEPrivateMatchSeriesPreflight";

test("series preflight is owner-only and does not treat unknown, conflicts or empty scope as complete", async () => {
  const origin = "http://operator.test";
  const path = `${origin}/api/cee/private-matches/fixed/series-preflight`;
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({
      matchId,
      grant: (user) =>
        user === "owner"
          ? { role: "owner" }
          : user === "referee"
            ? { role: "referee" }
            : user === "player"
              ? { role: "player", seatId: "private-seat" }
              : undefined,
    })
  );
  const baseCounts = {
    total: 3,
    known: 2,
    conflict: 0,
    cameoOnly: 1,
    unresolved: 0,
    unreviewed: 0,
  };
  let status: CEEPrivateMatchSeriesPreflight["status"] = "unknown";
  let counts = baseCounts;
  let reads = 0;
  const app = new Elysia().use(
    ceePrivateMatchSeriesPreflightRoutes(
      access,
      () => ({
        readSeriesPreflight: () => {
          reads++;
          return {
            catalogVersion: "audit1:verified-v1:" + "a".repeat(64),
            status,
            counts: { ...counts, candidateIds: [100] },
            answerName: "do not emit",
          };
        },
      }),
      origin
    )
  );
  const get = (cookie: string, suffix = "", from?: string) =>
    app.handle(
      new Request(path + suffix, {
        headers: { cookie, ...(from ? { origin: from } : {}) },
      })
    );
  for (const attempted of [
    () => get("player"),
    () => get("referee"),
    () => get("capture"),
    () => get("owner", "?characterId=100"),
    () => get("owner", "", "http://foreign.test"),
  ]) {
    const reply = await attempted();
    expect(reply.status).toBe(404);
    expect(reply.headers.get("cache-control")).toBe("private, no-store");
  }
  expect(reads).toBe(0);
  expect(await (await get("owner")).json()).toEqual({
    catalogVersion: "audit1:verified-v1:" + "a".repeat(64),
    status: "unknown",
    counts: baseCounts,
  });
  status = "complete";
  expect(await (await get("owner")).json()).toMatchObject({ status: "incomplete" });
  counts = { ...baseCounts, known: 3, cameoOnly: 0 };
  expect(await (await get("owner")).json()).toMatchObject({ status: "complete" });
  counts = { ...baseCounts, known: 1, conflict: 1 };
  expect(await (await get("owner")).json()).toMatchObject({ status: "incomplete" });
  counts = { ...baseCounts, total: 0, known: 0, cameoOnly: 0 };
  expect(await (await get("owner")).json()).toMatchObject({ status: "unknown" });
  counts = { ...baseCounts, known: 999 };
  expect((await get("owner")).status).toBe(503);
});
