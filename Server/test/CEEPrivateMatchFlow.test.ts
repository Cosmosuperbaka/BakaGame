import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRoom } from "../src/application/CEEPrivateMatchRoom";
import { createCEEPrivateMatchScheduleReader } from "../src/application/CEEPrivateMatchSchedule";
import { createCEEMatchLifecycle } from "../src/domain/CEEMatchLifecycle";
import { CEEPrivateMatchRosterStore } from "../src/infrastructure/CEEPrivateMatchRosterStore";
import { ceePrivateMatchRoutes } from "../src/transport/routes/CEEPrivateMatch";
import { createAccountTestApp } from "./AccountFixtures";

test("native login through private HTTP entry retains the match and seats after roster reopen", async () => {
  let accountTime = Date.now();
  const { service, signIn } = createAccountTestApp({ now: () => accountTime });
  const login = async (qq: string, name: string) => {
    const result = await signIn(qq, name);
    expect(result.response.status).toBe(200);
    const id = await service.currentUserId(new Headers({ cookie: result.cookie }));
    if (!id) throw new Error("Fixture failed to authenticate");
    return { id, cookie: result.cookie };
  };
  const host = await login("100000101", "Organizer");
  const player = await login("100000102", "Player");
  const challenger = await login("100000103", "Challenger");
  const visitor = await login("100000104", "Visitor");
  const matchId = "fixture-match";
  const roomId = "fixture-fixed-room";
  const lifecycle = createCEEMatchLifecycle({
    matchId,
    roomId,
    startAt: 10,
    endAt: 20,
    drainGraceMs: 5,
  });
  let time = 15;
  let scheduleReads = 0;
  const directory = mkdtempSync(join(tmpdir(), "bakagame-match-flow-test-"));
  let store = new CEEPrivateMatchRosterStore({ directory });
  try {
    store.save({
      matchId,
      ownerUserId: host.id,
      refereeUserIds: [],
      entrants: [
        { userId: player.id, seatId: "seat-1", teamId: "red" },
        { userId: challenger.id, seatId: "seat-2", teamId: "blue" },
      ],
    });
    store.close();
    store = new CEEPrivateMatchRosterStore({ directory });
    const access = new CEEPrivateMatchAccess(service, (id) => store.load(id));
    const reader = createCEEPrivateMatchScheduleReader(
      (id) => {
        scheduleReads++;
        return id === matchId ? lifecycle : null;
      },
      () => time
    );
    const app = new Elysia().use(ceePrivateMatchRoutes(new CEEPrivateMatchRoom(access, reader)));
    const request = (cookie: string) =>
      app.handle(
        new Request(`http://localhost/api/cee/private-matches/${matchId}`, { headers: { cookie } })
      );
    const denied = await request(visitor.cookie);
    expect(denied.status).toBe(404);
    expect(await denied.json()).toEqual({ error: "not_found" });
    expect(scheduleReads).toBe(0);
    const expected = {
      matchId,
      roomId,
      phase: "open",
      role: "player",
      seatId: "seat-1",
      teamId: "red",
    };
    expect(await (await request(player.cookie)).json()).toEqual(expected);
    expect(await (await request(challenger.cookie)).json()).toEqual({
      ...expected,
      seatId: "seat-2",
      teamId: "blue",
    });
    accountTime += 61_000;
    const rejoined = await login("100000102", "Player");
    expect(await (await request(rejoined.cookie)).json()).toEqual(expected);
    time = 25;
    expect(await (await request(rejoined.cookie)).json()).toEqual({
      ...expected,
      phase: "archive",
    });
    expect((await request(visitor.cookie)).status).toBe(404);
  } finally {
    store.close();
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});
