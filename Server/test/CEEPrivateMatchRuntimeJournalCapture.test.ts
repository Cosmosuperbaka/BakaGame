import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CEEPrivateMatchRuntimeJournal,
  type PrivateRuntimeCaptureConfigEvent,
  type PrivateRuntimeEvent,
} from "../src/application/CEEPrivateMatchRuntimeJournal";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { character } from "./CEENativeFixtures";

const matchId = "capture-fixture";
const identity = "pinned-capture-mode";
const rosterVersion = "fixture-roster";
const beforeRound = "between-rounds";
const roundId = "fixture-round";
const cleanup: { directory: string; store: CEEPrivateMatchRuntimeStore }[] = [];

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "bkg-capture-journal-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "private.sqlite"),
    create: true,
  });
  cleanup.push({ directory, store });
  const writer = new CEEPrivateMatchRuntimeJournal(
    { store, mode: "create", rosterVersion },
    matchId,
    identity,
    () => undefined
  );
  return { store, writer };
}

function restore(store: CEEPrivateMatchRuntimeStore, observed: PrivateRuntimeEvent[] = []) {
  return new CEEPrivateMatchRuntimeJournal(
    { store, mode: "restore", rosterVersion },
    matchId,
    identity,
    (event) => observed.push(event)
  );
}

function config(
  expectedRevision = 1,
  overrides: Partial<PrivateRuntimeCaptureConfigEvent> = {}
): PrivateRuntimeCaptureConfigEvent {
  return {
    kind: "capture-config",
    roundId: beforeRound,
    at: 10,
    expectedRevision,
    userId: "fixture-opaque-subject",
    selectionKey: "approved-capture",
    armed: true,
    established: false,
    assignmentGeneration: 1,
    ...overrides,
  };
}

