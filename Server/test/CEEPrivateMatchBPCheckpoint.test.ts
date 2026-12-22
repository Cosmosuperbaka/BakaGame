import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchBPCheckpoint } from "../src/application/CEEPrivateMatchBPCheckpoint";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { CEECheckpointStore } from "../src/infrastructure/CEECheckpointStore";

test("private BP survives SQLite close/reopen without committing pending or unauthorized guesses", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "cee-bp-")), "bp.sqlite");
  const matchId = "a";
  const seats = [{ userId: "p", seatId: "s", teamId: "t" }];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    (id) => (id === matchId ? roster : null)
  );
  const catalog = { version: "1", seriesKeyFor: () => "series" };
  const headers = (user: string) => new Headers({ fixture: user });
  let sqlite = new CEECheckpointStore({ path, create: true });
  let bp = new CEEPrivateMatchBPCheckpoint(matchId, access, sqlite, catalog, seats);
  expect(bp.open("q", 2)).toBe(true);
  expect(await bp.stage(headers("x"), "q", 1)).toBe(false);
  expect(await bp.settle(headers("p"), "q")).toBe(false);
  const other = new CEEPrivateMatchBPCheckpoint("b", access, sqlite, catalog, seats);
  expect(await other.stage(headers("p"), "q", 1)).toBe(false);
  expect(sqlite.read("b")).toBeNull();
  expect(sqlite.read(matchId)?.revision).toBe(1);
  await expect(bp.stage(headers("p"), "stale", 1)).rejects.toThrow();
  expect(sqlite.read(matchId)?.revision).toBe(1);
  expect(await bp.stage(headers("p"), "q", 1)).toBe(true);
  sqlite.close();
  sqlite = new CEECheckpointStore({ path });
  try {
    bp = new CEEPrivateMatchBPCheckpoint(matchId, access, sqlite, catalog, seats);
    expect(bp.view().lockedSeriesByEntrant["team:t"]).toEqual([]);
    expect(await bp.settle(headers("o"), "q")).toBe(true);
    expect(await bp.settle(headers("o"), "q")).toBe(true);
    expect(sqlite.read(matchId)?.revision).toBe(3);
    expect(bp.view().lockedSeriesByEntrant["team:t"]).toEqual(["series"]);
  } finally {
    sqlite.close();
  }
});
