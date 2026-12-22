import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  CEEPrivateMatchProvisionService,
  type ProvisionedRuntimeOptions,
} from "../application/CEEPrivateMatchProvisionService";
import { createCEEPrivateMatchProvisionStore } from "./CEEPrivateMatchProvisionStore";
import {
  CEEPrivateMatchRuntimeStore,
  type RuntimeCheckpointCursor,
} from "./CEEPrivateMatchRuntimeStore";

const names = ["provision.sqlite", "gameplay.sqlite", "manifest.json"] as const;
const maxDbBytes = 64 * 1024 * 1024;
const sidecars = ["-journal", "-wal", "-shm"];
type VerifiedConfig = Omit<ProvisionedRuntimeOptions, "checkpoint">;

interface Scope {
  readonly matchId: string;
  /** Same trusted native settings, catalog, and data resolvers as the existing runtime. */
  readonly configure: VerifiedConfig;
}
interface BackupOptions extends Scope {
  readonly provisionPath: string;
  readonly gameplayPath: string;
  readonly artifactDirectory: string;
}
interface RestoreOptions extends Scope {
  readonly artifactDirectory: string;
  readonly restoreDirectory: string;
}
interface Manifest {
  readonly version: 1;
  readonly matchId: string;
  readonly roomId: string;
  readonly rosterRevision: number;
  readonly generation: number;
  readonly revision: number;
  readonly provisionHash: string;
  readonly gameplayHash: string;
}
interface Pair {
  readonly provision: Buffer;
  readonly gameplay: Buffer;
}
interface BackupResult {
  readonly provisionPath: string;
  readonly gameplayPath: string;
  readonly manifestPath: string;
  readonly cursor: RuntimeCheckpointCursor;
}

function absolute(path: string): string {
  if (resolve(path) !== path) throw new Error("A normalized absolute private path is required");
  return path;
}

function privateDirectory(path: string): string {
  const value = absolute(path);
  const stat = lstatSync(value);
  if (
    !stat.isDirectory() ||
    (process.platform !== "win32" && (stat.mode & 0o077) !== 0) ||
    realpathSync(value) !== value
  )
    throw new Error("A private non-linked directory is required");
  return value;
}

function noSidecars(path: string) {
  if (
    sidecars.some((suffix) => {
      try {
        lstatSync(path + suffix);
        return true;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
        throw error;
      }
    })
  )
    throw new Error("Both SQLite stores must be closed and checkpointed");
}

function readFile(path: string, max: number): Buffer {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > max) {
    throw new Error("Invalid private backup file");
  }
  const bytes = readFileSync(path);
  if (bytes.length !== stat.size || bytes.length > max) throw new Error("Backup file changed");
  return bytes;
}

function readPair(provisionPath: string, gameplayPath: string): Pair {
  for (const file of [provisionPath, gameplayPath]) {
    privateDirectory(dirname(absolute(file)));
    noSidecars(file);
  }
  const provision = readFile(provisionPath, maxDbBytes);
  const gameplay = readFile(gameplayPath, maxDbBytes);
  noSidecars(provisionPath);
  noSidecars(gameplayPath);
  return { provision, gameplay };
}

function requireSingleMatch(path: string, matchId: string) {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    const rows = db
      .query<{ match_id: string }, []>("SELECT match_id FROM cee_private_match_runtime_v1 LIMIT 2")
      .all();
    if (rows.length !== 1 || rows[0]?.match_id !== matchId)
      throw new Error("Backup scope must contain exactly one requested match");
  } finally {
    db.close();
  }
}

function writePair(directory: string, pair: Pair) {
  const provisionPath = join(directory, names[0]);
  const gameplayPath = join(directory, names[1]);
  writeFileSync(provisionPath, pair.provision, { flag: "wx", mode: 0o600 });
  writeFileSync(gameplayPath, pair.gameplay, { flag: "wx", mode: 0o600 });
  return { provisionPath, gameplayPath };
}

