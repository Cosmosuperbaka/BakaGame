import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CEEPrivateMatchRuntimeJournal,
  type PrivateRuntimeDuelRulesEvent,
  type PrivateRuntimeEvent,
} from "../src/application/CEEPrivateMatchRuntimeJournal";
import { createCEEMatchDuel } from "../src/domain/CEEMatchDuel";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { character } from "./CEENativeFixtures";

const matchId = "private-fixture";
const identity = "seed-provisioning";
const rosterVersion = "fixture-v1";
const scope = { matchId, identity };
const stores: { store: CEEPrivateMatchRuntimeStore; directory: string }[] = [];

const seed = createCEEMatchDuel().rules;
const csRules = createCEEMatchDuel({ overtime: { mode: "cs" }, resetBPOnOvertime: false }).rules;
const opened = {
  kind: "open",
  roundId: "fixture-round",
  at: 120,
  answer: character(1),
  hints: [],
} as const;

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "cee-rules-journal-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "journal.sqlite"),
    create: true,
  });
  stores.push({ store, directory });
  return store;
}

function rulesEvent(
  expectedRevision: number,
  at: number,
  rules = csRules
): PrivateRuntimeDuelRulesEvent {
  return { kind: "duel-rules", roundId: "pre-first", expectedRevision, at, rules };
}

function writeJournal(store: CEEPrivateMatchRuntimeStore) {
  return new CEEPrivateMatchRuntimeJournal(
    { store, mode: "create", rosterVersion },
    matchId,
    identity,
    () => undefined
  );
}

function restoreJournal(store: CEEPrivateMatchRuntimeStore, events: PrivateRuntimeEvent[] = []) {
  return new CEEPrivateMatchRuntimeJournal(
    { store, mode: "restore", rosterVersion },
    matchId,
    identity,
    (event) => events.push(event)
  );
}

afterEach(() => {
  for (const { store, directory } of stores.splice(0)) {
    store.close();
    for (const entry of readdirSync(directory)) unlinkSync(join(directory, entry));
    rmdirSync(directory);
  }
});

test("legacy static default remains enabled and old journals replay without any rule write", () => {
  const store = fixture();
  const old = writeJournal(store);
  old.append({ ...opened, hints: [] });
  expect(seed.resetBPOnOvertime).toBe(true);
  const before = store.read(matchId);
  expect(JSON.parse(before!.snapshotJson)).toMatchObject({ version: 1, ...scope });
  const events: PrivateRuntimeEvent[] = [];
  restoreJournal(store, events);
  expect(events.map(({ kind }) => kind)).toEqual(["open"]);
  expect(store.read(matchId)?.snapshotJson).toBe(before?.snapshotJson);
});

test("persisted rule edits upgrade the envelope and replay explicit false before native open", () => {
  const store = fixture();
  const writer = writeJournal(store);
  writer.append(rulesEvent(1, 100, seed));
  writer.append(rulesEvent(2, 110, csRules));
  writer.append({ ...opened, hints: [] });
  const saved = store.read(matchId)!;
  const persisted = JSON.parse(saved.snapshotJson);
  expect(persisted).toMatchObject({
    version: 2,
    ...scope,
    events: [
      { kind: "duel-rules", expectedRevision: 1, rules: { resetBPOnOvertime: true } },
      { kind: "duel-rules", expectedRevision: 2, rules: { resetBPOnOvertime: false } },
      { kind: "open" },
    ],
  });
  const events: PrivateRuntimeEvent[] = [];
  const restored = restoreJournal(store, events);
  expect(events.map(({ kind }) => kind)).toEqual(["duel-rules", "duel-rules", "open"]);
  expect(events[1]).toEqual(rulesEvent(2, 110, csRules));
  expect(restored.cursorGeneration).toBe(2);
  expect(restored.cursorRevision).toBe(saved.revision + 1);
});

test("wrong cursor and any rule edit after a native opening do not modify durable state", () => {
  for (const afterOpening of [false, true]) {
    const store = fixture();
    const writer = writeJournal(store);
    if (afterOpening) writer.append({ ...opened, hints: [] });
    const before = store.read(matchId);
    expect(() => writer.append(rulesEvent(2, 125))).toThrow(
      afterOpening
        ? "Durable duel rules changed after opening"
        : "Native adjudication cursor mismatch"
    );
    expect(store.read(matchId)).toEqual(before);
  }
});

test("corrupt v2 rules never claim ownership or replay any fact", () => {
  const { resetBPOnOvertime, ...omittedFlag } = csRules;
  expect(resetBPOnOvertime).toBe(false);
  const invalid = [
    omittedFlag,
    { ...csRules, resetBPOnOvertime: "false" },
    { ...csRules, resetBPOnOvertime: null },
    { ...csRules, overtime: { mode: "cs", target: 4 } },
    { ...csRules, overtime: { mode: "race", target: 0 } },
    { ...csRules, participant: "not-a-rule" },
  ];
  for (const rules of invalid) {
    const store = fixture();
    const writer = writeJournal(store);
    const event = { ...rulesEvent(writer.cursorRevision, 100), rules };
    expect(
      store.save(matchId, {
        generation: writer.cursorGeneration,
        expectedRevision: writer.cursorRevision,
        snapshotJson: JSON.stringify({ version: 2, ...scope, events: [event] }),
      }).ok
    ).toBe(true);
    const before = store.read(matchId);
    const replayed: PrivateRuntimeEvent[] = [];
    expect(() => restoreJournal(store, replayed)).toThrow();
    expect(replayed).toHaveLength(0);
    expect(store.read(matchId)).toEqual(before);
  }
});
