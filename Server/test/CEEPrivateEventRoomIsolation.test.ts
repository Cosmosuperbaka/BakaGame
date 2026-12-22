import { expect, test } from "bun:test";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { character } from "./CEENativeFixtures";

test("two event rooms with the same local team IDs keep independent score, BP, attempts and access", async () => {
  const headers = (id: string) => new Headers({ fixture: id });
  const setup = (matchId: string, other: string) => {
    const seats = ["returning", other].map((userId, i) => ({
      userId,
      seatId: "seat-" + i,
      teamId: "team-" + i,
      name: userId,
    }));
    const roster = createCEEMatchRoster({
      matchId,
      ownerUserId: "owner",
      refereeUserIds: [],
      entrants: seats,
    });
    return new CEEPrivateMatchRuntime({
      matchId,
      roomId: "fixed-" + matchId,
      seats,
      access: new CEEPrivateMatchAccess({ currentUserId: async (h) => h.get("fixture") }, (id) =>
        id === matchId ? roster : null
      ),
      settings: {
        ...createDefaultCEESettings(2026),
        maxAttempts: 1,
        nonstopMode: true,
        syncMode: false,
        timeLimit: 0,
      },
      duel: { teams: ["team-0", "team-1"], rules: { matchPoint: 30 } },
      now: () => 1,
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: { version: "sample", seriesKeyFor: (id) => (id <= 3 ? "series-one" : "other") },
    });
  };
  const a = setup("room-a", "only-a"),
    b = setup("room-b", "only-b");
  const own = headers("owner"),
    returning = headers("returning");
  expect(await b.enter(headers("only-a"))).toBeNull();
  const a1 = (await a.open(own))!.roundId!,
    b1 = (await b.open(own))!.roundId!;
  expect(await a.guess(returning, a1, 2)).not.toBeNull();
  expect(await a.guess(headers("only-a"), a1, 1)).not.toBeNull();
  expect((await a.enter(own))?.duel?.scores).toEqual([1, 3]);
  const a2 = (await a.open(own))!.roundId!;
  expect(await a.guess(returning, a2, 2)).toBeNull();
  expect((await a.enter(returning))?.attempts).toBe(0);
  expect((await b.enter(own))?.duel?.scores).toEqual([0, 0]);
  expect((await b.enter(returning))?.attempts).toBe(0);
  expect(await b.guess(returning, b1, 2)).not.toBeNull();
  expect((await b.enter(returning))?.attempts).toBe(1);
  expect((await a.enter(own))?.duel?.scores).toEqual([1, 3]);
});
