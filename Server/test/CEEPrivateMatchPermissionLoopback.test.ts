import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { createCEEProvisionedMatchTransport } from "../src/transport/routes/CEEProvisionedMatchTransport";
import { createAccountTestApp } from "./AccountFixtures";
import { character } from "./CEENativeFixtures";

test("private provision first checks match roles and only approved capture heartbeat affects the game", async () => {
  const temp = resolve(tmpdir());
  const dir = mkdtempSync(join(temp, "cee-permission-loopback-"));
  const records = createCEEPrivateMatchProvisionStore(join(dir, "entries.sqlite"));
  const journal = new CEEPrivateMatchRuntimeStore({ path: join(dir, "game.sqlite"), create: true });
  const live: WebSocket[] = [];
  let stop: (() => Promise<unknown>) | undefined;
  try {
    const account = createAccountTestApp();
    async function login(n: number, name: string) {
      const { cookie, response } = await account.signIn(`10000310${n}`, name);
      const headers = new Headers({ cookie });
      const id = await account.service.currentUserId(headers);
      if (!response.ok || !id) throw new Error("Synthetic sign-in failed");
      return { id, cookie, headers };
    }
    const owner = await login(1, "Owner");
    const red = await login(2, "Red");
    const blue = await login(3, "Blue");
    const capture = await login(4, "Capture");
    const revoked = await login(5, "Revoked");
    const outsider = await login(6, "Outsider");
    const provision = new CEEPrivateMatchProvisionService({
      accounts: account.service,
      store: records,
      mayCreate: (id) => id === owner.id,
    });
    const created = await provision.create(owner.headers, {
      title: "Synthetic match",
      timeZone: "UTC",
      startAt: Date.now() - 1_000,
      endAt: Date.now() + 180_000,
      mode: "duel",
      seatLimit: 2,
    });
    if (!created) throw new Error("No synthetic provision");
    const { matchId } = created;
    async function apply(
      actor: typeof owner,
      label: string,
      requestedRole: "player" | "capture" | "referee"
    ) {
      const result = await provision.apply(actor.headers, matchId, { label, requestedRole });
      if (!result?.application) throw new Error("No synthetic application");
      return result.application.applicationId;
    }
    async function review(applicationId: string, decision: "approve" | "revoke", teamId?: string) {
      const current = await provision.readOwner(owner.headers, matchId);
      if (!current) throw new Error("No roster to review");
      const result = await provision.review(owner.headers, matchId, {
        applicationId,
        decision,
        ...(teamId ? { teamId } : {}),
        expectedRevision: current.revision,
      });
      if (!result) throw new Error("Review did not commit");
      return result.revision;
    }
    await review(await apply(red, "Red entrant", "player"), "approve", "team-1");
    await review(await apply(blue, "Blue entrant", "player"), "approve", "team-2");
    await review(await apply(capture, "OBS lane", "capture"), "approve");
    const revokedId = await apply(revoked, "Former referee", "referee");
    await review(revokedId, "approve");
    const revision = await review(revokedId, "revoke");
    expect(await provision.seal(owner.headers, matchId, revision)).toMatchObject({ sealed: true });

    const registry = new CEEPrivateMatchProvisionRegistry({
      provision,
      checkpointStore: journal,
      configure: () => ({
        settings: { ...createDefaultCEESettings(2026), timeLimit: 30, maxAttempts: 1 },
        pauseOnDisconnect: true,
        catalog: { version: "permission-fixture", seriesKeyFor: (id) => `series-${id}` },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
      }),
      broadcast: () => ({ publishAcceptedGuesses: true }),
    });
    let runtimeLoads = 0;
    let broadcasts = 0;
    const origin = "http://127.0.0.1";
    const app = createCEEProvisionedMatchTransport(provision, {
      trustedOrigin: origin,
      verifyAssignedCapture: registry.verifyAssignedCapture,
      presence: { heartbeatMs: 50, disconnectGraceMs: 0, leaseMs: 300 },
      findRuntime: (id) => {
        runtimeLoads++;
        return registry.findRuntime(id);
      },
      findBroadcast: (id) => {
        broadcasts++;
        return registry.findBroadcast(id);
      },
    }).listen({ hostname: "127.0.0.1", port: 0 });
    stop = () => app.stop(true);
    const api = `http://127.0.0.1:${app.server?.port}/api/cee/private-matches/${matchId}`;
    const get = (actor: typeof owner, lane = "") => fetch(api + lane, { headers: actor.headers });
    const dial = (actor: typeof owner, lane: string) => {
      const ws = new WebSocket(api.replace("http:", "ws:") + lane, {
        headers: { cookie: actor.cookie, origin },
      } as unknown as string[]);
      live.push(ws);
      const frames: unknown[] = [];
      ws.addEventListener("message", (e) => frames.push(JSON.parse(String(e.data))));
      const terminated = new Promise<void>((done) =>
        ws.addEventListener("close", () => done(), { once: true })
      );
      return { ws, frames, terminated, send: (data: object) => ws.send(JSON.stringify(data)) };
    };
    async function waitFrame(client: ReturnType<typeof dial>) {
      const until = Date.now() + 2_000;
      while (!client.frames.length && Date.now() < until) await Bun.sleep(5);
      if (!client.frames.length) throw new Error("No test WS packet");
      return client.frames.shift();
    }
    for (const actor of [outsider, revoked]) {
      for (const lane of ["", "/capture-readout", "/broadcast-readout"]) {
        expect((await get(actor, lane)).status).toBe(404);
      }
      for (const lane of ["/socket", "/capture-socket"]) {
        const connection = dial(actor, lane);
        await connection.terminated;
        expect(connection.frames).toEqual([]);
      }
    }
    expect((await get(capture, "/capture-readout")).status).toBe(404);
    expect(runtimeLoads).toBe(0);
    expect(broadcasts).toBe(0);
    expect(journal.read(matchId)).toBeNull();

    const redGame = dial(red, "/socket");
    const blueGame = dial(blue, "/socket");
    const operator = dial(owner, "/socket");
    for (const game of [redGame, blueGame, operator]) {
      expect(await waitFrame(game)).toMatchObject({ operation: "entry" });
    }
    const beforeCapture = await (await get(owner, "/capture-config")).json();
    const candidate = beforeCapture.candidates.find(
      (row: { label: string }) => row.label === "OBS lane"
    );
    if (!candidate) throw new Error("Approved capture not in candidate list");
    const selected = await fetch(api + "/capture-config", {
      method: "POST",
      headers: { cookie: owner.cookie, origin, "content-type": "application/json" },
      body: JSON.stringify({
        key: candidate.key,
        armed: true,
        expectedRevision: beforeCapture.revision,
      }),
    });
    expect(selected.status).toBe(200);
    expect((await get(capture, "/capture-readout")).status).toBe(200);
    const sealed = journal.read(matchId)?.revision;
    const loadCount = runtimeLoads;
    const ineligible = dial(red, "/capture-socket");
    await ineligible.terminated;
    expect(ineligible.frames).toEqual([]);
    expect(runtimeLoads).toBe(loadCount);
    expect(journal.read(matchId)?.revision).toBe(sealed);
    const source = dial(capture, "/capture-socket");
    expect(await waitFrame(source)).toEqual({ operation: "capture-ready" });
    expect(journal.read(matchId)?.revision).toBe((sealed ?? 0) + 1);
    operator.send({ operation: "open" });
    const opened = (await waitFrame(operator)) as {
      operation: string;
      state?: { roundId?: string };
    };
    expect(opened.operation).toBe("open");
    expect(opened.state?.roundId).toBeTruthy();
    redGame.send({ operation: "guess", roundId: opened.state?.roundId, characterId: 1 });
    const accepted = await waitFrame(redGame);
    expect(accepted).toMatchObject({ operation: "guess", state: { attempts: 1 } });
    const after = journal.read(matchId)?.revision;
    expect(after).toBeGreaterThan(sealed ?? 0);
  } finally {
    live.forEach((ws) => ws.close());
    await stop?.();
    journal.close();
    records.close();
    if (
      dirname(resolve(dir)) !== temp ||
      !resolve(dir).startsWith(join(temp, "cee-permission-loopback-"))
    )
      throw new Error("Unsafe fixture cleanup directory");
    rmSync(dir, { recursive: true, force: true });
  }
}, 10_000);
