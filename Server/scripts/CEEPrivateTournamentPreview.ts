import { CEE_TOURNAMENT_CLUE_KEYS } from "../src/shared/CEETournamentClues";
import { createCEEPublicGuessNameIndex } from "../src/application/CEEPrivateMatchBroadcastNames";
import { seedPrivateEventPreview } from "../test/support/CEEPrivateEventPreviewSeed";
// Standalone, loopback-only demonstration. Not imported by the production server.
import { randomBytes } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createAccountTestApp } from "../test/AccountFixtures";
import { makeOfflineData, offlineLookupRows } from "../test/support/CEEOfflineAnimeDirectory";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEProvisionedMatchTransport } from "../src/transport/routes/CEEProvisionedMatchTransport";
import { createDefaultCEESettings } from "../src/shared/Index";

const host = "127.0.0.1";
const args = process.argv.slice(2);
const flags = new Map<string, number>();
for (let i = 0; i < args.length; i += 2) {
  const k = args[i]!,
    v = args[i + 1];
  if (!["--ttl-minutes", "--teams"].includes(k) || flags.has(k) || !v || !/^\d+$/u.test(v))
    throw Error("Usage: --ttl-minutes 1..120 --teams 2..4");
  flags.set(k, Number(v));
}
const ttl = flags.get("--ttl-minutes") ?? 30,
  teamCount = flags.get("--teams") ?? 2;
