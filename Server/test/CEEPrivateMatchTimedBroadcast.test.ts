import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchLiveBroadcast } from "../src/application/CEEPrivateMatchLiveBroadcast";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { ceePrivateMatchBroadcastRoutes } from "../src/transport/routes/CEEPrivateMatchBroadcast";
import { character } from "./CEENativeFixtures";

test("timed recovery readout is non-mutating without eligible sessions and fences stale wakes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-timed-readout-"));
  let store: CEEPrivateMatchRuntimeStore | undefined;
  try {
    store = new CEEPrivateMatchRuntimeStore({
      path: join(directory, "private.sqlite"),
      create: true,
    });
    const db = store;
    const matchId = "timed-obs";
    const seats = [
      { seatId: "seat-a", userId: "a", name: "Alpha", teamId: "alpha" },
      { seatId: "seat-b", userId: "b", name: "Beta", teamId: "beta" },
    ];
    const roster = createCEEMatchRoster({
      matchId,
      ownerUserId: "owner",
      refereeUserIds: [],
      entrants: seats,
    });
    const access = new CEEPrivateMatchAccess(
      { currentUserId: async (request) => request.get("fixture") },
      (id) => (id === matchId ? roster : null)
    );
    const headers = (name: string) => new Headers({ fixture: name });
    let now = 1_000;
    const create = (mode: "create" | "restore") =>
      new CEEPrivateMatchRuntime({
        matchId,
        roomId: "fixed-timed",
        access,
        seats,
        duel: { teams: ["alpha", "beta"] },
        settings: { ...createDefaultCEESettings(2026), timeLimit: 5, maxAttempts: 1 },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        catalog: { version: "1", seriesKeyFor: (id) => `series-${id}` },
        checkpoint: { store: db, mode, rosterVersion: "synthetic" },
        now: () => now,
      });
    const sidecar = (runtime: CEEPrivateMatchRuntime) =>
      new CEEPrivateMatchLiveBroadcast({
        matchId,
        runtime,
        access,
        approvedLabelsByPlayerId: new Map(),
        now: () => now,
      });
    const original = create("create");
    original.observePlayerPresence("seat-a", true);
    original.observePlayerPresence("seat-b", true);
    const roundId = (await original.open(headers("owner")))?.roundId;
    const priorWake = original.readTimedRoundWake();
    const previous = sidecar(original).read(matchId);
    if (!roundId || !priorWake || !previous) throw new Error("Expected timed native start");
    now += 20_000;
    const restored = create("restore");
    const next = sidecar(restored);
    expect(() => original.runTimedRoundWake(roundId, priorWake.wakeAt)).toThrow();
    let reads = 0;
    const route = ceePrivateMatchBroadcastRoutes(access, (id) => {
      reads++;
      return next.read(id);
    });
    const get = (name: string) =>
      route.handle(
        new Request(`http://localhost/api/cee/private-matches/${matchId}/broadcast-readout`, {
          headers: headers(name),
        })
      );
    const beforeReads = db.read(matchId);
    expect((await get("outsider")).status).toBe(404);
    expect((await get("a")).status).toBe(404);
    expect(reads).toBe(0);
    const response = await get("owner");
    expect(response.status).toBe(200);
    const frozen = await response.json();
    expect(frozen.revision).toBeGreaterThan(previous.revision);
    expect(frozen.pause).toMatchObject({ state: "paused", remainingMs: 5_000 });
    expect(frozen.releasedQuestion).toBeUndefined();
    expect(frozen.revealableQuestionNumber).toBeUndefined();
    expect(db.read(matchId)).toEqual(beforeReads);

    restored.observePlayerPresence("seat-a", true);
    restored.observePlayerPresence("seat-b", true);
    await restored.resume(headers("owner"));
    const resumeWake = restored.readTimedRoundWake();
    if (!resumeWake) throw new Error("Expected authorized resume countdown");
    now = resumeWake.wakeAt;
    restored.runTimedRoundWake(roundId, priorWake.wakeAt);
    expect(restored.nativeSnapshot().round?.startedAt).toBe(1_000);
    restored.runTimedRoundWake(roundId, resumeWake.wakeAt);
    expect(restored.nativeSnapshot().round?.startedAt).toBe(now);
    const expiry = restored.readTimedRoundWake();
    if (!expiry) throw new Error("Expected resumed native deadline");
    now = expiry.wakeAt;
    restored.runTimedRoundWake(roundId, expiry.wakeAt);
    expect(restored.nativeSnapshot().phase).toBe("settled");
    const settled = await (await get("owner")).json();
    expect(settled.revision).toBeGreaterThan(frozen.revision);
    expect(settled.scores.map((row: { score: number }) => row.score)).toEqual([0, 0]);
    expect(settled.releasedQuestion).toBeUndefined();
    expect(settled.revealableQuestionNumber).toBeUndefined();
    expect(await next.release(headers("owner"), matchId, settled.revision)).toBe(false);
  } finally {
    store?.close();
    for (const filename of readdirSync(directory)) unlinkSync(join(directory, filename));
    rmdirSync(directory);
  }
});
