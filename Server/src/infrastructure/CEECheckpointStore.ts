import { Database } from "bun:sqlite";
import { closeSync, lstatSync, openSync, type Stats } from "node:fs";
import { dirname, resolve } from "node:path";

const BUSY_TIMEOUT_MS = 5000;

export interface CEECheckpoint {
  readonly revision: number;
  readonly snapshotJson: string;
}

export type CEECheckpointWriteResult =
  | { readonly ok: true; readonly revision: number }
  | {
      readonly ok: false;
      readonly reason: "revision-conflict";
      readonly actualRevision: number | null;
    };

interface CheckpointInput {
  readonly expectedRevision: number;
  readonly snapshotJson: string;
}

interface StoredRow {
  readonly revision: unknown;
  readonly snapshot_json: unknown;
}

const ownerOnly = (stat: Stats): boolean =>
  process.platform === "win32" ||
  ((stat.mode & 0o077) === 0 && (process.getuid === undefined || stat.uid === process.getuid()));

function openPrivateFile(path: string, create: boolean): { path: string; empty: boolean } {
  if (typeof path !== "string" || !path.trim() || path === ":memory:" || /^file:/iu.test(path))
    throw new TypeError("An explicit on-disk checkpoint path is required");
  const filename = resolve(path);
  const directory = lstatSync(dirname(filename));
  if (!directory.isDirectory() || !ownerOnly(directory))
    throw new Error("The checkpoint requires an existing private directory");
  if (create) {
    try {
      // Create before asking SQLite to open it so we control POSIX file permissions.
      closeSync(openSync(filename, "wx", 0o600));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
  }
  const file = lstatSync(filename);
  if (!file.isFile() || !ownerOnly(file)) throw new Error("The checkpoint file is not private");
  return { path: filename, empty: file.size === 0 };
}

function requireMatchId(value: string): void {
  if (typeof value !== "string" || !value || value.length > 128 || value !== value.trim())
    throw new TypeError("Invalid opaque checkpoint match ID");
}

function requireSnapshot(value: unknown): asserts value is string {
  if (typeof value !== "string") throw new TypeError("Invalid checkpoint snapshot JSON");
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("Expected an object");
  } catch {
    // JSON.parse errors may include pieces of private input. Do not propagate those messages.
    throw new TypeError("Invalid checkpoint snapshot JSON");
  }
}

function hasCheckpointTable(db: Database): boolean {
  return (
    db
      .query<{ present: number }, []>(
        "SELECT 1 AS present FROM sqlite_schema WHERE type = 'table' AND name = 'cee_checkpoint_v1'"
      )
      .get() !== null
  );
}

function requireSchema(db: Database): void {
  const table = db
    .query<{ strict: number }, []>(
      "SELECT strict FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name = 'cee_checkpoint_v1'"
    )
    .get();
  const columns = db
    .query<{ name: string; type: string; notnull: number; pk: number }, []>(
      "PRAGMA table_info(cee_checkpoint_v1)"
    )
    .all();
  const shapes = columns.map(({ name, type, notnull, pk }) => `${name}:${type}:${notnull}:${pk}`);
  if (
    table?.strict !== 1 ||
    shapes.join(",") !== "match_id:TEXT:1:1,revision:INTEGER:1:0,snapshot_json:TEXT:1:0"
  )
    throw new Error("Invalid checkpoint database layout");
}

/**
 * Isolated checkpoint storage, not a production room/snapshot path.
 * The caller supplies a private directory (including the appropriate ACL on Windows).
 */
export class CEECheckpointStore {
  private readonly db: Database;
  private readonly compareAndSwap: (
    matchId: string,
    input: CheckpointInput
  ) => CEECheckpointWriteResult;
  private closed = false;

  constructor({ path, create = false }: { path: string; create?: boolean }) {
    if (typeof create !== "boolean") throw new TypeError("Invalid checkpoint create option");
    const file = openPrivateFile(path, create);
    const db = new Database(file.path, { create: false, strict: true });
    try {
      db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      const hasTable = hasCheckpointTable(db);
      if (hasTable) requireSchema(db);
      else if (!create || !file.empty) throw new Error("Checkpoint database was not initialized");

      const journal = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = WAL").get();
      if (journal?.journal_mode !== "wal") throw new Error("Checkpoint database requires WAL");
      db.run("PRAGMA synchronous = FULL");
      const sync = db.query<{ synchronous: number }, []>("PRAGMA synchronous").get();
      if (sync?.synchronous !== 2) throw new Error("Checkpoint database requires synchronous FULL");

      if (!hasTable) {
        db.run(`CREATE TABLE IF NOT EXISTS cee_checkpoint_v1 (
          match_id TEXT NOT NULL PRIMARY KEY,
          revision INTEGER NOT NULL CHECK (revision > 0),
          snapshot_json TEXT NOT NULL
        ) STRICT`);
        requireSchema(db);
      }
    } catch (error) {
      db.close();
      throw error;
    }

    this.db = db;
    const tx = db.transaction(
      (matchId: string, input: CheckpointInput): CEECheckpointWriteResult => {
        const current = this.read(matchId);
        if ((current?.revision ?? 0) !== input.expectedRevision)
          return {
            ok: false,
            reason: "revision-conflict",
            actualRevision: current?.revision ?? null,
          };
        const revision = input.expectedRevision + 1;
        const changed = current
          ? db
              .query<never, [number, string, string, number]>(
                "UPDATE cee_checkpoint_v1 SET revision = ?, snapshot_json = ? WHERE match_id = ? AND revision = ?"
              )
              .run(revision, input.snapshotJson, matchId, input.expectedRevision)
          : db
              .query<never, [string, number, string]>(
                "INSERT INTO cee_checkpoint_v1 (match_id, revision, snapshot_json) VALUES (?, ?, ?)"
              )
              .run(matchId, revision, input.snapshotJson);
        if (changed.changes !== 1)
          throw new Error("Checkpoint update did not affect exactly one row");
        return { ok: true, revision };
      }
    );
    // Acquiring the write reservation before reading eliminates stale winners among connections.
    this.compareAndSwap = (matchId, input) => tx.immediate(matchId, input);
  }

  read(matchId: string): CEECheckpoint | null {
    this.assertOpen();
    requireMatchId(matchId);
    const row = this.db
      .query<StoredRow, [string]>(
        "SELECT revision, snapshot_json FROM cee_checkpoint_v1 WHERE match_id = ?"
      )
      .get(matchId);
    if (!row) return null;
    if (typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 1)
      throw new Error("Invalid stored checkpoint revision");
    requireSnapshot(row.snapshot_json);
    return { revision: row.revision, snapshotJson: row.snapshot_json };
  }

  write(
    matchId: string,
    { expectedRevision, snapshotJson }: CheckpointInput
  ): CEECheckpointWriteResult {
    this.assertOpen();
    requireMatchId(matchId);
    if (
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= Number.MAX_SAFE_INTEGER
    )
      throw new RangeError("Invalid expected checkpoint revision");
    requireSnapshot(snapshotJson);
    return this.compareAndSwap(matchId, { expectedRevision, snapshotJson });
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Checkpoint store is closed");
  }
}
