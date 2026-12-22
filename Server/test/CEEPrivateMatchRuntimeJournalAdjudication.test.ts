import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CEEPrivateMatchRuntimeJournal,
  type PrivateRuntimeAdjudicationEvent,
  type PrivateRuntimeEvent,
} from "../src/application/CEEPrivateMatchRuntimeJournal";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { character } from "./CEENativeFixtures";

const room = "sealed-round";
const matchId = "fixture-match";
const identity = "pinned-roster-and-rules";
const rosterVersion = "roster-v1";
const opened: PrivateRuntimeEvent = {
  kind: "open",
  roundId: room,
  at: 100,
  answer: character(1),
  hints: [],
};
const cleanup: { store: CEEPrivateMatchRuntimeStore; directory: string }[] = [];

function fixture(): CEEPrivateMatchRuntimeStore {
  const directory = mkdtempSync(join(tmpdir(), "bkg-adjudication-journal-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "runtime.sqlite"),
    create: true,
  });
  cleanup.push({ store, directory });
  return store;
}

function journal(store: CEEPrivateMatchRuntimeStore) {
  const result = new CEEPrivateMatchRuntimeJournal(
    { store, mode: "create", rosterVersion },
    matchId,
    identity,
    () => undefined
  );
  result.append(opened);
  return result;
}

function action(
  kind: PrivateRuntimeAdjudicationEvent["kind"],
  operationId: string,
  expectedRevision: number
): PrivateRuntimeAdjudicationEvent {
  return { kind, roundId: room, at: 200, operationId, expectedRevision };
}

afterEach(() => {
  for (const { store, directory } of cleanup.splice(0)) {
    store.close();
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});

test("upgrades a valid v1 journal and replays the original operation cursors after rotation", () => {
  const store = fixture();
  const old = journal(store);
  expect(JSON.parse(store.read(matchId)!.snapshotJson).version).toBe(1);
  const published = {
    ...action("answer-publish", "publish-1", 2),
    arbitraryAnswer: "secret extra",
  };
  old.append(published);
  old.append(action("bp-reset", "reset-1", 3));
  const first = store.read(matchId)!;
  expect(JSON.parse(first.snapshotJson)).toMatchObject({
    version: 2,
    matchId,
    identity,
  });
  expect(first.snapshotJson).not.toContain("arbitraryAnswer");
  expect(first.snapshotJson).not.toContain("secret extra");

  const replayed: PrivateRuntimeEvent[] = [];
  const restored = new CEEPrivateMatchRuntimeJournal(
    { store, mode: "restore", rosterVersion },
    matchId,
    identity,
    (event) => replayed.push(event)
  );
  expect(replayed.slice(1)).toEqual([
    action("answer-publish", "publish-1", 2),
    action("bp-reset", "reset-1", 3),
  ]);
  expect(restored.cursorGeneration).toBe(2);
  expect(restored.cursorRevision).toBe(5);
  restored.append(action("bp-reset", "reset-after-rotation", 5));
  expect(store.read(matchId)?.revision).toBe(6);
});

test("rejects exact duplicates and operation keys reused with a conflicting kind", () => {
  for (const secondKind of ["bp-reset", "answer-publish"] as const) {
    const store = fixture();
    const live = journal(store);
    live.append(action("bp-reset", "same-key", 2));
    const committed = store.read(matchId);
    expect(() => live.append(action(secondKind, "same-key", 3))).toThrow(
      "Duplicate native operation receipt"
    );
    expect(store.read(matchId)).toEqual(committed);
  }
});

test("rejects a second publication for one question even with a new key", () => {
  const store = fixture();
  const live = journal(store);
  live.append(action("answer-publish", "a", 2));
  const committed = store.read(matchId);
  expect(() => live.append(action("answer-publish", "b", 3))).toThrow(
    "Duplicate native answer publication"
  );
  expect(store.read(matchId)).toEqual(committed);
});

test("rejects stale revisions, detached actions and changes while paused without any durable effect", () => {
  for (const variant of ["stale", "detached", "paused"] as const) {
    const store = fixture();
    const live = journal(store);
    if (variant === "paused") live.append({ kind: "pause", roundId: room, at: 150 });
    const committed = store.read(matchId);
    const event = action("bp-reset", "id", variant === "stale" ? 1 : live.cursorRevision);
    expect(() =>
      live.append({ ...event, roundId: variant === "detached" ? "other" : room })
    ).toThrow();
    expect(store.read(matchId)).toEqual(committed);
  }
});

test("corrupt receipt shape, header version, and impossible revision never claim ownership", () => {
  for (const variant of ["legacy", "extra", "revision"] as const) {
    const store = fixture();
    const live = journal(store);
    const good = action("answer-publish", "publish", live.cursorRevision);
    const receipt =
      variant === "extra"
        ? { ...good, answerLabel: "not part of a receipt" }
        : variant === "revision"
          ? { ...good, expectedRevision: 900 }
          : good;
    const corrupt = JSON.stringify({
      version: variant === "legacy" ? 1 : 2,
      matchId,
      identity,
      events: [opened, receipt],
    });
    expect(
      store.save(matchId, {
        generation: live.cursorGeneration,
        expectedRevision: live.cursorRevision,
        snapshotJson: corrupt,
      }).ok
    ).toBe(true);
    const current = store.read(matchId);
    const replayed: PrivateRuntimeEvent[] = [];
    expect(
      () =>
        new CEEPrivateMatchRuntimeJournal(
          { store, mode: "restore", rosterVersion },
          matchId,
          identity,
          (event) => replayed.push(event)
        )
    ).toThrow();
    expect(replayed).toHaveLength(0);
    expect(store.read(matchId)).toEqual(current);
  }
});
