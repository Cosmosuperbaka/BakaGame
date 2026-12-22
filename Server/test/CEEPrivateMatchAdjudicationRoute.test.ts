import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import {
  ceePrivateMatchAdjudicationRoutes,
  type CEEPrivateMatchAdjudicationReceipt,
  type CEEPrivateMatchAdjudicationRequest,
} from "../src/transport/routes/CEEPrivateMatchAdjudication";
import { ceePrivateMatchBroadcastReleaseRoutes } from "../src/transport/routes/CEEPrivateMatchBroadcastRelease";

test("durable adjudication requires owner, origin, CAS cursor and stable receipt; no legacy downgrade", async () => {
  const origin = "http://organizer.test";
  const base = `${origin}/api/cee/private-matches/durable`;
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({
      matchId,
      grant: (userId) =>
        userId === "owner"
          ? { role: "owner" }
          : userId === "referee"
            ? { role: "referee" }
            : userId === "player"
              ? { role: "player", seatId: "fixed" }
              : undefined,
    })
  );
  let revision = 4;
  let bpResetEpoch = 0;
  let reads = 0;
  let writes = 0;
  let legacy = 0;
  const receipts = new Map<
    string,
    { request: CEEPrivateMatchAdjudicationRequest; reply: CEEPrivateMatchAdjudicationReceipt }
  >();
  const mutate = async (
    kind: CEEPrivateMatchAdjudicationReceipt["kind"],
    request: CEEPrivateMatchAdjudicationRequest
  ) => {
    if (request.operationId === "uncertain") throw new Error("never expose storage details");
    const seen = receipts.get(request.operationId);
    if (seen)
      return seen.reply.kind === kind &&
        seen.request.roundId === request.roundId &&
        seen.request.expectedRevision === request.expectedRevision
        ? seen.reply
        : null;
    if (request.roundId !== "round-7" || request.expectedRevision !== revision) return null;
    if (kind === "bp-reset") bpResetEpoch++;
    writes++;
    const reply = {
      kind,
      operationId: request.operationId,
      roundId: request.roundId,
      revision: ++revision,
      bpResetEpoch,
      secret: "never on wire",
    };
    receipts.set(request.operationId, { request, reply });
    return reply;
  };
  const adapter = {
    lookupAdjudicationReceipt: async (_: Headers, id: string) =>
      id === "unavailable"
        ? Promise.reject(new Error("Private details"))
        : (receipts.get(id)?.reply ?? null),
    readAdjudication: async () => ({
      roundId: "round-7",
      revision,
      bpResetEpoch,
      canReset: true,
      canReveal: true,
    }),
    resetBP: async (_: Headers, request: CEEPrivateMatchAdjudicationRequest) =>
      mutate("bp-reset", request),
    publishAnswer: async (_: Headers, request: CEEPrivateMatchAdjudicationRequest) =>
      mutate("answer-publish", request),
  };
  const find = (id: string) => {
    reads++;
    return id === "durable" ? adapter : undefined;
  };
  const app = new Elysia().use(ceePrivateMatchAdjudicationRoutes(access, find, origin)).use(
    ceePrivateMatchBroadcastReleaseRoutes(
      access,
      () => {
        legacy++;
        return true;
      },
      origin,
      find
    )
  );
  const get = (id: string) =>
    app.handle(new Request(`${base}/adjudication`, { headers: { cookie: id } }));
  const post = (route: string, id: string, body: unknown, source = origin, matchBase = base) =>
    app.handle(
      new Request(`${matchBase}/${route}`, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { cookie: id, origin: source, "content-type": "application/json" },
      })
    );
  const reset = { operationId: "reset-7", roundId: "round-7", expectedRevision: 4 };
  for (const denied of [
    () => get("capture"),
    () => get("referee"),
    () => post("bp-reset", "player", reset),
    () => post("bp-reset", "owner", reset, "http://foreign.test"),
    () => post("broadcast-release", "capture", reset),
  ]) {
    const reply = await denied();
    expect(reply.status).toBe(404);
    expect(reply.headers.get("cache-control")).toBe("private, no-store");
    expect(await reply.json()).toEqual({ error: "not_found" });
  }
  expect(reads).toBe(0);
  expect(await (await get("owner")).json()).toEqual({
    roundId: "round-7",
    revision: 4,
    bpResetEpoch: 0,
    canReset: true,
    canReveal: true,
  });
  expect((await post("bp-reset", "owner", { ...reset, extra: "forged" })).status).toBe(404);
  expect((await post("broadcast-release", "owner", { expectedRevision: 4 })).status).toBe(404);
  expect(legacy).toBe(0);
  const first = await post("bp-reset", "owner", reset);
  const expected = {
    kind: "bp-reset",
    operationId: "reset-7",
    roundId: "round-7",
    revision: 5,
    bpResetEpoch: 1,
  };
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual(expected);
  expect(await (await post("bp-reset", "owner", reset)).json()).toEqual(expected);
  expect((await post("bp-reset", "owner", { ...reset, expectedRevision: 5 })).status).toBe(404);
  expect((await post("broadcast-release", "owner", reset)).status).toBe(404);
  const reveal = { operationId: "reveal-7", roundId: "round-7", expectedRevision: 5 };
  const published = await post("broadcast-release", "owner", reveal);
  expect(published.status).toBe(200);
  expect(await published.json()).toEqual({
    kind: "answer-publish",
    operationId: "reveal-7",
    roundId: "round-7",
    revision: 6,
    bpResetEpoch: 1,
  });
  const lookup = (actor: string, id: string, source?: string, matchBase = base) =>
    app.handle(
      new Request(`${matchBase}/adjudication/receipts/${id}`, {
        headers: { cookie: actor, ...(source ? { origin: source } : {}) },
      })
    );
  const fetched = await lookup("owner", "reveal-7");
  expect(fetched.status).toBe(200);
  expect(fetched.headers.get("cache-control")).toBe("private, no-store");
  expect(await fetched.json()).toEqual({
    kind: "answer-publish",
    operationId: "reveal-7",
    revision: 6,
    bpResetEpoch: 1,
  });
  const lookupsBeforeDenied = reads;
  for (const response of await Promise.all([
    lookup("player", "reveal-7"),
    lookup("referee", "reveal-7"),
    lookup("owner", "bad%2Fop"),
    lookup("owner", "reveal-7", "http://foreign.test"),
  ])) {
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  }
  expect(reads).toBe(lookupsBeforeDenied);
  expect((await lookup("owner", "missing")).status).toBe(404);
  expect(
    (await lookup("owner", "reveal-7", undefined, `${origin}/api/cee/private-matches/legacy`))
      .status
  ).toBe(404);
  const unavailable = await lookup("owner", "unavailable");
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({ error: "outcome_unknown" });
  const uncertain = await post("bp-reset", "owner", { ...reset, operationId: "uncertain" });
  expect(uncertain.status).toBe(503);
  expect(await uncertain.json()).toEqual({ error: "outcome_unknown" });
  expect(writes).toBe(2);
  expect(
    (
      await post(
        "broadcast-release",
        "owner",
        { expectedRevision: 4 },
        origin,
        `${origin}/api/cee/private-matches/legacy`
      )
    ).status
  ).toBe(204);
  expect(legacy).toBe(1);
});
