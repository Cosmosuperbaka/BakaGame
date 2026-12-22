import { Database } from "bun:sqlite";
import { closeSync, lstatSync, openSync, type Stats } from "node:fs";
import { parse, resolve } from "node:path";

const tableName = "cee_private_match_runtime_v1";
const maxSnapshotLength = 16 * 1024 * 1024;

export interface RuntimeCheckpointCursor {
  readonly generation: number;
  readonly revision: number;
}

export interface RuntimeCheckpoint extends RuntimeCheckpointCursor {
  readonly snapshotJson: string;
}

type Conflict = Readonly<{ ok: false; reason: "conflict" }>;
type Written = Readonly<RuntimeCheckpointCursor & { ok: true }>;
type Rotated = Readonly<RuntimeCheckpoint & { ok: true }>;
type Expected = Readonly<{ expectedGeneration: number; expectedRevision: number }>;
type Save = Readonly<{ generation: number; expectedRevision: number; snapshotJson: string }>;

const conflict: Conflict = Object.freeze({ ok: false, reason: "conflict" });

function isPrivate(stat: Stats): boolean {
  // On Windows the explicit private directory provisioning must supply its ACL.
  return (
    process.platform === "win32" ||
    ((stat.mode & 0o077) === 0 && (process.getuid === undefined || stat.uid === process.getuid()))
  );
}

