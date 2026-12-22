import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import type { CEEDuelRules } from "../src/domain/CEEMatchDuel";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { character } from "./CEENativeFixtures";

function checkpointFixture(resetEvery?: number) {
  const directory = mkdtempSync(join(tmpdir(), "cee-duel-bp-compat-"));
  const path = join(directory, "runtime.sqlite");
  let store = new CEEPrivateMatchRuntimeStore({ path, create: true });
  const matchId = "duel-settings";
  const roomId = "fixed-duel";
  const rosterVersion = "synthetic-roster";
  const startAt = 100;
  const endAt = 90_000;
  const version = "synthetic-series";
  const teams = ["red", "blue"] as const;
  const seats = [
    { userId: "a", seatId: "seat-a", teamId: "red", name: "Red" },
    { userId: "b", seatId: "seat-b", teamId: "blue", name: "Blue" },
  ];
  const settings = {
    ...createDefaultCEESettings(2026),
    timeLimit: 0,
    syncMode: false,
    maxAttempts: 2,
  };
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "owner",
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    (id) => (id === matchId ? roster : null)
  );
  const headers = (name: string) => new Headers({ fixture: name });
  let now = 1_000;
  return {
    headers,
    get store() {
      return store;
    },
    reopen() {
      store.close();
      store = new CEEPrivateMatchRuntimeStore({ path });
    },
    matchId,
    advance: () => {
      now++;
    },
    make: (mode: "create" | "restore", rules?: Partial<CEEDuelRules>) =>
      new CEEPrivateMatchRuntime({
        matchId,
        roomId,
        access,
        seats,
        settings,
        startAt,
        endAt,
        resetEvery,
        duel: { teams, rules },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        now: () => now,
        catalog: {
          version,
          seriesKeyFor: (id) => (id === 2 || id === 3 ? "shared-wrong-series" : `other-${id}`),
        },
        checkpoint: { store, mode, rosterVersion },
      }),
    writeLegacy: () => {
      // This is the original v1 identity byte layout, before the BP option existed.
      const identity = createHash("sha256")
        .update(
          JSON.stringify({
            rosterVersion,
            seats: seats.map(({ seatId, name, teamId }) => [seatId, name, teamId]),
            matchId,
            roomId,
            catalogVersion: version,
            clues: null,
            rules: {
              seriesPoints: 1,
              exactPoints: 3,
              matchPoint: 30,
              overtime: { mode: "race", target: 4 },
            },
            duelTeams: teams,
            startAt,
            endAt,
            resetEvery: resetEvery ?? null,
            settings: Object.fromEntries(
              Object.entries({ ...settings, nonstopMode: true }).sort(([a], [b]) =>
                a.localeCompare(b)
              )
            ),
          })
        )
        .digest("hex");
      return store.initialize(
        matchId,
        JSON.stringify({ version: 1, matchId, identity, events: [] })
      );
    },
    close: () => {
      store.close();
      for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
      rmdirSync(directory);
    },
  };
}

test("legacy v1 checkpoint restores with omitted or explicit true but rejects actual rule changes", async () => {
  const fixture = checkpointFixture();
  try {
    expect(fixture.writeLegacy()).toMatchObject({ ok: true, generation: 1 });
    const before = fixture.store.read(fixture.matchId);
    expect(() => fixture.make("restore", { resetBPOnOvertime: false })).toThrow();
    expect(() => fixture.make("restore", { matchPoint: 31 })).toThrow();
    expect(fixture.store.read(fixture.matchId)).toEqual(before);
    fixture.reopen();
    const omitted = fixture.make("restore");
    expect((await omitted.readDuelRules(fixture.headers("owner")))?.rules.resetBPOnOvertime).toBe(
      true
    );
    const explicit = fixture.make("restore", { resetBPOnOvertime: true });
    expect((await explicit.readDuelRules(fixture.headers("owner")))?.rules.resetBPOnOvertime).toBe(
      true
    );
    expect(fixture.store.read(fixture.matchId)?.generation).toBe(3);
  } finally {
    fixture.close();
  }
});

for (const resetEvery of [undefined, 1]) {
  test(`explicit false is durable and respects independent periodic reset: ${resetEvery ?? "off"}`, async () => {
    const fixture = checkpointFixture(resetEvery);
    try {
      const rules = { matchPoint: 3, resetBPOnOvertime: false } as const;
      const original = fixture.make("create", rules);
      const owner = fixture.headers("owner");
      const roundId = (await original.open(owner))?.roundId;
      if (!roundId) throw new Error("Expected regulation question");
      fixture.advance();
      await original.guess(fixture.headers("a"), roundId, 2);
      await original.guess(fixture.headers("a"), roundId, 1);
      await original.guess(fixture.headers("b"), roundId, 1);
      expect((await original.enter(owner))?.duel?.phase).toBe("overtime");
      expect(original.broadcastSource().lifecycle.bpResetEpoch).toBe(resetEvery ?? 0);
      const prior = fixture.store.read(fixture.matchId);
      expect(() => fixture.make("restore", { ...rules, resetBPOnOvertime: true })).toThrow();
      expect(() => fixture.make("restore", { ...rules, matchPoint: 4 })).toThrow();
      expect(fixture.store.read(fixture.matchId)).toEqual(prior);
      fixture.reopen();
      const restored = fixture.make("restore", rules);
      expect((await restored.readDuelRules(owner))?.rules.resetBPOnOvertime).toBe(false);
      expect(restored.broadcastSource().lifecycle.bpResetEpoch).toBe(resetEvery ?? 0);
      fixture.advance();
      const nextId = (await restored.open(owner))?.roundId;
      if (!nextId) throw new Error("Expected overtime question");
      const newGuess = await restored.guess(fixture.headers("a"), nextId, 3);
      if (resetEvery) expect(newGuess?.attempts).toBe(1);
      else expect(newGuess).toBeNull();
    } finally {
      fixture.close();
    }
  });
}