function inspectReplay(provisionPath: string, gameplayPath: string, scope: Scope) {
  requireSingleMatch(provisionPath, scope.matchId);
  requireSingleMatch(gameplayPath, scope.matchId);
  const store = createCEEPrivateMatchProvisionStore(provisionPath);
  try {
    const journal = new CEEPrivateMatchRuntimeStore({ path: gameplayPath });
    try {
      const record = store.read(scope.matchId);
      const checkpoint = journal.read(scope.matchId);
      if (!record?.sealed || !checkpoint)
        throw new Error("A sealed match with a journal is required");
      const provision = new CEEPrivateMatchProvisionService({
        store,
        accounts: { currentUserId: async () => null },
        mayCreate: () => false,
      });
      // Actual native replay checks the roster/configuration identity and journal events.
      // It may claim a generation on this disposable scratch pair only.
      if (
        !provision.createRuntime(scope.matchId, {
          ...scope.configure,
          checkpoint: { store: journal, mode: "restore" },
        })
      )
        throw new Error("Native backup replay failed");
      return {
        roomId: record.roomId,
        rosterRevision: record.revision,
        generation: checkpoint.generation,
        revision: checkpoint.revision,
      };
    } finally {
      journal.close();
    }
  } finally {
    store.close();
  }
}

function hash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function inspect(pair: Pair, scope: Scope): Manifest {
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), "cee-backup-check-"));
  try {
    const { provisionPath, gameplayPath } = writePair(scratch, pair);
    return {
      version: 1,
      matchId: scope.matchId,
      ...inspectReplay(provisionPath, gameplayPath, scope),
      provisionHash: hash(pair.provision),
      gameplayHash: hash(pair.gameplay),
    };
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

function publish(directory: string, pair: Pair, manifest: Manifest): BackupResult {
  absolute(directory);
  privateDirectory(dirname(directory));
  mkdirSync(directory, { mode: 0o700 }); // Exclusive: never replace an existing target.
  const paths = writePair(directory, pair);
  const manifestPath = join(directory, names[2]);
  // Manifest is the completion marker. Never accept a directory left incomplete by I/O failure.
  writeFileSync(manifestPath, JSON.stringify(manifest), { flag: "wx", mode: 0o600 });
  return {
    ...paths,
    manifestPath,
    cursor: { generation: manifest.generation, revision: manifest.revision },
  };
}

/**
 * Offline operator workflow, not a live SQLite backup. Stop every writer and checkpoint
 * both databases before invoking it. On Windows the operator must provision private ACLs
 * for all containing directories. The explicit one-match scope prevents copying other rosters.
 */
export function createCEEPrivateMatchBackup(options: BackupOptions): BackupResult {
  if (options.provisionPath === options.gameplayPath)
    throw new Error("SQLite store paths must differ");
  const pair = readPair(options.provisionPath, options.gameplayPath);
  const manifest = inspect(pair, options);
  const checked = readPair(options.provisionPath, options.gameplayPath);
  if (!pair.provision.equals(checked.provision) || !pair.gameplay.equals(checked.gameplay))
    throw new Error("SQLite backup inputs changed");
  return publish(options.artifactDirectory, pair, manifest);
}

/** Materialize a validated copy into a new directory; no automatic swap or live writer claim. */
export function restoreCEEPrivateMatchBackup(options: RestoreOptions): BackupResult {
  const directory = privateDirectory(options.artifactDirectory);
  if (existsSync(absolute(options.restoreDirectory)))
    throw new Error("Backup target already exists");
  const entries = readdirSync(directory).sort();
  if (entries.join(",") !== [...names].sort().join(","))
    throw new Error("Unexpected backup artifacts");
  const pair = readPair(join(directory, names[0]), join(directory, names[1]));
  const raw = readFile(join(directory, names[2]), 4096).toString("utf8");
  const error = "Backup manifest or file fingerprints do not match";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(error);
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("matchId" in parsed) ||
    parsed.matchId !== options.matchId ||
    !("provisionHash" in parsed) ||
    parsed.provisionHash !== hash(pair.provision) ||
    !("gameplayHash" in parsed) ||
    parsed.gameplayHash !== hash(pair.gameplay)
  )
    throw new Error(error);
  const manifest = inspect(pair, options);
  if (raw !== JSON.stringify(manifest)) throw new Error(error);
  return publish(options.restoreDirectory, pair, manifest);
}