if (ttl < 1 || ttl > 120 || teamCount < 2 || teamCount > 4) throw Error("Invalid demo settings");
const teamNames = ["星海", "冬木", "花咲", "学园"].slice(0, teamCount);
const playerRoleOrder = (["red", "blue", "green", "gold"] as const).slice(0, teamCount);
const clientDir = resolve(import.meta.dir, "../../Client");
const parent = await realpath(tmpdir());
const dir = await mkdtemp(join(parent, "BakaGame-private-demo-"));
const provisionStore = createCEEPrivateMatchProvisionStore(join(dir, "roster.sqlite"));
const checkpointStore = new CEEPrivateMatchRuntimeStore({
  path: join(dir, "match.sqlite"),
  create: true,
});
let closeAccounts: (() => Promise<void>) | undefined;
let vite: { close(): Promise<unknown> } | undefined, stopApi: (() => Promise<unknown>) | undefined;
const stop = Promise.withResolvers<void>();
let timeout: ReturnType<typeof setTimeout> | undefined;
const end = () => stop.resolve();
process.once("SIGINT", end);
process.once("SIGTERM", end);
try {
  const probe = createServer();
  const port = await new Promise<number>((resolve, reject) => {
    probe.on("error", reject).listen(0, host, () => {
      const addr = probe.address();
      if (!addr || typeof addr === "string") return reject(Error("Missing loopback address"));
      probe.close((e) => (e ? reject(e) : resolve(addr.port)));
    });
  });
  const origin = "http://127.0.0.1:" + port;
  const fixture = createAccountTestApp();
  closeAccounts = fixture.closeTestApp;
  const roles = {
    owner: "赛事主办方",
    owner2: "交流赛主办",
    outsider: "普通登录观众",
    red: "红队选手",
    blue: "蓝队选手",
    ...(teamCount >= 3 ? { green: "绿队选手" } : {}),
    ...(teamCount === 4 ? { gold: "金队选手" } : {}),
    camera: "直播席",
  } as const;
  type Role = keyof typeof roles;
  const accounts = new Map<Role, { userId: string; cookie: string; alias: string }>();
  for (const [i, role] of (Object.keys(roles) as Role[]).entries()) {
    const { response, cookie } = await fixture.signIn(String(100001501 + i), roles[role]!);
    const userId = await fixture.service.currentUserId(new Headers({ cookie }));
    if (!response.ok || !userId) throw Error("Fixture login failed");
    accounts.set(role, { userId, cookie, alias: randomBytes(24).toString("hex") });
  }
  const owner = accounts.get("owner")!,
    oh = new Headers({ cookie: owner.cookie });
  const provision = new CEEPrivateMatchProvisionService({
    accounts: fixture.service,
    store: provisionStore,
    mayCreate: (id) => id === owner.userId || id === accounts.get("owner2")?.userId,
    now: Date.now,
  });
  const publicGuessNames = createCEEPublicGuessNameIndex(offlineLookupRows);
  const registry = new CEEPrivateMatchProvisionRegistry({
    provision,
    checkpointStore,
    configure: () => ({
      ...makeOfflineData(),
      settings: { ...createDefaultCEESettings(2026), timeLimit: 90, maxAttempts: 8 },
      now: Date.now,
      pauseOnDisconnect: true,
      pausePublicCaptureLabel: "直播席",
      duelRules: { matchPoint: 6 },
    }),
    broadcast: () => ({
      now: Date.now,
      publishAcceptedGuesses: true,
      publicGuessNames,
      approvedDuelTeamLabels: new Map(teamNames.map((label, i) => ["team-" + (i + 1), label])),
    }),
  });
  const time = Date.now();
  const made = await provision.create(oh, {
    title: "星光邀请赛",
    startAt: time - 1000,
    endAt: time + (ttl + 5) * 60_000,
    timeZone: "Asia/Shanghai",
    mode: teamCount === 2 ? "duel" : "teamQualifier",
    seatLimit: teamCount,
    clueKeys: [...CEE_TOURNAMENT_CLUE_KEYS],
    teamCount,
    teamNames,
  });
  if (!made) throw Error("Cannot create preview match");
  const { matchId } = made;
  for (const role of [...playerRoleOrder, "camera"] as const) {
    const requestedRole = role === "camera" ? "capture" : "player";
    const applied = await provision.apply(
      new Headers({ cookie: accounts.get(role)!.cookie }),
      matchId,
      { label: roles[role]!, requestedRole }
    );
    const current = await provision.readOwner(oh, matchId);
    if (
      !current ||
      !applied?.application ||
      !(await provision.review(oh, matchId, {
        applicationId: applied.application.applicationId,
        decision: "approve",
        expectedRevision: current.revision,
        ...(role !== "camera" ? { teamId: "team-" + (playerRoleOrder.indexOf(role) + 1) } : {}),
      }))
    )
      throw Error("Cannot assign preview entrant");
  }
  const roster = await provision.readOwner(oh, matchId);
  if (!roster || !(await provision.seal(oh, matchId, roster.revision)))
    throw Error("Cannot seal preview roster");
  const runtime = registry.findRuntime(matchId);
  const capture = await runtime?.readCaptureConfig(oh);
  const cam = accounts.get("camera")!;
  const candidate = provision.captureCandidates(matchId).find((c) => c.userId === cam.userId);
  if (
    !capture ||
    !candidate ||
    !(await runtime!.configureCapture(oh, cam.userId, false, capture.revision, candidate.key)) ||
    !(await registry.verifyAssignedCapture(new Headers({ cookie: cam.cookie }), matchId))
  )
    throw Error("Cannot select preview capture");
  const app = createCEEProvisionedMatchTransport(provision, {
    eventDirectory: true,
    trustedOrigin: origin,
    findRuntime: registry.findRuntime,
    findBroadcast: registry.findBroadcast,
    presence: { disconnectGraceMs: 1500, heartbeatMs: 3000, leaseMs: 12000 },
    verifyAssignedCapture: registry.verifyAssignedCapture,
  });
  // Only expose the read-only account profile RPC used by the normal navbar, not the fixture account service.
  app.post("/api/rpc/account/me", async ({ request }) => {
    const r = await fixture.rpc(
      "account/me",
      undefined,
      request.headers.get("cookie") ?? undefined
    );
    return Response.json({ json: r.body }, { status: r.status });
  });
  const running = app.listen({ hostname: host, port: 0 });
  stopApi = () => running.stop(true);
  if (!running.server?.port) throw Error("Missing API port");
  await seedPrivateEventPreview({
    apiPort: running.server.port,
    origin,
    matchId,
    endAt: time + (ttl + 5) * 60_000,
    accounts,
    names: roles,
  });
  const mod = await import(
    pathToFileURL(join(clientDir, "scripts/cee-tournament-native-preview.mjs")).href
  );
  vite = await mod.startNativeTournamentPreview({
    clientDir,
    dir,
    port,
    apiPort: running.server.port,
    matchId,
    roles,
    accounts,
    lookupRows: offlineLookupRows,
    origin,
    ttl,
  });
  console.log(origin + "/");
  timeout = setTimeout(end, ttl * 60_000);
  await stop.promise;
} finally {
  if (timeout) clearTimeout(timeout);
  process.off("SIGINT", end);
  process.off("SIGTERM", end);
  try {
    await vite?.close();
  } finally {
    try {
      await stopApi?.();
    } finally {
      checkpointStore.close();
      provisionStore.close();
      await closeAccounts?.();
      const safe = await realpath(dir);
      if (dirname(safe) === parent && safe.startsWith(join(parent, "BakaGame-private-demo-")))
        await rm(safe, { recursive: true, force: true });
    }
  }
}
