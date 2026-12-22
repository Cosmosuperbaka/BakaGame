import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";
import { startCEEPrivateMatchBrowserFixture } from "./support/CEEPrivateMatchBrowserFixture";

interface Frame {
  readonly operation: string;
  readonly state?: { roundId?: string; phase?: string };
}

function connect(origin: string, matchId: string, cookie: string, endpoint = "socket") {
  const address = new URL(`/api/cee/private-matches/${matchId}/${endpoint}`, origin);
  address.protocol = "ws:";
  const socket = new WebSocket(address, {
    headers: { cookie, origin },
  } as unknown as string[]);
  const frames: Frame[] = [];
  socket.addEventListener("message", (event) =>
    frames.push(JSON.parse(String(event.data)) as Frame)
  );
  return {
    socket,
    async frame() {
      const until = Date.now() + 4_000;
      while (!frames.length && Date.now() < until) await Bun.sleep(10);
      const frame = frames.shift();
      if (!frame) throw new Error("Expected authorized fixture socket frame");
      return frame;
    },
  };
}

for (const armed of [true, false]) {
  test.skipIf(process.env.CEE_PRIVATE_BROWSER !== "1")(
    `durable capture browser fixture keeps heartbeats read-only and enforces armed=${armed}`,
    async () => {
      const fixture = await startCEEPrivateMatchBrowserFixture({
        durable: true,
        pauseOnDisconnect: true,
        captureActor: true,
        captureArmed: armed,
        presence: { disconnectGraceMs: 45, heartbeatMs: 50, leaseMs: 450 },
      });
      const sockets: WebSocket[] = [];
      try {
        const { matchId, origin, cookies } = fixture;
        if (!cookies.capture) throw new Error("Missing dedicated fixture capture account");
        const api = `${origin}/api/cee/private-matches/${matchId}`;
        const request = (endpoint: string, cookie = cookies.owner) =>
          fetch(`${api}/${endpoint}`, { headers: { cookie } });
        const state = async () => {
          const reply = await request("capture-config");
          expect(reply.status).toBe(200);
          return (await reply.json()) as {
            revision: number;
            armed: boolean;
            online: boolean;
            established: boolean;
            selectedKey?: string;
          };
        };
        expect(await state()).toMatchObject({
          armed,
          online: false,
          established: false,
          selectedKey: "fixture-camera",
        });
        const attach = (cookie: string, endpoint?: string) => {
          const client = connect(origin, matchId, cookie, endpoint);
          sockets.push(client.socket);
          return client;
        };
        const host = attach(cookies.owner);
        const red = attach(cookies.red);
        const blue = attach(cookies.blue);
        for (const client of [host, red, blue])
          expect((await client.frame()).operation).toBe("entry");
        host.socket.send(JSON.stringify({ operation: "open" }));
        expect(await host.frame()).toMatchObject({
          operation: "open",
          state: { phase: "guessing" },
        });
        expect(await (await request("broadcast-readout")).json()).not.toHaveProperty("pause");

        const beforeReady = await state();
        const capture = attach(cookies.capture, "capture-socket");
        expect(await capture.frame()).toEqual({ operation: "capture-ready" });
        const afterReady = await state();
        expect(afterReady).toMatchObject({
          armed,
          online: true,
          established: armed,
          revision: beforeReady.revision + Number(armed),
        });
        expect(JSON.stringify(afterReady)).not.toMatch(/userId|mailbox|sessionToken|seatId/);

        const second = attach(cookies.capture, "capture-socket");
        expect(await second.frame()).toEqual({ operation: "capture-ready" });
        await Bun.sleep(350); // More than six configured heartbeat intervals.
        expect(await state()).toEqual(afterReady);
        expect((await request("capture-readout", cookies.capture)).status).toBe(200);
        for (const path of ["adjudication", "capture-config", "broadcast-readout"])
          expect((await request(path, cookies.capture)).status).toBe(404);
        expect(
          (
            await fetch(`${api}/broadcast-release`, {
              method: "POST",
              headers: { cookie: cookies.capture, origin, "content-type": "application/json" },
              body: JSON.stringify({ expectedRevision: afterReady.revision }),
            })
          ).status
        ).toBe(404);

        capture.socket.close();
        await Bun.sleep(100);
        expect(await state()).toEqual(afterReady);
        second.socket.close();
        const until = Date.now() + 3_000;
        let afterDrop = await state();
        while (afterDrop.online && Date.now() < until) {
          await Bun.sleep(10);
          afterDrop = await state();
        }
        expect(afterDrop).toMatchObject({
          established: armed,
          online: false,
          revision: afterReady.revision + Number(armed),
        });
        const observer = await (await request("broadcast-readout")).json();
        if (armed)
          expect(observer.pause).toMatchObject({ state: "paused", missingLabels: ["转播端"] });
        else expect(observer.pause).toBeUndefined();
        expect(observer.releasedQuestion).toBeUndefined();
        expect(observer.revealableQuestionNumber).toBeUndefined();
      } finally {
        for (const socket of sockets) socket.close();
        await fixture.close();
      }
    },
    16_000
  );
}

test("restored capture hold cannot reopen gameplay or publish across the fixed cutoff", async () => {
  const directory = mkdtempSync(join(tmpdir(), "capture-fixed-end-"));
  const store = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "private.sqlite"),
    create: true,
  });
  try {
    const matchId = "capture-cutoff";
    const seats = [
      { userId: "a", seatId: "seat-a", name: "Alpha" },
      { userId: "b", seatId: "seat-b", name: "Beta" },
    ];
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
    const owner = new Headers({ fixture: "owner" });
    let now = 1_000;
    const endAt = 8_000;
    const make = (mode: "create" | "restore") =>
      new CEEPrivateMatchRuntime({
        matchId,
        roomId: "fixed",
        access,
        seats,
        endAt,
        pauseOnDisconnect: true,
        settings: { ...createDefaultCEESettings(2026), timeLimit: 5 },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        catalog: { version: "cutoff", seriesKeyFor: (id) => `series-${id}` },
        checkpoint: { store, mode, rosterVersion: "local" },
        now: () => now,
      });
    const first = make("create");
    const initial = await first.readCaptureConfig(owner);
    expect(
      await first.configureCapture(owner, "capture-account", true, initial?.revision, "fixture")
    ).toMatchObject({
      armed: true,
      established: false,
    });
    first.observePlayerPresence("seat-a", true);
    first.observePlayerPresence("seat-b", true);
    first.observeCapturePresence("capture-account", true);
    const round = (await first.open(owner))?.roundId;
    if (!round) throw new Error("Expected live question");
    now += 1_000;
    first.observeCapturePresence("capture-account", false);
    expect((await first.enter(owner))?.pause?.state).toBe("paused");
    now = endAt + 10;
    const restored = make("restore");
    expect((await restored.readCaptureConfig(owner))?.editable).toBe(false);
    expect(await restored.resume(owner)).toBeNull();
    expect(await restored.open(owner)).toBeNull();
    expect((await restored.enter(owner))?.matchPhase).toBe("archive");
    const closed = restored.broadcastSource();
    expect(closed.lifecycle.retired[round]?.outcome).toBe("canceled");
    expect(closed.lifecycle.settledQuestions).toBe(0);
    expect(closed.authorizedReveal).toBeUndefined();
    expect(closed.room.summary).toBeNull();
    const revision = store.read(matchId)?.revision;
    await restored.enter(owner);
    expect(store.read(matchId)?.revision).toBe(revision);
  } finally {
    store.close();
    for (const filename of readdirSync(directory)) unlinkSync(join(directory, filename));
    rmdirSync(directory);
  }
});