function resolvePrivatePath(path: string, create: boolean): { filename: string; empty: boolean } {
  if (!path || path.trim() !== path || path === ":memory:" || /^file:/iu.test(path)) {
    throw new TypeError("A dedicated on-disk runtime checkpoint path is required");
  }
  const fullPath = resolve(path);
  const directory = lstatSync(parse(fullPath).dir);
  if (!directory.isDirectory() || !isPrivate(directory)) {
    throw new Error("A private runtime checkpoint directory is required");
  }
  if (create) {
    try {
      closeSync(openSync(fullPath, "wx", 0o600));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
  const file = lstatSync(fullPath);
  if (!file.isFile() || !isPrivate(file))
    throw new Error("Invalid private runtime checkpoint file");
  if (!create && file.size === 0) throw new Error("Runtime checkpoint was not initialized");
  return { filename: fullPath, empty: file.size === 0 };
}

function requireMatchId(matchId: string): void {
  if (
    typeof matchId !== "string" ||
    !matchId ||
    matchId.length > 128 ||
    matchId.trim() !== matchId
  ) {
    throw new TypeError("Invalid checkpoint match ID");
  }
}

function requireSnapshot(matchId: string, json: unknown): asserts json is string {
  if (typeof json === "string" && json.length > 0 && json.length <= maxSnapshotLength) {
    try {
      const envelope: unknown = JSON.parse(json);
      if (
        envelope &&
        typeof envelope === "object" &&
        !Array.isArray(envelope) &&
        Object.hasOwn(envelope, "version") &&
        "version" in envelope &&
        (envelope.version === 1 || envelope.version === 2) &&
        Object.hasOwn(envelope, "matchId") &&
        "matchId" in envelope &&
        envelope.matchId === matchId
      )
        return;
    } catch {
      // Never echo native journal entries, including answer or participant data, in an error.
    }
  }
  throw new Error("Invalid runtime checkpoint envelope");
}

function isCounter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function matchesCursor(row: RuntimeCheckpoint | null, generation: number, revision: number) {
  return row?.generation === generation && row.revision === revision;
}

function advance(value: number): number {
  if (!isCounter(value) || value >= Number.MAX_SAFE_INTEGER) {
    throw new RangeError("Runtime checkpoint counter exhausted");
  }
  return value + 1;
}

function requireSchema(db: Database): void {
  const layout = db
    .query<{ strict: number }, [string]>(
      "SELECT strict FROM pragma_table_list WHERE schema = 'main' AND name = ?"
    )
    .get(tableName);
  const columns = db
    .query<{ name: string; type: string; notnull: number; pk: number }, []>(
      `PRAGMA table_info(${tableName})`
    )
    .all();
  const fields = columns.map(({ name, type, notnull, pk }) => `${name}:${type}:${notnull}:${pk}`);
  if (
    layout?.strict !== 1 ||
    fields.join(",") !==
      "match_id:TEXT:1:1,generation:INTEGER:1:0,revision:INTEGER:1:0,snapshot_json:TEXT:1:0"
  )
    throw new Error("Unexpected runtime checkpoint database layout");
}

function setupDatabase(db: Database, create: boolean): void {
  db.run("PRAGMA busy_timeout = 5000");
  const existing = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_schema WHERE type IN ('table','view','trigger') AND name NOT LIKE 'sqlite_%'"
    )
    .all();
  if (existing.length === 0 && create) {
    db.run(`CREATE TABLE IF NOT EXISTS ${tableName} (
      match_id TEXT NOT NULL PRIMARY KEY,
      generation INTEGER NOT NULL CHECK (generation > 0),
      revision INTEGER NOT NULL CHECK (revision >= generation),
      snapshot_json TEXT NOT NULL
    ) STRICT`);
  } else if (existing.length !== 1 || existing[0]?.name !== tableName) {
    throw new Error("Not a dedicated runtime checkpoint database");
  }
  requireSchema(db);
  const journal = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = WAL").get();
  if (journal?.journal_mode !== "wal") throw new Error("Runtime checkpoint database requires WAL");
  db.run("PRAGMA synchronous = FULL");
  const sync = db.query<{ synchronous: number }, []>("PRAGMA synchronous").get();
  if (sync?.synchronous !== 2) throw new Error("Runtime checkpoint requires synchronous FULL");
  const check = db.query<{ quick_check: string }, []>("PRAGMA quick_check(1)").get();
  if (check?.quick_check !== "ok") throw new Error("Runtime checkpoint integrity check failed");
}

/**
 * Isolated opt-in process recovery. Old writers are fenced when a restored process rotates
 * ownership. A runtime must stop serving if its CAS is rejected or a database operation throws.
 */
export class CEEPrivateMatchRuntimeStore {
  private readonly db: Database;
  private closed = false;

  constructor({ path, create = false }: { path: string; create?: boolean }) {
    if (typeof create !== "boolean")
      throw new TypeError("Invalid runtime checkpoint create option");
    const { filename, empty } = resolvePrivatePath(path, create);
    const db = new Database(filename, { create: false, strict: true });
    try {
      setupDatabase(db, create && empty);
    } catch (error) {
      db.close();
      throw error;
    }
    this.db = db;
  }

  read(matchId: string): RuntimeCheckpoint | null {
    this.assertOpen();
    requireMatchId(matchId);
    const row = this.db
      .query<{ generation: unknown; revision: unknown; snapshot_json: unknown }, [string]>(
        `SELECT generation, revision, snapshot_json FROM ${tableName} WHERE match_id = ?`
      )
      .get(matchId);
    if (!row) return null;
    const { generation, revision, snapshot_json: snapshotJson } = row;
    if (!isCounter(generation) || !isCounter(revision) || generation > revision) {
      throw new Error("Invalid runtime checkpoint counters");
    }
    requireSnapshot(matchId, snapshotJson);
    return Object.freeze({ generation, revision, snapshotJson });
  }

  initialize(matchId: string, snapshotJson: string): Written | Conflict {
    this.assertOpen();
    requireMatchId(matchId);
    requireSnapshot(matchId, snapshotJson);
    return this.db
      .transaction(() => {
        if (this.read(matchId)) return conflict;
        const changed = this.db
          .query(
            `INSERT INTO ${tableName} (match_id, generation, revision, snapshot_json) VALUES (?, 1, 1, ?)`
          )
          .run(matchId, snapshotJson);
        if (changed.changes !== 1) throw new Error("Runtime checkpoint was not initialized");
        return Object.freeze({ ok: true as const, generation: 1, revision: 1 });
      })
      .immediate();
  }

  save(matchId: string, { generation, expectedRevision, snapshotJson }: Save): Written | Conflict {
    this.assertOpen();
    requireMatchId(matchId);
    requireSnapshot(matchId, snapshotJson);
    if (!isCounter(generation)) throw new RangeError("Invalid runtime checkpoint generation");
    const revision = advance(expectedRevision);
    return this.db
      .transaction(() => {
        if (!matchesCursor(this.read(matchId), generation, expectedRevision)) return conflict;
        this.update(matchId, { generation, revision, snapshotJson }, generation, expectedRevision);
        return Object.freeze({ ok: true as const, generation, revision });
      })
      .immediate();
  }

  /** Atomically take ownership of an existing valid checkpoint without changing its state. */
  rotate(matchId: string, { expectedGeneration, expectedRevision }: Expected): Rotated | Conflict {
    this.assertOpen();
    requireMatchId(matchId);
    const generation = advance(expectedGeneration);
    const revision = advance(expectedRevision);
    return this.db
      .transaction(() => {
        const row = this.read(matchId);
        if (!row || !matchesCursor(row, expectedGeneration, expectedRevision)) return conflict;
        const snapshot = { generation, revision, snapshotJson: row.snapshotJson };
        this.update(matchId, snapshot, expectedGeneration, expectedRevision);
        return Object.freeze({ ok: true as const, ...snapshot });
      })
      .immediate();
  }

  private update(
    matchId: string,
    next: RuntimeCheckpoint,
    generation: number,
    revision: number
  ): void {
    const changed = this.db
      .query(
        `UPDATE ${tableName} SET generation = ?, revision = ?, snapshot_json = ?
        WHERE match_id = ? AND generation = ? AND revision = ?`
      )
      .run(next.generation, next.revision, next.snapshotJson, matchId, generation, revision);
    if (changed.changes !== 1) throw new Error("Runtime checkpoint was not committed");
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Runtime checkpoint store is closed");
  }
}
