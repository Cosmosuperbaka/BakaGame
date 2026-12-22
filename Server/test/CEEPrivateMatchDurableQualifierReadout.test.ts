import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchLiveBroadcast } from "../src/application/CEEPrivateMatchLiveBroadcast";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import type { PrivateRuntimeJournalStore } from "../src/application/CEEPrivateMatchRuntimeJournal";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { ceePrivateMatchBroadcastRoutes } from "../src/transport/routes/CEEPrivateMatchBroadcast";
import { character } from "./CEENativeFixtures";

test("durable qualifier readout fails closed on losing a final commit and recovers only official scores", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-qualifier-readout-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "qualifier.sqlite"),
    create: true,
  });
  try {
    const matchId = "qualifier-readout";
    const seats = ["a", "b", "c"].map((name) => ({
      seatId: `private-${name}`,
      userId: name,
      name: `private name ${name}`,
    }));
    const roster = createCEEMatchRoster({
      matchId,
      ownerUserId: "owner",
      refereeUserIds: [],
      entrants: seats,
    });
    const access = new CEEPrivateMatchAccess(
      { currentUserId: async (headers) => headers.get("fixture") },
      (id) => (id === matchId ? roster : null)
    );
    const headers = (id: string) => new Headers({ fixture: id });
    const utcStart = Date.parse("2026-01-01T12:00:00Z");
    const sameInstant = Date.parse("2026-01-01T20:00:00+08:00");
    const endAt = utcStart + 86_400_000;
    let now = utcStart + 1_000;
    let failWrites = false;
    const journal: PrivateRuntimeJournalStore = {
      read: (id) => store.read(id),
      initialize: (id, raw) => store.initialize(id, raw),
      rotate: (id, options) => store.rotate(id, options),
      save: (id, options) => {
        if (failWrites) throw new Error("Synthetic precommit failure");
        return store.save(id, options);
      },
    };
    const runtime = (mode: "create" | "restore", startAt: number, rosterVersion = "local-v1") =>
      new CEEPrivateMatchRuntime({
        matchId,
        roomId: "fixed-qualifier",
        access,
        seats,
        startAt,
        endAt,
        qualifier: { questions: 1, matchPoint: 3 },
        settings: { ...createDefaultCEESettings(2026), timeLimit: 0, maxAttempts: 1 },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        catalog: {
          version: "fixture",
          seriesKeyFor: (id) => (id === 1 || id === 2 ? "answer-series" : `other-${id}`),
        },
        checkpoint: { store: journal, mode, rosterVersion },
        now: () => now,
      });
    const readout = (match: CEEPrivateMatchRuntime) => {
      const broadcast = new CEEPrivateMatchLiveBroadcast({
        matchId,
        runtime: match,
        access,
        approvedLabelsByPlayerId: new Map([
          ["private-a", "Alpha"],
          ["private-b", "Beta"],
          ["private-c", "Gamma"],
        ]),
        publishAcceptedGuesses: true,
        now: () => now,
      });
      const route = ceePrivateMatchBroadcastRoutes(access, (id) => broadcast.read(id));
      return (name = "owner") =>
        route.handle(
          new Request(`http://localhost/api/cee/private-matches/${matchId}/broadcast-readout`, {
            headers: headers(name),
          })
        );
    };
    const open = async (match: CEEPrivateMatchRuntime) => {
      now++;
      const id = (await match.open(headers("owner")))?.roundId;
      if (!id) throw new Error("Expected active native qualifier question");
      return id;
    };
    const submit = (
      match: CEEPrivateMatchRuntime,
      actor: string,
      roundId: string,
      characterId: number
    ) => match.guess(headers(actor), roundId, characterId);
    const first = runtime("create", utcStart);
    const qualifier = await open(first);
    await submit(first, "a", qualifier, 1);
    await submit(first, "b", qualifier, 2);
    await submit(first, "c", qualifier, 3);
    const finals = await open(first);
    await submit(first, "a", finals, 1);
    await submit(first, "b", finals, 1);
    const deciding = await open(first);
    await submit(first, "b", deciding, 1);
    const oldReadout = readout(first);
    const live = await (await oldReadout()).json();
    expect(live.scores.map(({ score }: { score: number }) => score)).toEqual([3, 3]);
    expect(live.liveGuesses).toEqual([{ entrantLabel: "Beta", kind: "complete" }]);
    expect(live.releasedQuestion).toBeUndefined();
    expect(live.revealableQuestionNumber).toBeUndefined();
    expect(JSON.stringify(live)).not.toMatch(/private-|winner|answer-series/);
    expect((await oldReadout("c")).status).toBe(404);
    const beforeFailure = store.read(matchId);
    failWrites = true;
    await expect(submit(first, "a", deciding, 3)).rejects.toThrow();
    expect((await oldReadout()).status).toBe(404);
    expect(store.read(matchId)).toEqual(beforeFailure);

    failWrites = false;
    expect(() => runtime("restore", sameInstant + 3_600_000)).toThrow();
    expect(() => runtime("restore", sameInstant, "wrong-roster")).toThrow();
    expect(store.read(matchId)).toEqual(beforeFailure);
    const restored = runtime("restore", sameInstant);
    const restoredReadout = readout(restored);
    const replayed = await (await restoredReadout()).json();
    expect(replayed.scores).toEqual(live.scores);
    expect(replayed.liveGuesses).toEqual(live.liveGuesses);
    expect(replayed.releasedQuestion).toBeUndefined();
    const sealed = await submit(restored, "a", deciding, 3);
    expect(sealed?.qualifier).toMatchObject({ phase: "finished", winner: expect.any(String) });
    const official = await (await restoredReadout()).json();
    expect(official.scores.map(({ score }: { score: number }) => score)).toEqual([3, 6]);
    expect(official.liveGuesses).toBeUndefined();
    expect(official.releasedQuestion).toBeUndefined();
  } finally {
    store.close();
    for (const name of readdirSync(directory)) unlinkSync(join(directory, name));
    rmdirSync(directory);
  }
});

