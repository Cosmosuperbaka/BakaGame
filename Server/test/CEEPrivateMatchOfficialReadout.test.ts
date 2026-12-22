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

test("official OBS publication is hidden after a failed commit and restored only from a durable receipt", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-official-readout-"));
  let store: CEEPrivateMatchRuntimeStore | undefined;
  try {
    store = new CEEPrivateMatchRuntimeStore({
      path: join(directory, "runtime.sqlite"),
      create: true,
    });
    const db = store;
    const matchId = "publication-event";
    const seats = [
      { seatId: "private-seat-a", userId: "a", name: "Alpha", teamId: "team-a" },
      { seatId: "private-seat-b", userId: "b", name: "Beta", teamId: "team-b" },
    ];
    const roster = createCEEMatchRoster({
      matchId,
      ownerUserId: "owner",
      refereeUserIds: ["ref"],
      entrants: seats,
    });
    const access = new CEEPrivateMatchAccess(
      { currentUserId: async (headers) => headers.get("fixture") },
      (id) => (id === matchId ? roster : null)
    );
    const headers = (id: string) => new Headers({ fixture: id });
    let shouldFail = false;
    const checkpoint: PrivateRuntimeJournalStore = {
      read: (id) => db.read(id),
      initialize: (id, fields) => db.initialize(id, fields),
      save: (id, fields) => {
        if (shouldFail) throw new Error("Synthetic failure before durable write");
        return db.save(id, fields);
      },
      rotate: (id, fields) => db.rotate(id, fields),
    };
    let now = 2_000;
    const runtimeFor = (mode: "create" | "restore") =>
      new CEEPrivateMatchRuntime({
        matchId,
        roomId: "fixed-publication",
        access,
        seats,
        duel: { teams: ["team-a", "team-b"] },
        settings: { ...createDefaultCEESettings(2026), timeLimit: 0 },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        catalog: { version: "1", seriesKeyFor: (id) => `series-${id}` },
        checkpoint: { store: checkpoint, mode, rosterVersion: "synthetic" },
        now: () => now,
      });
    const readout = (runtime: CEEPrivateMatchRuntime) => {
      const broadcast = new CEEPrivateMatchLiveBroadcast({
        matchId,
        runtime,
        access,
        approvedLabelsByPlayerId: new Map(),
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
    const original = runtimeFor("create");
    const owner = headers("owner");
    const roundId = (await original.open(owner))?.roundId;
    if (!roundId) throw new Error("Expected native round");
    now++;
    await original.guess(headers("a"), roundId, 1);
    await original.guess(headers("b"), roundId, 1);
    const before = await original.readAdjudication(owner);
    const prePublish = await (await readout(original)()).json();
    expect(prePublish.releasedQuestion).toBeUndefined();
    expect(prePublish.revealableQuestionNumber).toBeUndefined();
    expect(before?.canReveal).toBe(true);
    if (!before) throw new Error("Expected owner adjudication view");
    const draft = { roundId, operationId: "publish-1", expectedRevision: before.revision };
    expect(await original.publishAnswer(headers("ref"), draft)).toBeNull();
    expect(
      await original.publishAnswer(owner, { ...draft, expectedRevision: before.revision + 1 })
    ).toBeNull();
    const saved = db.read(matchId);
    shouldFail = true;
    await expect(original.publishAnswer(owner, draft)).rejects.toThrow();
    expect(db.read(matchId)).toEqual(saved);
    expect((await readout(original)()).status).toBe(404);

    shouldFail = false;
    const restored = runtimeFor("restore");
    const read = readout(restored);
    expect((await (await read()).json()).releasedQuestion).toBeUndefined();
    const latest = await restored.readAdjudication(owner);
    if (!latest) throw new Error("Expected restored adjudication view");
    const accepted = { ...draft, expectedRevision: latest.revision };
    const receipt = await restored.publishAnswer(owner, accepted);
    expect(receipt).toMatchObject({ kind: "answer-publish", roundId, operationId: "publish-1" });
    expect(await restored.publishAnswer(owner, accepted)).toEqual(receipt);

    const latestProcess = runtimeFor("restore");
    const coldRead = readout(latestProcess);
    const published = await (await coldRead()).json();
    expect(published.releasedQuestion).toEqual({ number: 1, answerLabel: character(1).nameCn });
    expect(JSON.stringify(published)).not.toMatch(/publish-1|private-seat|authorizedReveal/);
    expect((await coldRead("a")).status).toBe(404);
    now++;
    await latestProcess.open(owner);
    const live = await (await coldRead()).json();
    expect(live.revision).toBeGreaterThan(published.revision);
    expect(live.releasedQuestion).toBeUndefined();
    expect(live.revealableQuestionNumber).toBeUndefined();
  } finally {
    store?.close();
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  }
});
