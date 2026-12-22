import { expect, test } from "bun:test";
import { Elysia } from "elysia";

import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRoom } from "../src/application/CEEPrivateMatchRoom";
import { ceePrivateMatchRoutes } from "../src/transport/routes/CEEPrivateMatch";

test("private match route is opt-in and checks the account roster before resolving the room", async () => {
  let roomReads = 0;
  const access = new CEEPrivateMatchAccess(
    {
      currentUserId: async (headers) => {
        const session = headers.get("cookie");
        if (session === "session=test-player") return "account-player";
        if (session === "session=test-owner") return "account-owner";
        if (session === "session=test-referee") return "account-referee";
        return session === "session=test-outsider" ? "account-outsider" : null;
      },
    },
    (matchId) =>
      matchId !== "match-1"
        ? null
        : {
            matchId,
            grant: (userId) => {
              if (userId === "account-owner") return { role: "owner" };
              if (userId === "account-referee") return { role: "referee" };
              if (userId === "account-player") {
                return { role: "player", seatId: "seat-1", teamId: "blue" };
              }
            },
          }
  );
  let phase: "open" | "archive" = "open";
  const room = new CEEPrivateMatchRoom(access, (matchId) => {
    roomReads += 1;
    return { matchId, roomId: "fixed-room", phase, answer: "private" };
  });
  const app = new Elysia().use(ceePrivateMatchRoutes(room));
  const request = (matchId: string, session?: string) =>
    new Request(`http://localhost/api/cee/private-matches/${matchId}`, {
      headers: session ? { cookie: `session=${session}` } : undefined,
    });

  expect((await new Elysia().handle(request("match-1", "test-owner"))).status).toBe(404);
  for (const denied of [
    request("match-1"),
    request("match-1", "test-outsider"),
    request("missing", "test-owner"),
  ]) {
    const reply = await app.handle(denied);
    expect(reply.status).toBe(404);
    expect(reply.headers.get("cache-control")).toBe("private, no-store");
    expect(await reply.json()).toEqual({ error: "not_found" });
  }
  expect(roomReads).toBe(0);

  const entry = { matchId: "match-1", roomId: "fixed-room", phase: "open" };
  const player = { ...entry, role: "player", seatId: "seat-1", teamId: "blue" };
  for (const [session, expected] of [
    ["test-player", player],
    ["test-owner", { ...entry, role: "owner" }],
    ["test-referee", { ...entry, role: "referee" }],
    ["test-player", player],
  ] as const) {
    const reply = await app.handle(request("match-1", session));
    expect(reply.status).toBe(200);
    expect(reply.headers.get("cache-control")).toBe("private, no-store");
    expect(await reply.json()).toEqual(expected);
  }

  phase = "archive";
  expect(await (await app.handle(request("match-1", "test-player"))).json()).toEqual({
    ...player,
    phase: "archive",
  });
});
