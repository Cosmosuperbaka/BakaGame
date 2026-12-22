import { createCEEPublicGuessNameIndex } from "../../src/application/CEEPrivateMatchBroadcastNames";
import { CEEPrivateMatchLiveBroadcast } from "../../src/application/CEEPrivateMatchLiveBroadcast";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer as socketProbe } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CEEPrivateMatchProvisionService } from "../../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../../src/application/CEEPrivateMatchProvisionRegistry";
import type { CEEPrivateMatchRuntime } from "../../src/application/CEEPrivateMatchRuntime";
import { createCEEPrivateMatchProvisionStore } from "../../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../../src/shared/Index";
import { createCEEProvisionedMatchTransport } from "../../src/transport/routes/CEEProvisionedMatchTransport";
import { createAccountTestApp } from "../AccountFixtures";
import { character } from "../CEENativeFixtures";
import { createCEEPrivateMatchFixtureDrain } from "./CEEPrivateMatchFixtureDrain";

const host = "127.0.0.1";
const clientDir = resolve(import.meta.dir, "../../../Client");

async function loopbackPort() {
  const probe = socketProbe();
  return new Promise<number>((accept, reject) => {
    probe.once("error", reject);
    probe.listen(0, host, () => {
      const address = probe.address();
      probe.close((error) => {
        if (error || !address || typeof address === "string")
          reject(error ?? new Error("No local port"));
        else accept(address.port);
      });
    });
  });
}

async function removeFixtureDirectory(root: string, directory: string): Promise<void> {
  const isolated = await realpath(directory);
  if (dirname(isolated) !== root || !basename(isolated).startsWith("BakaGame-enrollment-browser-"))
    throw new Error("Unsafe enrollment fixture cleanup path");
  await rm(isolated, { recursive: true, force: true });
}

