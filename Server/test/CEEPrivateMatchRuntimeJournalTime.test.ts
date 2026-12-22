import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CEEPrivateMatchRuntimeJournal,
  type PrivateRuntimeEvent,
} from "../src/application/CEEPrivateMatchRuntimeJournal";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { character } from "./CEENativeFixtures";

const matchId = "timed-fixture";
const identity = "verified-static-config";
const rosterVersion = "fixture-roster-v1";
const roundId = "r1";
const opened: PrivateRuntimeEvent = {
  kind: "open",
  roundId,
  at: 100,
  answer: character(1),
  hints: [],
};
const paths: { directory: string; store: CEEPrivateMatchRuntimeStore }[] = [];

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "bkg-timed-journal-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "timed.sqlite"),
    create: true,
  });
  paths.push({ directory, store });
  return store;
}

afterEach(() => {
  for (const { directory, store } of paths.splice(0)) {
    store.close();
    for (const entry of readdirSync(directory)) unlinkSync(join(directory, entry));
    rmdirSync(directory);
  }
});

test("timed journal replays only committed pause, scheduled resume, clock and cancellation", () => {
  const store = fixture();
  const original = new CEEPrivateMatchRuntimeJournal(
    { store, mode: "create", rosterVersion },
    matchId,
    identity,
    () => undefined,
    () => 100
  );
  original.append(opened);
  original.append({ kind: "pause", roundId, at: 120 });
  original.assertClock(160);
  original.append({ kind: "resume", roundId, at: 150, pausedAt: 120 });
  original.append({ kind: "clock", roundId, at: 160 });
  original.append({ kind: "cancel", roundId, at: 180 });
  const events: PrivateRuntimeEvent[] = [];
  const restored = new CEEPrivateMatchRuntimeJournal(
    { store, mode: "restore", rosterVersion },
    matchId,
    identity,
    (event) => events.push(event),
    () => 200
  );
  expect(events.map(({ kind, at }) => [kind, at])).toEqual([
    ["open", 100],
    ["pause", 120],
    ["resume", 150],
    ["clock", 160],
    ["cancel", 180],
  ]);
  expect(events[2]).toEqual({ kind: "resume", roundId, at: 150, pausedAt: 120 });
  expect(restored.lastEvent).toEqual({ kind: "cancel", roundId, at: 180 });
  expect(restored.cursorRevision).toBe(7);
  expect(restored.cursorGeneration).toBe(2);
  expect(() => original.assertCurrent()).toThrow("Native checkpoint writer changed");
});

test("clock rollback during restore must not take ownership of the private match", () => {
  const store = fixture();
  const original = new CEEPrivateMatchRuntimeJournal(
    { store, mode: "create", rosterVersion },
    matchId,
    identity,
    () => undefined
  );
  original.append(opened);
  const before = store.read(matchId);
  let replayed = false;
  expect(
    () =>
      new CEEPrivateMatchRuntimeJournal(
        { store, mode: "restore", rosterVersion },
        matchId,
        identity,
        () => {
          replayed = true;
        },
        () => 99
      )
  ).toThrow("Native checkpoint clock moved backwards");
  expect(replayed).toBe(false);
  expect(store.read(matchId)).toEqual(before);
  original.assertCurrent();
  original.assertClock(110);
  expect(() => original.assertClock(109)).toThrow("Native checkpoint clock moved backwards");
  expect(() => original.assertCurrent()).toThrow("Native checkpoint is unavailable");
});

test("mismatched older identity and malformed ordered facts are rejected without reset", () => {
  const store = fixture();
  const bad = JSON.stringify({
    version: 1,
    matchId,
    identity,
    events: [opened, { kind: "clock", roundId: "detached", at: 120 }],
  });
  store.initialize(matchId, bad);
  const before = store.read(matchId);
  expect(
    () =>
      new CEEPrivateMatchRuntimeJournal(
        { store, mode: "restore", rosterVersion },
        matchId,
        identity,
        () => undefined
      )
  ).toThrow("Detached native journal event");
  expect(
    () =>
      new CEEPrivateMatchRuntimeJournal(
        { store, mode: "restore", rosterVersion },
        matchId,
        "different-verified-config",
        () => undefined
      )
  ).toThrow("Invalid native checkpoint");
  expect(store.read(matchId)).toEqual(before);
});

test("a fact received while paused must not enter the cache or SQLite", () => {
  const store = fixture();
  const original = new CEEPrivateMatchRuntimeJournal(
    { store, mode: "create", rosterVersion },
    matchId,
    identity,
    () => undefined
  );
  original.append(opened);
  original.append({ kind: "pause", roundId, at: 150 });
  const before = store.read(matchId);
  expect(() => original.append({ kind: "clock", roundId, at: 160 })).toThrow(
    "Native journal advanced while paused"
  );
  expect(() => original.assertCurrent()).toThrow("Native checkpoint is unavailable");
  expect(store.read(matchId)).toEqual(before);
});
