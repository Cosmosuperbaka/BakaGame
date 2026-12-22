import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmdirSync, unlinkSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CEEMatchRosterManifest } from "../src/domain/CEEMatchRoster";
import { CEEPrivateMatchRosterStore } from "../src/infrastructure/CEEPrivateMatchRosterStore";

const scratch = new Map<string, Set<CEEPrivateMatchRosterStore>>();

function setup(directory = mkdtempSync(join(tmpdir(), "bakagame-roster-test-"))) {
  const store = new CEEPrivateMatchRosterStore({ directory });
  const stores = scratch.get(directory) ?? new Set();
  stores.add(store);
  scratch.set(directory, stores);
  return {
    store,
    directory,
    close() {
      store.close();
      stores.delete(store);
    },
  };
}

afterEach(() => {
  for (const [directory, stores] of scratch) {
    for (const store of stores) store.close();
    for (const name of readdirSync(directory)) unlinkSync(join(directory, name));
    rmdirSync(directory);
  }
  scratch.clear();
});

const fixture: CEEMatchRosterManifest = {
  matchId: "future-event",
  ownerUserId: "account-owner",
  refereeUserIds: ["account-ref"],
  entrants: [{ userId: "account-p1", seatId: "seat-a", teamId: "team-1" }],
};

test("latest roster and its stable seats survive closing and reopening the store", () => {
  const first = setup();
  first.store.save(fixture);
  const previous = first.store.load(fixture.matchId);
  first.store.save({ ...fixture, refereeUserIds: ["account-new-ref"] });
  expect(previous?.grant("account-ref")).toEqual({ role: "referee" });
  first.close();

  const { store } = setup(first.directory);
  const restored = store.load(fixture.matchId);
  expect(restored?.matchId).toBe(fixture.matchId);
  expect(restored?.grant("account-owner")).toEqual({ role: "owner" });
  expect(restored?.grant("account-ref")).toBeUndefined();
  expect(restored?.grant("account-new-ref")).toEqual({ role: "referee" });
  expect(restored?.grant("account-p1")).toEqual({
    role: "player",
    seatId: "seat-a",
    teamId: "team-1",
  });
  expect(restored?.grant(undefined)).toBeUndefined();
  expect(store.load(fixture.matchId)?.grant("account-p1")).toBeDefined();
  expect(store.load("not-created")).toBeUndefined();
});

test("invalid updates preserve the old roster and match IDs are isolated", () => {
  const { store } = setup();
  store.save(fixture);
  store.save({
    ...fixture,
    matchId: "other-event",
    refereeUserIds: [],
    ownerUserId: "other-owner",
    entrants: [],
  });
  expect(() => store.save({ ...fixture, refereeUserIds: ["account-owner"] })).toThrow();
  expect(store.load(fixture.matchId)?.grant("account-ref")).toEqual({ role: "referee" });
  expect(store.load("other-event")?.grant("account-ref")).toBeUndefined();
});

test("an incompatible durable snapshot fails closed rather than acting as an empty roster", () => {
  const { store, directory } = setup();
  store.save(fixture);
  const raw = new Database(join(directory, "cee-private-match-rosters.sqlite"));
  try {
    raw
      .query("UPDATE match_roster SET manifest = ? WHERE match_id = ?")
      .run(JSON.stringify({ ...fixture, matchId: "different-event" }), fixture.matchId);
    expect(() => store.load(fixture.matchId)).toThrow("Invalid stored match roster");
    raw.query("UPDATE match_roster SET version = 999 WHERE match_id = ?").run(fixture.matchId);
    expect(() => store.load(fixture.matchId)).toThrow("Invalid stored match roster");
  } finally {
    raw.close();
  }
});
