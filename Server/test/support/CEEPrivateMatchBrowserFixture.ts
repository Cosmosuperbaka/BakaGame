import { createCEEPublicGuessNameIndex } from "../../src/application/CEEPrivateMatchBroadcastNames";
import { removeOwnedFixtureDirectory } from "./CEEPrivateFixtureCleanup";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { createServer as createTCPServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { CEEPrivateMatchAccess } from "../../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchLiveBroadcast } from "../../src/application/CEEPrivateMatchLiveBroadcast";
import { CEEPrivateMatchRoom } from "../../src/application/CEEPrivateMatchRoom";
import { CEEPrivateMatchRuntime } from "../../src/application/CEEPrivateMatchRuntime";
import type { CEEPrivateMatchPresenceOptions } from "../../src/application/CEEPrivateMatchSocketPresence";
import type { CEEDuelRules } from "../../src/domain/CEEMatchDuel";
import { createCEEMatchRoster } from "../../src/domain/CEEMatchRoster";
import { CEEPrivateMatchRuntimeStore } from "../../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../../src/shared/Index";
import { createCEEPrivateMatchTransport } from "../../src/transport/routes/CEEPrivateMatchTransport";
import { createAccountTestApp } from "../AccountFixtures";
import { character } from "../CEENativeFixtures";

const host = "127.0.0.1";
const matchId = "browser-match";
const roomId = "browser-fixed-room";
const privateTools = "/private-tools/cee/matches/";
const clientDir = resolve(import.meta.dir, "../../../Client");

async function selectLoopbackPort() {
  const listener = createTCPServer();
  return await new Promise<number>((ok, reject) => {
    listener.once("error", reject);
    listener.listen(0, host, () => {
      const addr = listener.address();
      listener.close((error) => {
        if (error || !addr || typeof addr === "string")
          reject(error ?? new Error("No fixture port"));
        else ok(addr.port);
      });
    });
  });
}

async function closeFixtureFiles(directory: string) {
  for (const filename of ["match.sqlite", "match.sqlite-wal", "match.sqlite-shm"]) {
    try {
      await unlink(resolve(directory, filename));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  await rmdir(directory);
}
interface BrowserFixtureOptions {
  maxAttempts?: number;
  durable?: boolean;
  duelSeed?: Partial<CEEDuelRules>;
  timeLimit?: number;
  pauseOnDisconnect?: boolean;
  captureActor?: boolean;
  captureArmed?: boolean;
  presence?: CEEPrivateMatchPresenceOptions;
  qualification?: "solo" | "teams";
  qualifierQuestions?: number;
  matchPoint?: number;
  answers?: readonly number[];
}

function fixtureAnswers(options: BrowserFixtureOptions) {
  if (options.captureActor && !options.pauseOnDisconnect) {
    throw new Error("Synthetic capture requires explicit disconnect protection");
  }
  if (options.qualification && options.duelSeed)
    throw new Error("A qualifier cannot use a duel seed");
  const answerIds = [...(options.answers ?? [])];
  const searchLimit = options.qualification ? 12 : 4;
  if (answerIds.some((id) => !Number.isInteger(id) || id < 1 || id > searchLimit))
    throw new RangeError("Fixture answers must be searchable character IDs");
  return { answerIds, searchLimit };
}

async function provisionFixtureCapture(
  backendPort: number,
  origin: string,
  cookie: string,
  armed: boolean
) {
  const endpoint = `http://${host}:${backendPort}/api/cee/private-matches/${matchId}/capture-config`;
  const observed = await fetch(endpoint, { headers: { cookie, origin } });
  if (!observed.ok) throw new Error("Could not read synthetic capture settings");
  const { revision } = (await observed.json()) as { revision?: number };
  const result = await fetch(endpoint, {
    method: "POST",
    headers: { cookie, origin, "content-type": "application/json" },
    body: JSON.stringify({
      key: "fixture-camera",
      armed,
      ...(typeof revision === "number" ? { expectedRevision: revision } : {}),
    }),
  });
  if (!result.ok) throw new Error("Could not provision synthetic fixture capture");
}
/** Synthetic local accounts and characters; uses the actual fixed match HTTP + WS application. */
export async function startCEEPrivateMatchBrowserFixture(options: BrowserFixtureOptions = {}) {
  options = { ...options, presence: options.presence && { ...options.presence } };
  const { answerIds, searchLimit } = fixtureAnswers(options);
  const duelSeed = structuredClone(options.duelSeed);
  let answerIndex = 0;
  const { signIn, service } = createAccountTestApp();
  const login = async (qq: string, label: string) => {
    const { cookie, response } = await signIn(qq, label);
    const userId = await service.currentUserId(new Headers({ cookie }));
    if (!response.ok || !userId) throw new Error("Synthetic fixture sign-in failed");
    return { userId, cookie };
  };
  const owner = await login("100001201", "Organizer");
  const red = await login("100001202", "RedPlayer");
  const blue = await login("100001203", "BluePlayer");
  const outsider = await login("100001204", "Unlisted");
  const capture = options.captureActor ? await login("100001207", "ApprovedCapture") : null;
  const green = options.qualification ? await login("100001205", "GreenPlayer") : null;
  const partner = options.qualification === "teams" ? await login("100001206", "RedPartner") : null;
  const makeSeat = (account: { userId: string }, seatId: string, name: string, teamId: string) => ({
    userId: account.userId,
    seatId,
    name,
    ...(options.qualification === "solo" ? {} : { teamId }),
  });
  const seats = [
    makeSeat(red, "red-seat", "Red", "red"),
    makeSeat(blue, "blue-seat", "Blue", "blue"),
    ...(green ? [makeSeat(green, "green-seat", "Green", "green")] : []),
    ...(partner ? [makeSeat(partner, "red-partner-seat", "Red partner", "red")] : []),
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: owner.userId,
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(service, (id) => (id === matchId ? roster : null));
  const cacheRoot = resolve(tmpdir());
  const cacheDir = await mkdtemp(resolve(cacheRoot, "bkg-browser-fixture-"));
  let persistenceDir: string | undefined;
  let store: CEEPrivateMatchRuntimeStore | undefined;
  let vite: { close(): Promise<void> } | undefined;
  let stopServer: (() => Promise<void>) | undefined;
  const close = async () => {
    try {
      await vite?.close();
    } finally {
      try {
        await stopServer?.();
      } finally {
        try {
          store?.close();
          if (persistenceDir) await closeFixtureFiles(persistenceDir);
        } finally {
          removeOwnedFixtureDirectory(cacheDir, cacheRoot, "bkg-browser-fixture-");
        }
      }
    }
  };
  try {
    if (options.durable) {
      // Keep even synthetic checkpoint data outside of Vite's optimization/HTTP directories.
      persistenceDir = await mkdtemp(resolve(tmpdir(), "bkg-browser-private-db-"));
      store = new CEEPrivateMatchRuntimeStore({
        path: resolve(persistenceDir, "match.sqlite"),
        create: true,
      });
    }
    let runtime: CEEPrivateMatchRuntime;
    const buildRuntime = (
      checkpointStore?: CEEPrivateMatchRuntimeStore,
      mode: "create" | "restore" = "create"
    ) =>
      new CEEPrivateMatchRuntime({
        matchId,
        roomId,
        access,
        seats,
        ...(options.qualification
          ? {
              qualifier: {
                questions: options.qualifierQuestions ?? 1,
                matchPoint: options.matchPoint ?? 3,
              },
            }
          : { duel: { teams: ["red", "blue"] as const, rules: duelSeed } }),
        settings: {
          ...createDefaultCEESettings(2026),
          nonstopMode: true,
          timeLimit: options.timeLimit ?? 0,
          ...(options.maxAttempts !== undefined || options.qualification
            ? { maxAttempts: options.maxAttempts ?? 1 }
            : {}),
        },
        ...(checkpointStore
          ? {
              checkpoint: {
                store: checkpointStore,
                mode,
                rosterVersion: options.qualification
                  ? `fixed-browser-qualifier-${options.qualification}-v1`
                  : "browser-fixture",
              },
            }
          : {}),
        pauseOnDisconnect: options.pauseOnDisconnect,
        pausePublicCaptureLabel: "转播端",
        pausePublicLabelsBySeat: new Map(seats.map(({ seatId, name }) => [seatId, name])),
        pickAnswer: async () =>
          character(
            answerIds[
              options.durable && options.qualification
                ? runtime.nativeSnapshot().roundNumber
                : answerIndex++
            ] ?? 1
          ),
        getCharacter: async (id) => character(id),
        searchCharacters: async (query) =>
          Array.from({ length: searchLimit }, (_, index) => index + 1)
            .filter((id) => character(id).name.includes(query))
            .map((id) => ({ id, label: character(id).name })),
        catalog: {
          version: "fixture",
          seriesKeyFor: (id) => (id === 2 || id === 3 ? "fixture-series" : `series-${id}`),
        },
      });
    const entry = new CEEPrivateMatchRoom(access, (id) =>
      id === matchId ? { matchId, roomId, phase: "open" } : null
    );
    const buildBroadcast = (liveRuntime: CEEPrivateMatchRuntime) =>
      new CEEPrivateMatchLiveBroadcast({
        matchId,
        runtime: liveRuntime,
        access,
        approvedLabelsByPlayerId: new Map(seats.map(({ seatId, name }) => [seatId, name])),
        publicFeedback: ["gender"],
        publishAcceptedGuesses: true,
        publicGuessNames: createCEEPublicGuessNameIndex(
          Array.from({ length: searchLimit }, (_, i) => character(i + 1))
        ),
        approvedDuelTeamLabels: new Map([
          ["red", "Red"],
          ["blue", "Blue"],
        ]),
      });
    runtime = buildRuntime(store);
    let broadcast = buildBroadcast(runtime);
    const restartDurableQualifier = () => {
      if (!options.durable || !options.qualification || !persistenceDir || !store)
        throw new Error("Only a fixed durable qualifier fixture may replace its writer");
      const reopened = new CEEPrivateMatchRuntimeStore({
        path: resolve(persistenceDir, "match.sqlite"),
        create: false,
      });
      let replacement: CEEPrivateMatchRuntime;
      let nextBroadcast: CEEPrivateMatchLiveBroadcast;
      try {
        replacement = buildRuntime(reopened, "restore");
        nextBroadcast = buildBroadcast(replacement);
      } catch (error) {
        reopened.close();
        throw error;
      }
      const oldStore = store;
      runtime = replacement;
      broadcast = nextBroadcast;
      store = reopened;
      oldStore.close();
    };
    const reads = { runtime: 0, broadcast: 0 };
    const port = await selectLoopbackPort();
    const origin = `http://${host}:${port}`;
    const app = createCEEPrivateMatchTransport({
      access,
      entry,
      trustedOrigin: origin,
      presence:
        options.pauseOnDisconnect || runtime.usesTimedRecovery()
          ? (options.presence ?? true)
          : undefined,
      captureCandidates: capture
        ? (id) =>
            id === matchId
              ? [{ key: "fixture-camera", label: "转播测试账号", userId: capture.userId }]
              : []
        : undefined,
      findRuntime: (id) => {
        reads.runtime += 1;
        return id === matchId ? runtime : undefined;
      },
      findBroadcast: (id) => {
        reads.broadcast += 1;
        return id === matchId ? broadcast : undefined;
      },
    });
    stopServer = async () => {
      if (app.server) await app.stop(true);
    };
    app.listen({ hostname: host, port: 0 });
    const backendPort = app.server?.port;
    if (!backendPort) throw new Error("No fixed match fixture backend port");
    if (capture) {
      await provisionFixtureCapture(
        backendPort,
        origin,
        owner.cookie,
        options.captureArmed ?? true
      );
    }
    const scriptPath = pathToFileURL(
      resolve(clientDir, "scripts/cee-private-match-fixture-vite.mjs")
    );
    const { startFixtureVite } = (await import(scriptPath.href)) as {
      startFixtureVite(
        this: void,
        options: {
          clientDir: string;
          cacheDir: string;
          host: string;
          port: number;
          backendPort: number;
        }
      ): Promise<{ close(): Promise<void> }>;
    };
    vite = await startFixtureVite({ clientDir, cacheDir, host, port, backendPort });
    const base = `${origin}${privateTools}${matchId}`;
    return {
      origin,
      matchId,
      roomId,
      reads,
      close,
      restartDurableQualifier,
      urls: {
        owner: `${base}/organizer`,
        player: `${base}/player`,
        broadcast: `${base}/broadcast-preview`,
        capture: `${base}/capture-preview`,
      },
      cookies: {
        owner: owner.cookie,
        red: red.cookie,
        blue: blue.cookie,
        outsider: outsider.cookie,
        green: green?.cookie,
        partner: partner?.cookie,
        capture: capture?.cookie,
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