afterEach(() => {
  for (const { directory, store } of cleanup.splice(0)) {
    store.close();
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});

test("neutral historical journal has no fabricated capture state or heartbeat writes", () => {
  const { store, writer } = fixture();
  const before = store.read(matchId);
  writer.assertClock(1);
  writer.assertClock(12);
  writer.assertCurrent();
  expect(store.read(matchId)).toEqual(before);
  const replayed: PrivateRuntimeEvent[] = [];
  const recovered = restore(store, replayed);
  expect(replayed).toEqual([]);
  expect(recovered.lastEvent).toBeUndefined();
  expect(store.read(matchId)?.snapshotJson).toBe(before?.snapshotJson);
});

test("approval state, first establishment and exact earlier hold survive restore without persisting session material", () => {
  const { store, writer } = fixture();
  const candidate = { ...config(), sessionToken: "not-a-journal-field" };
  writer.append(candidate);
  writer.append({ kind: "open", roundId, at: 20, answer: character(1), hints: [] });
  writer.append({ kind: "pause", roundId, at: 25 });
  writer.append({
    kind: "capture-establish",
    roundId,
    at: 34,
    assignmentGeneration: 1,
    pausedAt: 25,
  });
  writer.append({ kind: "resume", roundId, at: 37, pausedAt: 25 });
  const before = store.read(matchId)!;
  expect(JSON.parse(before.snapshotJson)).toMatchObject({ version: 2, matchId, identity });
  expect(before.snapshotJson).not.toContain("sessionToken");
  expect(before.snapshotJson).not.toContain("not-a-journal-field");
  const replayed: PrivateRuntimeEvent[] = [];
  const restored = restore(store, replayed);
  expect(replayed[0]).toEqual(config());
  expect(replayed.slice(-2)).toEqual([
    { kind: "capture-establish", roundId, at: 34, assignmentGeneration: 1, pausedAt: 25 },
    { kind: "resume", roundId, at: 37, pausedAt: 25 },
  ]);
  expect(restored.lastEvent).toEqual({ kind: "resume", roundId, at: 37 });
});

test("assignment generation changes only when switching stable subjects, retaining exact disarm and clear", () => {
  const { store, writer } = fixture();
  writer.append(config());
  writer.append({
    kind: "capture-establish",
    roundId: beforeRound,
    at: 12,
    assignmentGeneration: 1,
  });
  writer.append(config(3, { at: 13, armed: false }));
  writer.append(config(4, { at: 14, userId: "another-approved-subject", assignmentGeneration: 2 }));
  writer.append(
    config(5, {
      at: 15,
      userId: null,
      selectionKey: undefined,
      armed: false,
      assignmentGeneration: 3,
    })
  );
  const replayed: PrivateRuntimeEvent[] = [];
  restore(store, replayed);
  expect(
    replayed.map((event) => "assignmentGeneration" in event && event.assignmentGeneration)
  ).toEqual([1, 1, 1, 2, 3]);
  expect(replayed[4]).toEqual({
    kind: "capture-config",
    roundId: beforeRound,
    at: 15,
    expectedRevision: 5,
    userId: null,
    armed: false,
    established: false,
    assignmentGeneration: 3,
  });
});

test("rejects stale owner cursors, bad assignment generations and repeated establishments without committing", () => {
  for (const wrong of ["cursor", "generation", "duplicate"] as const) {
    const { store, writer } = fixture();
    writer.append(config());
    writer.append({
      kind: "capture-establish",
      roundId: beforeRound,
      at: 12,
      assignmentGeneration: 1,
    });
    const previous = store.read(matchId);
    const event: PrivateRuntimeEvent =
      wrong === "duplicate"
        ? { kind: "capture-establish", roundId: beforeRound, at: 13, assignmentGeneration: 1 }
        : config(wrong === "cursor" ? 2 : 3, { at: 13, assignmentGeneration: 2 });
    expect(() => writer.append(event)).toThrow();
    expect(store.read(matchId)).toEqual(previous);
  }
});

test("a malformed committed binding or rejected capture hold cannot take ownership or alter timer state", () => {
  const { store, writer } = fixture();
  const corrupt = JSON.stringify({
    version: 2,
    matchId,
    identity,
    events: [{ ...config(), userId: null }],
  });
  expect(
    store.save(matchId, {
      generation: writer.cursorGeneration,
      expectedRevision: writer.cursorRevision,
      snapshotJson: corrupt,
    }).ok
  ).toBe(true);
  const before = store.read(matchId);
  const replayed: PrivateRuntimeEvent[] = [];
  expect(() => restore(store, replayed)).toThrow("Invalid durable capture assignment");
  expect(replayed).toEqual([]);
  expect(store.read(matchId)).toEqual(before);

  const timed = fixture();
  timed.writer.append(config());
  timed.writer.append({ kind: "open", roundId, at: 20, answer: character(1), hints: [] });
  timed.writer.append({ kind: "pause", roundId, at: 25 });
  const held = timed.store.read(matchId);
  expect(() =>
    timed.writer.append({
      kind: "capture-establish",
      roundId,
      at: 40,
      assignmentGeneration: 1,
      pausedAt: 30,
    })
  ).toThrow("Capture establishment changed the active hold");
  expect(timed.store.read(matchId)).toEqual(held);
});

test("first capture after restart cannot move an implicit hold forward", () => {
  const { store, writer } = fixture();
  writer.append(config());
  writer.append({ kind: "open", roundId, at: 20, answer: character(1), hints: [] });
  const recovering = restore(store);
  recovering.append({
    kind: "capture-establish",
    roundId,
    at: 40,
    assignmentGeneration: 1,
    pausedAt: 20,
  });
  recovering.append({ kind: "resume", roundId, at: 45, pausedAt: 20 });
  const replayed: PrivateRuntimeEvent[] = [];
  restore(store, replayed);
  expect(replayed.slice(-2)).toEqual([
    { kind: "capture-establish", roundId, at: 40, assignmentGeneration: 1, pausedAt: 20 },
    { kind: "resume", roundId, at: 45, pausedAt: 20 },
  ]);
});
