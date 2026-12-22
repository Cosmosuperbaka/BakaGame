import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchBPCheckpoint } from "../src/application/CEEPrivateMatchBPCheckpoint";
import { CEEPrivateMatchRound } from "../src/application/CEEPrivateMatchRound";
import { createCEEMatchLifecycle } from "../src/domain/CEEMatchLifecycle";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { CEECheckpointStore } from "../src/infrastructure/CEECheckpointStore";

test("private round cutoff across reopen allows only authorized draining settlement", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "cee-round-")), "bp.sqlite");
  const matchId = "m";
  const lifecycle = createCEEMatchLifecycle({
    matchId,
    roomId: "fixed",
    startAt: 10,
    endAt: 20,
    drainGraceMs: 5,
  });
  const entrants = [{ userId: "p", seatId: "s" }];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: "o",
    refereeUserIds: ["r"],
    entrants,
  });
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("fixture") },
    () => roster
  );
  const headers = (user: string) => new Headers({ fixture: user });
  let time = 9;
  const commands = (db: CEECheckpointStore) => {
    const checkpoint = new CEEPrivateMatchBPCheckpoint(
      matchId,
      access,
      db,
      { version: "1", seriesKeyFor: () => "series" },
      entrants
    );
    return {
      checkpoint,
      round: new CEEPrivateMatchRound(
        access,
        checkpoint,
        () => lifecycle,
        () => time
      ),
    };
  };
  const db1 = new CEECheckpointStore({ path, create: true });
  try {
    const { round, checkpoint } = commands(db1);
    expect(await round.open(headers("o"), "q", 987)).toBe(false);
    time = 10;
    expect(await round.open(headers("p"), "q", 987)).toBe(false);
    expect(await round.open(headers("r"), "q", 987)).toBe(true);
    expect(await round.stage(headers("r"), "q", 1)).toBe(false);
    expect(await round.stage(headers("p"), "q", 1)).toBe(true);
    expect(JSON.stringify(checkpoint.view())).not.toContain("987");
  } finally {
    db1.close();
  }
  const db2 = new CEECheckpointStore({ path });
  try {
    const { round, checkpoint } = commands(db2);
    time = 20;
    expect(await round.stage(headers("p"), "q", 1)).toBe(false);
    expect(await round.open(headers("o"), "next", 2)).toBe(false);
    expect(await round.settle(headers("p"), "q")).toBe(false);
    expect(await round.settle(headers("o"), "next")).toBe(false);
    time = 24;
    expect(await round.settle(headers("r"), "q")).toBe(true);
    expect(checkpoint.view().lockedSeriesByEntrant["seat:s"]).toEqual(["series"]);
    time = 25;
    expect(await round.settle(headers("o"), "q")).toBe(false);
    expect(db2.read(matchId)?.revision).toBe(3);
  } finally {
    db2.close();
  }
});
