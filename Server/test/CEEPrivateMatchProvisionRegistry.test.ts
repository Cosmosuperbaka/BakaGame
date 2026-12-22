import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

test("registered organizer turns a sealed roster into a distinct durable native match", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cee-official-registry-"));
  const provisionPath = join(dir, "rosters.sqlite");
  const gameplayPath = join(dir, "gameplay.sqlite");
  const records = createCEEPrivateMatchProvisionStore(provisionPath);
  const journals = new CEEPrivateMatchRuntimeStore({ path: gameplayPath, create: true });
  let now = 50;
  try {
    const provision = new CEEPrivateMatchProvisionService({
      accounts: { currentUserId: async (headers) => headers.get("fixture") },
      store: records,
      mayCreate: (id) => id === "organizer",
      now: () => now,
    });
    const h = (id: string) => new Headers({ fixture: id });
    const owner = h("organizer");
    const config = () => ({
      settings: {
        ...createDefaultCEESettings(2026),
        timeLimit: 15,
        maxAttempts: 2,
        syncMode: false,
      },
      catalog: {
        version: "fixture-series",
        seriesKeyFor: (id: number) => (id === 2 ? "base" : undefined),
      },
      pickAnswer: async () => character(1),
      getCharacter: async (id: number) => character(id),
    });
    const observer = () => ({
      now: () => now,
      publishAcceptedGuesses: true,
      approvedDuelTeamLabels: new Map([
        ["team-1", "R"],
        ["team-2", "B"],
      ]),
    });
    const registry = new CEEPrivateMatchProvisionRegistry({
      provision,
      checkpointStore: journals,
      configure: config,
      broadcast: observer,
    });
    const created = (await provision.create(owner, {
      title: "Official fixture",
      timeZone: "UTC",
      startAt: 100,
      endAt: 50_000,
      mode: "duel",
      seatLimit: 2,
    }))!;
    const matchId = created.matchId;
    expect(registry.findRuntime(matchId)).toBeUndefined();
    expect(journals.read(matchId)).toBeNull();
    const left = (await provision.apply(h("a"), matchId, { label: "Approved left" }))!.application!;
    const right = (await provision.apply(h("b"), matchId, { label: "Approved right" }))!
      .application!;
    const pending = (await provision.apply(h("outsider"), matchId, { label: "Outside" }))!;
    expect(pending.application?.status).toBe("pending");
    const current = (await provision.readOwner(owner, matchId))!;
    const accepted = (await provision.review(owner, matchId, {
      applicationId: left.applicationId,
      decision: "approve",
      teamId: "team-1",
      expectedRevision: current.revision,
    }))!;
    const full = (await provision.review(owner, matchId, {
      applicationId: right.applicationId,
      decision: "approve",
      teamId: "team-2",
      expectedRevision: accepted.revision,
    }))!;
    expect(await provision.entry.enter(h("a"), matchId)).toBeNull();
    expect(await provision.seal(owner, matchId, full.revision)).toMatchObject({ sealed: true });
    expect(await provision.entry.enter(h("outsider"), matchId)).toBeNull();
    const a = await provision.entry.enter(h("a"), matchId);
    const b = await provision.entry.enter(h("b"), matchId);
    if (a?.role !== "player" || b?.role !== "player") throw new Error("Sealed seats missing");
    const native = registry.findRuntime(matchId)!;
    expect(registry.findRuntime(matchId)).toBe(native);
    expect(journals.read(matchId)).not.toBeNull();
    await expect(native.open(owner)).resolves.toBeNull();
    now = 100;
    native.observePlayerPresence(a.seatId, true);
    native.observePlayerPresence(b.seatId, true);
    const q = (await native.open(owner))!.roundId!;
    now = 1_100;
    expect((await native.guess(h("a"), q, 2))?.attempts).toBe(1);
    const oldView = registry.findBroadcast(matchId)!.read(matchId)!;
    expect(oldView.liveGuesses).toEqual([
      {
        side: 0,
        entrantLabel: "Approved left",
        kind: "wrong",
        characterLabel: "未猜中",
        feedback: {},
      },
    ]);
    expect(registry.reload(matchId)).toBe(true);
    await expect(native.enter(h("a"))).rejects.toThrow("writer changed");
    const recovered = registry.findRuntime(matchId)!;
    expect(await recovered.enter(h("a"))).toMatchObject({
      roundId: q,
      seatId: a.seatId,
      attempts: 1,
      pause: { state: "paused", missingCount: 2 },
    });
    expect(registry.findBroadcast(matchId)!.read(matchId)!.revision).toBeGreaterThan(
      oldView.revision
    );
    recovered.observePlayerPresence(a.seatId, true);
    recovered.observePlayerPresence(b.seatId, true);
    expect((await recovered.resume(owner))?.pause?.resumeAt).toBe(4_100);
    now = 4_100;
    recovered.runTimedRoundWake(q, 4_100);
    await recovered.guess(h("a"), q, 1);
    expect((await recovered.guess(h("b"), q, 1))?.duel?.scores).toEqual([3, 3]);
    expect(registry.reload(matchId)).toBe(true);
    const settled = registry.findRuntime(matchId)!;
    expect(await settled.enter(h("a"))).toMatchObject({
      phase: "settled",
      duel: { scores: [3, 3] },
    });
    expect(
      registry
        .findBroadcast(matchId)!
        .read(matchId)
        ?.scores.map(({ score }) => score)
    ).toEqual([3, 3]);
    expect(records.read(matchId)?.revision).toBe(full.revision + 1);
    const misplaced = new CEEPrivateMatchRuntimeStore({ path: provisionPath });
    try {
      const invalid = new CEEPrivateMatchProvisionRegistry({
        provision,
        checkpointStore: misplaced,
        configure: config,
      });
      expect(() => invalid.findRuntime(matchId)).toThrow();
      expect(records.read(matchId)?.sealed).toBe(true);
    } finally {
      misplaced.close();
    }
  } finally {
    journals.close();
    records.close();
  }
});