/** Browser and API share an isolated loopback origin; fixture accounts never leave this machine. */
export async function startCEEEnrollmentBrowserFixture(
  options: { staff?: boolean; official?: boolean; timeLimit?: number; matchPoint?: number } = {}
) {
  const root = await realpath(tmpdir());
  const directory = await mkdtemp(join(root, "BakaGame-enrollment-browser-"));
  let stopApi: (() => Promise<unknown>) | undefined;
  let store: ReturnType<typeof createCEEPrivateMatchProvisionStore> | undefined;
  let vite: { close(): Promise<unknown> } | undefined;
  let checkpointStore: CEEPrivateMatchRuntimeStore | undefined;
  const admission = createCEEPrivateMatchFixtureDrain();
  // Trusted test harness only. Existing API/WS leases complete before teardown.
  const drain = () => admission.drain();
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= closeOwnedResources());
  const closeOwnedResources = async () => {
    await drain();
    try {
      await vite?.close();
    } finally {
      try {
        await stopApi?.();
      } finally {
        checkpointStore?.close();
        store?.close();
        await removeFixtureDirectory(root, directory);
      }
    }
  };

  try {
    const fixture = createAccountTestApp();
    const login = async (qq: string, label: string) => {
      const { cookie, response } = await fixture.signIn(qq, label);
      const userId = await fixture.service.currentUserId(new Headers({ cookie }));
      if (!response.ok || !userId) throw new Error("No synthetic QQ login for fixture");
      return { userId, cookie };
    };
    const owner = await login("100001501", "Organizer");
    const red = await login("100001502", "RedPlayer");
    const blue = await login("100001503", "BluePlayer");
    const rival = await login("100001504", "AnotherPlayer");
    const outsider = await login("100001505", "Viewer");
    const referee = options.staff ? await login("100001506", "Referee") : null;
    const revoked = options.staff ? await login("100001507", "RevokedReferee") : null;
    const camera = options.staff ? await login("100001508", "CaptureOperator") : null;
    let clockOffset = 0;
    const now = () => Date.now() + clockOffset;
    const port = await loopbackPort();
    const origin = `http://${host}:${port}`;
    store = createCEEPrivateMatchProvisionStore(join(directory, "provision.sqlite"));
    const provision = new CEEPrivateMatchProvisionService({
      accounts: fixture.service,
      store,
      mayCreate: (id) => id === owner.userId,
      now,
    });
    const reads = { runtime: 0 };
    const official = options.official === true;
    const officialTimeLimit = options.timeLimit ?? 45;
    const officialMatchPoint = options.matchPoint ?? 4;
    const hasPresence = options.staff || official;
    if (official) {
      checkpointStore = new CEEPrivateMatchRuntimeStore({
        path: join(directory, "official-runtime.sqlite"),
        create: true,
      });
    }
    const officialRegistry =
      checkpointStore &&
      new CEEPrivateMatchProvisionRegistry({
        provision,
        checkpointStore,
        configure: () => ({
          settings: {
            ...createDefaultCEESettings(2026),
            timeLimit: officialTimeLimit,
            maxAttempts: 1,
          },
          now,
          pauseOnDisconnect: true,
          pausePublicCaptureLabel: "Capture source",
          duelRules: { matchPoint: officialMatchPoint },
          catalog: {
            version: "synthetic-official-fixture",
            seriesKeyFor: (id) => (id === 2 || id === 3 ? "shared-series" : `series-${id}`),
          },
          pickAnswer: async () => character(1),
          getCharacter: async (id) => character(id, id === 2 || id === 3),
          searchCharacters: async (keyword) => {
            const needle = keyword.toLowerCase();
            return [1, 2, 3, 4]
              .map((id) => ({ id, label: `角色${id}` }))
              .filter(
                ({ id, label }) => label.includes(needle) || `character ${id}`.includes(needle)
              );
          },
        }),
        broadcast: () => ({
          now,
          publishAcceptedGuesses: true,
          publicGuessNames: createCEEPublicGuessNameIndex([1, 2, 3, 4].map((id) => character(id))),
          publicFeedback: ["gender", "year", "rating", "popularity"],
          approvedDuelTeamLabels: new Map([
            ["team-1", "Red"],
            ["team-2", "Blue"],
          ]),
        }),
      });
    const runtimeCache = new Map<string, CEEPrivateMatchRuntime>();
    const broadcasts = new Map<string, CEEPrivateMatchLiveBroadcast>();
    const findRuntime = (id: string) => {
      reads.runtime++;
      if (officialRegistry) return officialRegistry.findRuntime(id);
      const cached = runtimeCache.get(id);
      if (cached) return cached;
      const runtime = provision.createRuntime(id, {
        settings: {
          ...createDefaultCEESettings(2026),
          timeLimit: options.staff ? 60 : 0,
          maxAttempts: 1,
        },
        ...(options.staff
          ? { pauseOnDisconnect: true, pausePublicCaptureLabel: "Capture source" }
          : {}),
        catalog: { version: "synthetic-fixture", seriesKeyFor: (id) => `series-${id}` },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
      });
      if (runtime) runtimeCache.set(id, runtime);
      return runtime ?? undefined;
    };
    const app = createCEEProvisionedMatchTransport(provision, {
      trustedOrigin: origin,
      drain: admission,
      ...(hasPresence
        ? {
            presence: { disconnectGraceMs: 0, heartbeatMs: 250, leaseMs: 1_000 },
            verifyAssignedCapture: async (headers: Headers, id: string) => {
              if (officialRegistry) return officialRegistry.verifyAssignedCapture(headers, id);
              const userId = await provision.access.readSiteUser(headers);
              const assignmentGeneration = userId
                ? runtimeCache.get(id)?.captureConnectionKey(userId)
                : null;
              return userId && assignmentGeneration != null
                ? { userId, assignmentGeneration, writerGeneration: 0, revision: 0 }
                : null;
            },
          }
        : {}),
      findRuntime,
      findBroadcast: (id) => {
        if (officialRegistry) return officialRegistry.findBroadcast(id);
        if (!options.staff) return undefined;
        const cached = broadcasts.get(id);
        if (cached) return cached;
        const runtime = findRuntime(id);
        if (!runtime) return undefined;
        const broadcast = new CEEPrivateMatchLiveBroadcast({
          matchId: id,
          runtime,
          access: provision.access,
          now,
          approvedLabelsByPlayerId: new Map(),
          approvedDuelTeamLabels: new Map([
            ["team-1", "Red"],
            ["team-2", "Blue"],
          ]),
        });
        broadcasts.set(id, broadcast);
        return broadcast;
      },
    });
    const running = app.listen({ hostname: host, port: 0 });
    stopApi = () => running.stop(true);
    const backendPort = running.server?.port;
    if (!backendPort) throw new Error("No isolated enrollment API listener");
    const module = (await import(
      pathToFileURL(join(clientDir, "scripts/cee-enrollment-fixture-vite.mjs")).href
    )) as {
      startEnrollmentFixtureVite(args: {
        clientDir: string;
        cacheDir: string;
        host: string;
        port: number;
        backendPort: number;
      }): Promise<{ close(): Promise<unknown> }>;
    };
    vite = await module.startEnrollmentFixtureVite({
      clientDir,
      cacheDir: join(directory, "vite-cache"),
      host,
      port,
      backendPort,
    });
    return {
      origin,
      close,
      drain,
      reads,
      restoreOfficialRuntime: (id: string) => {
        const release = admission.tryAcquire();
        if (!release) return false;
        try {
          return officialRegistry?.reload(id) ?? false;
        } finally {
          release();
        }
      },
      moveClockTo: (time: number) => {
        clockOffset = time - Date.now();
      },
      cookies: {
        owner: owner.cookie,
        red: red.cookie,
        blue: blue.cookie,
        rival: rival.cookie,
        outsider: outsider.cookie,
        referee: referee?.cookie,
        revoked: revoked?.cookie,
        camera: camera?.cookie,
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
