import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import {
  createCEEPrivateMatchBackup,
  restoreCEEPrivateMatchBackup,
} from "../src/infrastructure/CEEPrivateMatchBackup";
import { createCEEProvisionedMatchTransport } from "../src/transport/routes/CEEProvisionedMatchTransport";
import { createDefaultCEESettings } from "../src/shared/Index";
import { createCEEPrivateMatchFixtureDrain } from "./support/CEEPrivateMatchFixtureDrain";
import { createAccountTestApp } from "./AccountFixtures";
import { character } from "./CEENativeFixtures";

test("drained paired private databases restore one sealed match on a new isolated listener", async () => {
  const root = resolve(tmpdir());
  const dir = mkdtempSync(join(root, "cee-paired-drain-loopback-"));
  const origin = "http://127.0.0.1";
  const sockets: WebSocket[] = [];
  const releases: (() => Promise<void>)[] = [];
  let authClock = Date.now() - 120_000;
  const auth = createAccountTestApp({ now: () => authClock });
  async function login(suffix: number, name: string) {
    const { cookie, response } = await auth.signIn(`10000710${suffix}`, name);
    const headers = new Headers({ cookie });
    const userId = await auth.service.currentUserId(headers);
    if (!response.ok || !userId) throw new Error("Synthetic sign-in unavailable");
    return { headers, cookie, userId };
  }
  const configure = (version = "safe-fixture-v1") => ({
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, maxAttempts: 1 },
    catalog: {
      version,
      seriesKeyFor: (id: number) => (id === 2 || id === 3 ? "shared-franchise" : `series-${id}`),
    },
    pickAnswer: async () => character(1),
    getCharacter: async (id: number) => character(id),
  });
  const start = (ownerId: string, provisionPath: string, gameplayPath: string, create: boolean) => {
    const records = createCEEPrivateMatchProvisionStore(provisionPath);
    const journals = new CEEPrivateMatchRuntimeStore({ path: gameplayPath, create });
    const gate = createCEEPrivateMatchFixtureDrain();
    const provision = new CEEPrivateMatchProvisionService({
      accounts: auth.service,
      store: records,
      mayCreate: (id) => id === ownerId,
    });
    const registry = new CEEPrivateMatchProvisionRegistry({
      provision,
      checkpointStore: journals,
      configure: () => configure(),
      broadcast: () => ({
        publishAcceptedGuesses: true,
        approvedDuelTeamLabels: new Map([
          ["team-1", "Red"],
          ["team-2", "Blue"],
        ]),
      }),
    });
    const app = createCEEProvisionedMatchTransport(provision, {
      trustedOrigin: origin,
      drain: gate,
      findRuntime: registry.findRuntime,
      findBroadcast: registry.findBroadcast,
    }).listen({ hostname: "127.0.0.1", port: 0 });
    let stopped = false;
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      await gate.drain();
      try {
        await app.stop(true);
      } finally {
        journals.close();
        records.close();
      }
    };
    releases.push(stop);
    const port = app.server?.port;
    if (!port) throw new Error("No isolated listener");
    return { provision, gate, stop, base: `http://127.0.0.1:${port}`, journal: journals };
  };
  const leaguePath = (id: string) => `/api/cee/private-matches/${id}`;
  const endpoint = (service: ReturnType<typeof start>, id: string, lane = "") =>
    service.base + leaguePath(id) + lane;
  function connect(
    service: ReturnType<typeof start>,
    id: string,
    actor: Awaited<ReturnType<typeof login>>
  ) {
    const socket = new WebSocket(endpoint(service, id, "/socket").replace("http:", "ws:"), {
      headers: { cookie: actor.cookie },
    } as unknown as string[]);
    sockets.push(socket);
    const pending: unknown[] = [];
    socket.addEventListener("message", (event) => pending.push(JSON.parse(String(event.data))));
    const command = (packet: object) => socket.send(JSON.stringify(packet));
    const read = async () => {
      const expires = Date.now() + 2_000;
      while (!pending.length && Date.now() < expires) await Bun.sleep(5);
      if (!pending.length) throw new Error("No expected isolated WS state");
      return pending.shift() as {
        operation: string;
        state?: { roundId?: string; seatId?: string; roomId?: string };
      };
    };
    return { command, read, socket };
  }
  try {
    const owner = await login(1, "Owner");
    const red = await login(2, "Red");
    const blue = await login(3, "Blue");
    const outsider = await login(4, "Spectator");
    const provisionPath = join(dir, "input-provision.sqlite");
    const gameplayPath = join(dir, "input-gameplay.sqlite");
    const original = start(owner.userId, provisionPath, gameplayPath, true);
    const setup = await original.provision.create(owner.headers, {
      title: "Paired SQLite exercise",
      mode: "duel",
      seatLimit: 2,
      timeZone: "UTC",
      startAt: Date.now() - 1_000,
      endAt: Date.now() + 180_000,
    });
    if (!setup) throw new Error("Provision failed");
    const { matchId } = setup;
    let revision = setup.revision;
    for (const [actor, label, team] of [
      [red, "Red", "team-1"],
      [blue, "Blue", "team-2"],
    ] as const) {
      const draft = await original.provision.apply(actor.headers, matchId, { label });
      if (!draft?.application) throw new Error("No applicant");
      const active = await original.provision.readOwner(owner.headers, matchId);
      if (!active) throw new Error("No organizer");
      const approved = await original.provision.review(owner.headers, matchId, {
        applicationId: draft.application.applicationId,
        decision: "approve",
        teamId: team,
        expectedRevision: active.revision,
      });
      if (!approved) throw new Error("Approve failed");
      revision = approved.revision;
    }
    expect(await original.provision.seal(owner.headers, matchId, revision)).toMatchObject({
      sealed: true,
    });
    const operator = connect(original, matchId, owner);
    const a = connect(original, matchId, red);
    const b = connect(original, matchId, blue);
    const [oldSeat] = await Promise.all([a.read(), b.read(), operator.read()]);
    expect(oldSeat.state?.seatId).toBeTruthy();
    operator.command({ operation: "open" });
    const opened = await operator.read();
    const roundId = opened.state?.roundId;
    expect(roundId).toBeTruthy();
    a.command({ operation: "guess", roundId, characterId: 2 });
    expect(await a.read()).toMatchObject({ operation: "guess" });
    b.command({ operation: "guess", roundId, characterId: 1 });
    expect(await b.read()).toMatchObject({
      operation: "guess",
      state: { duel: { scores: [0, 3] } },
    });
    const get = (service: ReturnType<typeof start>, actor: typeof owner, lane = "") =>
      fetch(endpoint(service, matchId, lane), { headers: actor.headers });
    const cursor = await (await get(original, owner, "/adjudication")).json();
    expect(cursor.canReveal).toBe(true);
    const release = await fetch(endpoint(original, matchId, "/broadcast-release"), {
      method: "POST",
      headers: { cookie: owner.cookie, origin, "content-type": "application/json" },
      body: JSON.stringify({
        roundId,
        operationId: "sealed-pair-reveal-001",
        expectedRevision: cursor.revision,
      }),
    });
    expect(release.status).toBe(200);
    const originalReadout = await (await get(original, owner, "/broadcast-readout")).json();
    expect(originalReadout.releasedQuestion).toMatchObject({ number: 1, answerLabel: "角色1" });

    await original.gate.drain();
    const quiescent = original.journal.read(matchId);
    expect(original.gate.isAccepting()).toBe(false);
    expect((await get(original, owner, "/broadcast-readout")).status).toBe(404);
    if (operator.socket.readyState === WebSocket.OPEN) {
      const closed = new Promise<number>((done) =>
        operator.socket.addEventListener("close", (event) => done(event.code), { once: true })
      );
      operator.command({ operation: "open" });
      expect(await closed).toBe(1008);
    }
    expect(original.journal.read(matchId)).toEqual(quiescent);
    await original.stop();
    const originalProvisionBytes = readFileSync(provisionPath);
    const originalGameplayBytes = readFileSync(gameplayPath);
    const artifactDirectory = join(dir, "paired");
    const restoreDirectory = join(dir, "restore");
    await createCEEPrivateMatchBackup({
      matchId,
      provisionPath,
      gameplayPath,
      artifactDirectory,
      configure: configure(),
    });
    const wrongDirectory = join(dir, "wrong-version");
    await expect(
      Promise.resolve().then(() =>
        restoreCEEPrivateMatchBackup({
          matchId,
          artifactDirectory,
          restoreDirectory: wrongDirectory,
          configure: configure("wrong-version"),
        })
      )
    ).rejects.toThrow();
    expect(existsSync(wrongDirectory)).toBe(false);
    const wrongMatchDirectory = join(dir, "wrong-match");
    await expect(
      Promise.resolve().then(() =>
        restoreCEEPrivateMatchBackup({
          matchId: "unrelated-fixture",
          artifactDirectory,
          restoreDirectory: wrongMatchDirectory,
          configure: configure(),
        })
      )
    ).rejects.toThrow();
    expect(existsSync(wrongMatchDirectory)).toBe(false);
    expect(readFileSync(provisionPath).equals(originalProvisionBytes)).toBe(true);
    expect(readFileSync(gameplayPath).equals(originalGameplayBytes)).toBe(true);
    await restoreCEEPrivateMatchBackup({
      matchId,
      artifactDirectory,
      restoreDirectory,
      configure: configure(),
    });
    const restored = start(
      owner.userId,
      join(restoreDirectory, "provision.sqlite"),
      join(restoreDirectory, "gameplay.sqlite"),
      false
    );
    authClock += 61_000;
    const newOwner = await login(1, "Owner");
    const newRed = await login(2, "Red");
    const newBlue = await login(3, "Blue");
    expect(newRed.userId).toBe(red.userId);
    expect(newRed.cookie).not.toBe(red.cookie);
    expect((await get(restored, outsider)).status).toBe(404);
    expect((await get(restored, newRed, "/broadcast-readout")).status).toBe(404);
    const restoredReadout = await (await get(restored, newOwner, "/broadcast-readout")).json();
    expect(restoredReadout.scores).toEqual(originalReadout.scores);
    expect(restoredReadout.releasedQuestion).toEqual(originalReadout.releasedQuestion);
    const host2 = connect(restored, matchId, newOwner);
    const a2 = connect(restored, matchId, newRed);
    const b2 = connect(restored, matchId, newBlue);
    const [saved] = await Promise.all([a2.read(), b2.read(), host2.read()]);
    expect(saved.state).toMatchObject({
      seatId: oldSeat.state?.seatId,
      roomId: oldSeat.state?.roomId,
      duel: { scores: [0, 3] },
    });
    host2.command({ operation: "open" });
    const q2 = (await host2.read()).state?.roundId;
    expect(q2).toBeTruthy();
    expect(q2).not.toBe(roundId);
    a2.command({ operation: "guess", roundId: q2, characterId: 3 });
    expect(await a2.read()).toMatchObject({ operation: "denied" });
    expect(
      (await (await get(restored, newOwner, "/broadcast-readout")).json()).releasedQuestion
    ).toBeUndefined();
  } finally {
    sockets.forEach((socket) => socket.close());
    for (const close of releases.reverse()) await close();
    if (
      dirname(resolve(dir)) !== root ||
      !resolve(dir).startsWith(join(root, "cee-paired-drain-loopback-"))
    )
      throw new Error("Unsafe local fixture cleanup");
    rmSync(dir, { recursive: true, force: true });
  }
}, 12_000);
