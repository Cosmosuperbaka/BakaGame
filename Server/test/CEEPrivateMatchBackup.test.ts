import { expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import {
  createCEEPrivateMatchBackup,
  restoreCEEPrivateMatchBackup,
} from "../src/infrastructure/CEEPrivateMatchBackup";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { character } from "./CEENativeFixtures";

const h = (id: string) => new Headers({ synthetic: id });

test("drained isolated SQLite pair is copied and replayed before any restore target creation", async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "cee-backup-pair-"));
  const provisionPath = join(root, "original-provision.sqlite");
  const gameplayPath = join(root, "original-gameplay.sqlite");
  const artifactDirectory = join(root, "artifact");
  const restoreDirectory = join(root, "restore");
  const roster = createCEEPrivateMatchProvisionStore(provisionPath);
  const journal = new CEEPrivateMatchRuntimeStore({ path: gameplayPath, create: true });
  let now = 20;
  const configure = {
    settings: { ...createDefaultCEESettings(2026), timeLimit: 20 },
    catalog: { version: "synthetic-v1", seriesKeyFor: () => undefined },
    pickAnswer: async () => character(1),
    getCharacter: async (id: number) => character(id),
    now: () => now,
  };
  try {
    const provision = new CEEPrivateMatchProvisionService({
      store: roster,
      accounts: { currentUserId: async (headers) => headers.get("synthetic") },
      mayCreate: (id) => id === "host",
      now: () => now,
    });
    const { matchId } = (await provision.create(h("host"), {
      title: "Offline fixture",
      timeZone: "UTC",
      startAt: 100,
      endAt: 20_000,
      mode: "duel",
      seatLimit: 2,
    }))!;
    const inputs = { matchId, provisionPath, gameplayPath, artifactDirectory, configure };
    for (const [index, actor] of ["left", "right"].entries()) {
      const application = (await provision.apply(h(actor), matchId, { label: actor }))!
        .application!;
      const current = (await provision.readOwner(h("host"), matchId))!;
      await provision.review(h("host"), matchId, {
        expectedRevision: current.revision,
        applicationId: application.applicationId,
        decision: "approve",
        teamId: `team-${index + 1}`,
      });
    }
    const record = roster.read(matchId)!;
    await provision.seal(h("host"), matchId, record.revision);
    const runtime = provision.createRuntime(matchId, {
      ...configure,
      checkpoint: { store: journal, mode: "create" },
    })!;
    expect(runtime).toBeDefined();
    expect(() => createCEEPrivateMatchBackup(inputs)).toThrow("closed and checkpointed");
    expect(existsSync(artifactDirectory)).toBe(false);
    now = 150;
    const left = await provision.entry.enter(h("left"), matchId);
    const right = await provision.entry.enter(h("right"), matchId);
    if (left?.role !== "player" || right?.role !== "player") throw new Error("Missing seats");
    runtime.observePlayerPresence(left.seatId, true);
    runtime.observePlayerPresence(right.seatId, true);
    expect(await runtime.open(h("host"))).toMatchObject({ phase: "guessing" });
    const cursor = journal.read(matchId)!;
    roster.close();
    journal.close();
    const original = [readFileSync(provisionPath), readFileSync(gameplayPath)];
    const backup = createCEEPrivateMatchBackup(inputs);
    expect(backup.cursor).toEqual({ revision: cursor.revision, generation: cursor.generation });
    const restore = { matchId, artifactDirectory, restoreDirectory, configure };
    expect(() => restoreCEEPrivateMatchBackup({ ...restore, matchId: "wrong-scope" })).toThrow();
    expect(existsSync(restoreDirectory)).toBe(false);
    expect(() =>
      restoreCEEPrivateMatchBackup({
        ...restore,
        configure: { ...configure, catalog: { ...configure.catalog, version: "different" } },
      })
    ).toThrow();
    expect(existsSync(restoreDirectory)).toBe(false);
    const manifest = readFileSync(backup.manifestPath);
    writeFileSync(backup.manifestPath, Buffer.concat([manifest, Buffer.from(" ")]));
    expect(() => restoreCEEPrivateMatchBackup(restore)).toThrow("fingerprints");
    expect(existsSync(restoreDirectory)).toBe(false);
    writeFileSync(backup.manifestPath, manifest);
    const restored = restoreCEEPrivateMatchBackup(restore);
    expect(restored.cursor).toEqual(backup.cursor);
    expect(() => restoreCEEPrivateMatchBackup(restore)).toThrow("already exists");
    expect(readFileSync(restored.provisionPath)).toEqual(original[0]);
    expect(readFileSync(restored.gameplayPath)).toEqual(original[1]);
    expect(readFileSync(provisionPath)).toEqual(original[0]);
    expect(readFileSync(gameplayPath)).toEqual(original[1]);
  } finally {
    journal.close();
    roster.close();
    rmSync(root, { recursive: true });
  }
});
