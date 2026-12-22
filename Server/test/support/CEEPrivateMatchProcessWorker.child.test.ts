import { CEEPrivateMatchLiveBroadcast } from "../../src/application/CEEPrivateMatchLiveBroadcast";
import { test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { deserialize } from "node:v8";
import { createCEEPrivateMatchTransport } from "../../src/transport/routes/CEEPrivateMatchTransport";
import { CEEPrivateMatchAccess } from "../../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntime } from "../../src/application/CEEPrivateMatchRuntime";
import { CEEPrivateMatchRoom } from "../../src/application/CEEPrivateMatchRoom";
import { CEEPrivateMatchRuntimeStore } from "../../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEMatchRoster, type CEEMatchRosterManifest } from "../../src/domain/CEEMatchRoster";
import { createDefaultCEESettings } from "../../src/shared/Index";
import { createAccountTestApp } from "../AccountFixtures";
import { character } from "../CEENativeFixtures";

const dir = process.env.BKG_E2E_PROCESS_ROOT;
const config = process.env.BKG_E2E_PROCESS_MODE;
const workerTest = dir && config ? test : test.skip;
const configuredFixture = "process-match";
const roomId = "process-room";

workerTest(
  "isolated recovery fixture child",
  async () => {
    if (!dir || !/^BakaGame-process-recovery-[a-z0-9]+$/i.test(basename(dir)))
      throw new Error("Expected a private synthetic test directory");
    if (config !== "create" && config !== "restore") throw new Error("Invalid fixture mode");
    const profile = process.env.BKG_E2E_PROCESS_PROFILE;
    const qualifier = profile === "qualifier-solo" || profile === "qualifier-teams";
    if (profile !== undefined && profile !== "timed" && profile !== "capture" && !qualifier)
      throw new Error("Invalid scenario");
    const durableCapture = profile === "capture";
    const timed = profile === "timed" || durableCapture;
    const fixtureNow = () => {
      const observed = Number(readFileSync(join(dir, "clock"), "utf8"));
      if (!Number.isSafeInteger(observed) || observed < 1) throw new Error("Invalid test clock");
      return observed;
    };
    const account = createAccountTestApp();
    const data = deserialize(readFileSync(join(dir, "auth-fixture.bin"))) as {
      db: typeof account.db;
      manifest: CEEMatchRosterManifest;
      captureCandidates?: readonly { key: string; label: string; userId: string }[];
    };
    Object.assign(account.db, data.db);
    const roster = createCEEMatchRoster(data.manifest);
    const access = new CEEPrivateMatchAccess(account.service, (id) =>
      id === configuredFixture ? roster : null
    );
    const store = new CEEPrivateMatchRuntimeStore({
      path: join(dir, "runtime.sqlite"),
      create: config === "create",
    });
    const originalSave = store.save.bind(store);
    store.save = (...args) => {
      const fail = join(dir, "fail-next-save");
      if (qualifier && existsSync(fail)) {
        unlinkSync(fail);
        throw new Error("Injected private fixture storage failure before commit");
      }
      const result = originalSave(...args);
      // Test-only loss point: hold this child between the actual SQLite commit and transport ACK.
      const arm = join(dir, "hold-next-save");
      if (result.ok && existsSync(arm)) {
        unlinkSync(arm);
        writeFileSync(join(dir, "committed-unacked"), "committed", { flag: "wx", mode: 0o600 });
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
        throw new Error("Parent did not terminate the isolated crash fixture after its commit");
      }
      return result;
    };
    const runtime = new CEEPrivateMatchRuntime({
      matchId: configuredFixture,
      roomId,
      access,
      seats: data.manifest.entrants.map(({ seatId, teamId }, i) => ({
        seatId,
        teamId,
        name: i === 0 ? "Red" : "Blue",
      })),
      settings: {
        ...createDefaultCEESettings(2026),
        maxAttempts: 1,
        nonstopMode: true,
        timeLimit: durableCapture ? 15 : timed ? 10 : 0,
      },
      ...(timed ? { now: fixtureNow } : {}),
      ...(durableCapture
        ? { pauseOnDisconnect: true, pausePublicCaptureLabel: "Capture source" }
        : {}),
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      catalog: {
        version: "fixture",
        seriesKeyFor: (id) => (id === 2 || id === 3 ? "shared-series" : `series-${id}`),
      },
      ...(qualifier
        ? {
            qualifier: { questions: 1, matchPoint: 3 },
            searchCharacters: async () => [{ id: 1, label: "Character 1" }],
          }
        : { duel: { teams: ["red", "blue"] as const } }),
      checkpoint: { store, mode: config, rosterVersion: "fixture-roster-v1" },
    });
    const broadcast = new CEEPrivateMatchLiveBroadcast({
      matchId: configuredFixture,
      runtime,
      access,
      approvedLabelsByPlayerId: new Map([
        ["red-seat", "Red"],
        ["blue-seat", "Blue"],
      ]),
      approvedDuelTeamLabels: new Map([
        ["red", "Red"],
        ["blue", "Blue"],
      ]),
    });
    const listener = createCEEPrivateMatchTransport({
      access,
      entry: new CEEPrivateMatchRoom(access, (id) =>
        id === configuredFixture ? { matchId: id, roomId, phase: "open" } : null
      ),
      trustedOrigin: "http://127.0.0.1",
      ...(timed ? { presence: { disconnectGraceMs: 0, heartbeatMs: 250, leaseMs: 1000 } } : {}),
      ...(durableCapture
        ? {
            captureCandidates: (id: string) =>
              id === configuredFixture ? (data.captureCandidates ?? []) : [],
          }
        : {}),
      findRuntime: (id) => (id === configuredFixture ? runtime : undefined),
      findBroadcast: (id) => (id === configuredFixture ? broadcast : undefined),
    }).listen({ hostname: "127.0.0.1", port: 0 });
    if (!listener.server?.port) throw new Error("Fixture listener was not assigned a local port");
    writeFileSync(join(dir, "ready-tmp"), String(listener.server.port), {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(join(dir, "ready-tmp"), join(dir, "ready"));
    // The parent terminates only the PID returned by its own Bun.spawn.
    await Bun.sleep(35_000);
    await listener.stop(true);
    store.close();
  },
  40_000
);
