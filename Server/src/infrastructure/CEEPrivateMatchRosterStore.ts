import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  createCEEMatchRoster,
  type CEEMatchRoster,
  type CEEMatchRosterManifest,
} from "../domain/CEEMatchRoster";

const rosterVersion = 1;
const fileName = "cee-private-match-rosters.sqlite";

interface StoredRoster {
  version: number;
  manifest: string;
}

/** Local, private roster storage independent of the live room and its connected players. */
export class CEEPrivateMatchRosterStore {
  private readonly db: Database;

  constructor({ directory }: { directory: string }) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, fileName);
    const db = new Database(path, { create: true });
    try {
      chmodSync(path, 0o600);
      db.exec(`PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        PRAGMA secure_delete=ON;
        PRAGMA busy_timeout=1000;
        CREATE TABLE IF NOT EXISTS match_roster (
          match_id TEXT PRIMARY KEY NOT NULL,
          version INTEGER NOT NULL,
          manifest TEXT NOT NULL
        );`);
    } catch (error) {
      db.close();
      throw error;
    }
    this.db = db;
  }

  /** Atomically replace only this match's full manifest. Call from the authoritative writer. */
  save(input: CEEMatchRosterManifest): void {
    createCEEMatchRoster(input);
    // Copy just the contract fields. Never persist account profiles or session material.
    const manifest: CEEMatchRosterManifest = {
      matchId: input.matchId,
      ownerUserId: input.ownerUserId,
      refereeUserIds: [...input.refereeUserIds],
      entrants: input.entrants.map(({ userId, seatId, teamId }) => ({ userId, seatId, teamId })),
    };
    this.db
      .query(
        "INSERT INTO match_roster (match_id, version, manifest) VALUES (?1, ?2, ?3) " +
          "ON CONFLICT(match_id) DO UPDATE SET version = ?2, manifest = ?3"
      )
      .run(manifest.matchId, rosterVersion, JSON.stringify(manifest));
  }

  /** Return undefined only for a missing roster. Fail closed if the stored roster is unreadable. */
  load(matchId: string): CEEMatchRoster | undefined {
    const row = this.db
      .query<StoredRoster, [string]>(
        "SELECT version, manifest FROM match_roster WHERE match_id = ?1"
      )
      .get(matchId);
    if (!row) return undefined;

    try {
      if (row.version === rosterVersion) {
        const input = JSON.parse(row.manifest) as CEEMatchRosterManifest;
        const roster = createCEEMatchRoster(input);
        if (roster.matchId === matchId) return roster;
      }
    } catch {
      // Do not expose malformed payloads or account identifiers in errors.
    }
    throw new Error("Invalid stored match roster");
  }

  close(): void {
    this.db.close();
  }
}