test("timed durable tiebreak ignores waiting seats but preserves the designated capture hold on restore", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-qualifier-capture-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "qualifier.sqlite"),
    create: true,
  });
  try {
    const matchId = "qualifier-capture";
    const seats = ["a", "b", "c"].map((name) => ({ seatId: name, userId: name, name }));
    const roster = createCEEMatchRoster({
      matchId,
      ownerUserId: "owner",
      refereeUserIds: [],
      entrants: seats,
    });
    const access = new CEEPrivateMatchAccess(
      { currentUserId: async (headers) => headers.get("fixture") },
      () => roster
    );
    const headers = (id: string) => new Headers({ fixture: id });
    const owner = headers("owner");
    let now = 1_000;
    const make = (mode: "create" | "restore") =>
      new CEEPrivateMatchRuntime({
        matchId,
        roomId: "fixed-tie",
        access,
        seats,
        qualifier: { questions: 1, matchPoint: 3 },
        pauseOnDisconnect: true,
        pausePublicCaptureLabel: "Approved capture",
        settings: { ...createDefaultCEESettings(2026), timeLimit: 5, maxAttempts: 1 },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        catalog: { version: "fixture", seriesKeyFor: (id) => `series-${id}` },
        checkpoint: { store, mode, rosterVersion: "local-v1" },
        now: () => now,
      });
    const first = make("create");
    const config = await first.readCaptureConfig(owner);
    expect(
      await first.configureCapture(owner, "camera", true, config?.revision, "camera")
    ).toMatchObject({
      armed: true,
      established: false,
    });
    for (const { seatId } of seats) first.observePlayerPresence(seatId, true);
    const preliminary = (await first.open(owner))?.roundId;
    if (!preliminary) throw new Error("Expected first qualifier");
    await first.guess(headers("a"), preliminary, 1);
    await first.guess(headers("b"), preliminary, 2);
    await first.guess(headers("c"), preliminary, 3);
    expect((await first.enter(owner))?.qualifier?.phase).toBe("tiebreak");
    first.observePlayerPresence("a", false);
    now++;
    const tie = (await first.open(owner))?.roundId;
    if (!tie) throw new Error("Expected tiebreak despite non-competing seat absent");
    expect(first.readTimedRoundWake(["a"])).toBeNull();
    first.observeCapturePresence("camera", true);
    now += 1_000;
    first.observeCapturePresence("camera", false);
    expect(first.broadcastSource().pause).toMatchObject({
      state: "paused",
      remainingMs: 4_000,
      missingCount: 1,
      missingLabels: ["Approved capture"],
    });

    now += 60_000;
    const restored = make("restore");
    restored.observePlayerPresence("b", true);
    restored.observePlayerPresence("c", true);
    expect((await restored.enter(headers("a")))?.qualifier?.ownStatus).toBe("waiting");
    expect(restored.broadcastSource().pause).toMatchObject({
      state: "paused",
      remainingMs: 4_000,
      missingCount: 1,
      missingLabels: ["Approved capture"],
    });
    expect(await restored.resume(owner)).toBeNull();
    restored.observeCapturePresence("camera", true);
    expect((await restored.resume(owner))?.pause?.state).toBe("resuming");
    const wake = restored.readTimedRoundWake(["b", "c"]);
    if (!wake) throw new Error("Expected authenticated contender resume wake");
    now = wake.wakeAt;
    restored.runTimedRoundWake(tie, wake.wakeAt);
    expect(restored.broadcastSource().pause).toBeUndefined();
    await restored.guess(headers("b"), tie, 1);
    await restored.guess(headers("c"), tie, 4);
    expect((await restored.enter(owner))?.qualifier?.phase).toBe("finals");
    expect(await restored.open(owner)).toBeNull(); // Alpha now needs to join, unlike during the tie.
    restored.observePlayerPresence("a", true);
    expect((await restored.open(owner))?.phase).toBe("guessing");
  } finally {
    store.close();
    for (const name of readdirSync(directory)) unlinkSync(join(directory, name));
    rmdirSync(directory);
  }
});
