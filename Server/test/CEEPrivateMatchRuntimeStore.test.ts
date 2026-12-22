import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";

const directories: string[] = [];
const stores: CEEPrivateMatchRuntimeStore[] = [];
const matchId = "fixture-match";
const table = "cee_private_match_runtime_v1";
const payload = (events: unknown[], id = matchId) =>
  JSON.stringify({ version: 1, matchId: id, events });

function pathForFixture(): string {
  const directory = mkdtempSync(join(tmpdir(), "cee-runtime-checkpoint-"));
  directories.push(directory);
  return join(directory, "private-runtime.sqlite");
}

function open(path: string, create = false): CEEPrivateMatchRuntimeStore {
  const store = new CEEPrivateMatchRuntimeStore({ path, create });
  stores.push(store);
  return store;
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0)) {
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});

test("explicit creation and durable recovery preserve only the latest journal", () => {
  const path = pathForFixture();
  expect(() => open(path)).toThrow();
  expect(existsSync(path)).toBe(false);
  const first = open(path, true);
  const start = payload([]);
  const latest = payload([{ kind: "fixture" }]);
  expect(first.initialize(matchId, start)).toEqual({ ok: true, generation: 1, revision: 1 });
  expect(first.read("absent")).toBeNull();
  expect(first.save(matchId, { generation: 1, expectedRevision: 1, snapshotJson: latest })).toEqual(
    {
      ok: true,
      generation: 1,
      revision: 2,
    }
  );
  first.close();
  const second = open(path);
  expect(second.read(matchId)).toEqual({ generation: 1, revision: 2, snapshotJson: latest });
  expect(second.initialize(matchId, start)).toEqual({ ok: false, reason: "conflict" });
});

test("rotating generation fences both stale saves and stale recovery claims", () => {
  const path = pathForFixture();
  const first = open(path, true);
  const second = open(path);
  const previous = payload([]);
  first.initialize(matchId, previous);
  expect(second.rotate(matchId, { expectedGeneration: 1, expectedRevision: 1 })).toEqual({
    ok: true,
    generation: 2,
    revision: 2,
    snapshotJson: previous,
  });
  expect(first.rotate(matchId, { expectedGeneration: 1, expectedRevision: 1 })).toEqual({
    ok: false,
    reason: "conflict",
  });
  expect(
    first.save(matchId, { generation: 1, expectedRevision: 2, snapshotJson: previous })
  ).toEqual({
    ok: false,
    reason: "conflict",
  });
  const next = payload([{ kind: "new" }]);
  expect(second.save(matchId, { generation: 2, expectedRevision: 2, snapshotJson: next })).toEqual({
    ok: true,
    generation: 2,
    revision: 3,
  });
  expect(first.read(matchId)).toEqual({ generation: 2, revision: 3, snapshotJson: next });
});

test("a rejected SQLite write cannot partially update the journal, generation, or revision", () => {
  const path = pathForFixture();
  const store = open(path, true);
  const start = payload([]);
  store.initialize(matchId, start);
  const raw = new Database(path);
  try {
    raw.exec(
      `CREATE TRIGGER test_abort BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'fixture'); END`
    );
    expect(() =>
      store.save(matchId, {
        generation: 1,
        expectedRevision: 1,
        snapshotJson: payload([{ kind: "blocked" }]),
      })
    ).toThrow();
    expect(() => store.rotate(matchId, { expectedGeneration: 1, expectedRevision: 1 })).toThrow();
    expect(store.read(matchId)).toEqual({ generation: 1, revision: 1, snapshotJson: start });
    raw.exec("DROP TRIGGER test_abort");
  } finally {
    raw.close();
  }
  store.close();
  expect(open(path).read(matchId)).toEqual({ generation: 1, revision: 1, snapshotJson: start });
});

test("invalid version or identity is neither hydrated nor overwritten", () => {
  const path = pathForFixture();
  const store = open(path, true);
  expect(() => store.initialize(matchId, payload([], "other-match"))).toThrow(
    "Invalid runtime checkpoint envelope"
  );
  expect(store.read(matchId)).toBeNull();
  store.initialize(matchId, payload([]));
  const raw = new Database(path);
  try {
    raw
      .query(`UPDATE ${table} SET snapshot_json = ? WHERE match_id = ?`)
      .run(JSON.stringify({ version: 999, matchId, events: [] }), matchId);
  } finally {
    raw.close();
  }
  expect(() => store.read(matchId)).toThrow("Invalid runtime checkpoint envelope");
  expect(() => store.rotate(matchId, { expectedGeneration: 1, expectedRevision: 1 })).toThrow(
    "Invalid runtime checkpoint envelope"
  );
  expect(() =>
    store.save(matchId, { generation: 1, expectedRevision: 1, snapshotJson: payload([]) })
  ).toThrow("Invalid runtime checkpoint envelope");
});

test("an unrelated SQLite file remains untouched", () => {
  const path = pathForFixture();
  const raw = new Database(path);
  try {
    raw.exec("CREATE TABLE unrelated (id INTEGER PRIMARY KEY); INSERT INTO unrelated VALUES (7);");
    expect(() => open(path, true)).toThrow("Not a dedicated runtime checkpoint database");
    expect(raw.query("SELECT id FROM unrelated").get()).toEqual({ id: 7 });
    expect(raw.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "delete" });
  } finally {
    raw.close();
  }
});
