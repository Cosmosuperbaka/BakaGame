import { expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { serialize } from "node:v8";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createAccountTestApp } from "./AccountFixtures";

type View = {
  phase: string;
  roundId?: string;
  attempts?: number;
  pause?: { state: string; missingCount: number; remainingMs: number | null; resumeAt?: number };
};
type Reply = { operation: string; state?: View };
function attach(url: string, cookie: string) {
  const socket = new WebSocket(url, { headers: { cookie } } as unknown as string[]);
  const inbox: Reply[] = [];
  socket.addEventListener("message", (event) => inbox.push(JSON.parse(String(event.data))));
  const closed = new Promise<void>((resolve) =>
    socket.addEventListener("close", () => resolve(), { once: true })
  );
  const opened = new Promise<boolean>((resolve) => {
    socket.addEventListener("open", () => resolve(true), { once: true });
    socket.addEventListener("error", () => resolve(false), { once: true });
    socket.addEventListener("close", () => resolve(false), { once: true });
  });
  const next = async () => {
    const until = Date.now() + 3_000;
    while (!inbox.length && Date.now() < until) await Bun.sleep(5);
    if (!inbox.length) throw new Error("No frame from isolated child");
    return inbox.shift()!;
  };
  return {
    socket,
    closed,
    opened,
    inbox,
    next,
    send: (payload: unknown) => socket.send(JSON.stringify(payload)),
  };
}

test("genuine dedicated capture survives forced service restart without restoring connection presence or spending the clock", async () => {
  const root = realpathSync(tmpdir());
  const dir = mkdtempSync(join(root, "BakaGame-process-recovery-"));
  const workers = new Set<ReturnType<typeof Bun.spawn>>();
  const sockets: ReturnType<typeof attach>[] = [];
  let clock = Date.now();
  const writeClock = (delta = 0) => {
    clock += delta;
    const staged = join(dir, "clock-new");
    writeFileSync(staged, String(clock), { flag: "wx", mode: 0o600 });
    renameSync(staged, join(dir, "clock"));
  };
  try {
    let loginClock = Date.now();
    const fixture = createAccountTestApp({ now: () => loginClock });
    const login = async (qq: string, name: string) => {
      const { cookie, response } = await fixture.signIn(qq, name);
      expect(response.status).toBe(200);
      const userId = await fixture.service.currentUserId(new Headers({ cookie }));
      if (!userId) throw new Error("Fixture OTP did not authenticate");
      return { cookie, userId };
    };
    const owner = await login("100000941", "Organizer");
    const red = await login("100000942", "RedPlayer");
    const blue = await login("100000943", "BluePlayer");
    const caster = await login("100000944", "Capture");
    const standby = await login("100000945", "Alternate");
    const referee = await login("100000946", "Referee");
    loginClock += 61_000;
    const captureRelogin = await login("100000944", "Capture");
    expect(captureRelogin.userId).toBe(caster.userId);
    expect(captureRelogin.cookie).not.toBe(caster.cookie);

    const manifest = {
      matchId: "process-match",
      ownerUserId: owner.userId,
      refereeUserIds: [referee.userId],
      entrants: [
        { userId: red.userId, seatId: "red-seat", teamId: "red" },
        { userId: blue.userId, seatId: "blue-seat", teamId: "blue" },
      ],
    };
    const captureCandidates = [
      { key: "approved", label: "Capture source", userId: caster.userId },
      { key: "alternate", label: "Alternate source", userId: standby.userId },
    ];
    writeFileSync(
      join(dir, "auth-fixture.bin"),
      serialize({ db: fixture.db, manifest, captureCandidates }),
      { flag: "wx", mode: 0o600 }
    );
    writeClock();

    const ready = join(dir, "ready");
    const marker = join(dir, "committed-unacked");
    const arm = join(dir, "hold-next-save");
    const workerPath = join(
      import.meta.dir,
      "support",
      "CEEPrivateMatchProcessWorker.child.test.ts"
    );
    const waitFile = async (path: string, child: ReturnType<typeof Bun.spawn>) => {
      const deadline = Date.now() + 5_000;
      while (!existsSync(path)) {
        if (child.exitCode !== null) {
          const message = child.stderr
            ? await new Response(child.stderr as ReadableStream).text()
            : "";
          throw new Error(`Fixture exited before ${basename(path)}: ${message.slice(-1700)}`);
        }
        if (Date.now() >= deadline) throw new Error(`Fixture did not create ${basename(path)}`);
        await Bun.sleep(10);
      }
    };
    const launch = async (mode: "create" | "restore") => {
      if (existsSync(ready)) unlinkSync(ready);
      const child = Bun.spawn([process.execPath, "--no-env-file", "test", workerPath], {
        env: {
          SystemRoot: process.env.SystemRoot,
          TMP: process.env.TMP,
          TEMP: process.env.TEMP,
          BKG_E2E_PROCESS_ROOT: dir,
          BKG_E2E_PROCESS_MODE: mode,
          BKG_E2E_PROCESS_PROFILE: "capture",
        },
        stdout: "ignore",
        stderr: "pipe",
      });
      workers.add(child);
      await waitFile(ready, child);
      const port = Number(readFileSync(ready, "utf8"));
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Invalid loopback port");
      const route = `127.0.0.1:${port}/api/cee/private-matches/process-match`;
      const connect = (cookie: string, capture = false) => {
        const client = attach(`ws://${route}/${capture ? "capture-socket" : "socket"}`, cookie);
        sockets.push(client);
        return client;
      };
      const read = (cookie: string, kind: string) =>
        fetch(`http://${route}/${kind}`, { headers: { cookie } });
      const status = async () => {
        const response = await read(owner.cookie, "capture-config");
        expect(response.status).toBe(200);
        return response.json();
      };
      const armCapture = async (cookie: string, revision: number) =>
        fetch(`http://${route}/capture-config`, {
          method: "POST",
          headers: { origin: "http://127.0.0.1", cookie, "content-type": "application/json" },
          body: JSON.stringify({ key: "approved", expectedRevision: revision, armed: true }),
        });
      const judge = connect(owner.cookie);
      const entry = await judge.next();
      expect(entry.operation).toBe("entry");
      const players = async () => {
        const a = connect(red.cookie);
        const b = connect(blue.cookie);
        const [redEntry, blueEntry] = await Promise.all([a.next(), b.next()]);
        expect(redEntry).toMatchObject({
          operation: "entry",
          state: { seatId: "red-seat", teamId: "red" },
        });
        expect(blueEntry).toMatchObject({
          operation: "entry",
          state: { seatId: "blue-seat", teamId: "blue" },
        });
        return { a, b };
      };
      return { child, connect, read, status, armCapture, judge, players, entry };
    };
    const cursor = () => {
      const store = new CEEPrivateMatchRuntimeStore({ path: join(dir, "runtime.sqlite") });
      try {
        const persisted = store.read(manifest.matchId);
        if (!persisted) throw new Error("Missing isolated SQLite runtime");
        return { generation: persisted.generation, revision: persisted.revision };
      } finally {
        store.close();
      }
    };
    const cmd = async (actor: ReturnType<typeof attach>, request: object, expected: string) => {
      actor.send(request);
      const reply = await actor.next();
      expect(reply.operation).toBe(expected);
      return reply.state;
    };
    const view = (actor: ReturnType<typeof attach>) => cmd(actor, { operation: "entry" }, "entry");
    const open = async (actor: ReturnType<typeof attach>) => {
      const state = await cmd(actor, { operation: "open" }, "open");
      if (!state?.roundId) throw new Error("No real native round");
      return state.roundId;
    };
    const guess = (
      actor: ReturnType<typeof attach>,
      roundId: string,
      characterId: number,
      expected = "guess"
    ) => cmd(actor, { operation: "guess", roundId, characterId }, expected);
    const close = async (actor: ReturnType<typeof attach>) => {
      actor.socket.close();
      await actor.closed;
    };

    const first = await launch("create");
    const originalConfig = await first.status();
    expect(originalConfig).toMatchObject({
      assigned: false,
      armed: false,
      established: false,
      online: false,
    });
    const { a, b } = await first.players();
    const normalRef = first.connect(referee.cookie);
    await normalRef.next();
    const firstRound = await open(first.judge);
    await close(first.judge);
    await close(normalRef);
    const returningHost = first.connect(owner.cookie);
    expect(await returningHost.next()).toMatchObject({
      operation: "entry",
      state: { phase: "guessing", roundId: firstRound },
    });
    expect((await view(a))?.pause).toBeUndefined();
    await guess(a, firstRound, 1);
    await guess(b, firstRound, 1);
    const beforeArm = await first.status();
    expect((await first.armCapture(referee.cookie, beforeArm.revision)).status).toBe(404);
    const armed = await first.armCapture(owner.cookie, beforeArm.revision);
    expect(armed.status).toBe(200);
    expect(await armed.json()).toMatchObject({
      assigned: true,
      armed: true,
      online: false,
      established: false,
      selectedKey: "approved",
    });
    expect(JSON.stringify(await first.status())).not.toContain(caster.userId);
    writeClock(1_000);
    const secondRound = await open(returningHost);
    expect((await view(returningHost))?.pause).toBeUndefined(); // Previously unestablished actor does not block.
    const unauthorized = first.connect(standby.cookie, true);
    expect(await unauthorized.opened).toBe(false);
    const capture1 = first.connect(caster.cookie, true);
    const capture2 = first.connect(caster.cookie, true);
    expect(await capture1.next()).toEqual({ operation: "capture-ready" });
    expect(await capture2.next()).toEqual({ operation: "capture-ready" });
    expect(await first.status()).toMatchObject({ established: true, online: true });
    writeClock(11_000);
    await close(capture1);
    await Bun.sleep(280);
    expect((await view(a))?.pause).toBeUndefined();

    // Complete the final tab's disconnect, then halt only this process after SQLite persists its pause.
    writeFileSync(arm, "hold capture loss", { flag: "wx", mode: 0o600 });
    capture2.socket.close();
    await waitFile(marker, first.child);
    first.child.kill("SIGKILL");
    expect(await first.child.exited).not.toBe(0);
    workers.delete(first.child);
    unlinkSync(marker);
    const beforeRestore = cursor();

    writeClock(120_000);
    const restarted = await launch("restore");
    expect(cursor().generation).toBe(beforeRestore.generation + 1);
    expect(restarted.entry).toMatchObject({
      operation: "entry",
      state: {
        roomId: "process-room",
        phase: "guessing",
        roundId: secondRound,
        pause: { state: "paused", remainingMs: 4_000 },
        duel: { scores: [3, 3] },
      },
    });
    expect(await restarted.status()).toMatchObject({
      assigned: true,
      armed: true,
      online: false,
      established: true,
      selectedKey: "approved",
      editable: false,
    });
    const after = await restarted.players();
    expect((await view(after.a))?.attempts).toBe(0);
    await cmd(restarted.judge, { operation: "resume" }, "denied");
    for (const user of [owner, referee, standby]) {
      const impostor = restarted.connect(user.cookie, true);
      expect(await impostor.opened).toBe(false);
      expect(impostor.inbox).toEqual([]);
    }
    const casterGame = restarted.connect(captureRelogin.cookie);
    expect(await casterGame.opened).toBe(false);
    expect(casterGame.inbox).toEqual([]);
    const captured = restarted.connect(captureRelogin.cookie, true);
    expect(await captured.next()).toEqual({ operation: "capture-ready" });
    expect(await restarted.status()).toMatchObject({
      online: true,
      selectedKey: "approved",
      established: true,
    });
    expect((await view(restarted.judge))?.pause).toMatchObject({
      state: "paused",
      missingCount: 0,
      remainingMs: 4_000,
    });
    const captureView = await restarted.read(captureRelogin.cookie, "capture-readout");
    expect(captureView.status).toBe(200);
    const projected = await captureView.json();
    expect(projected.pause).toMatchObject({ state: "paused", remainingMs: 4_000 });
    expect(projected.releasedQuestion).toBeUndefined();
    expect(JSON.stringify(projected)).not.toContain(caster.userId);
    expect((await restarted.read(captureRelogin.cookie, "adjudication")).status).toBe(404);
    expect((await restarted.read(standby.cookie, "capture-readout")).status).toBe(404);
    const forbidden = restarted.connect(captureRelogin.cookie, true);
    expect(await forbidden.next()).toEqual({ operation: "capture-ready" });
    forbidden.send({ operation: "resume" }); // The capture socket carries only presence, never game commands.
    await Promise.race([
      forbidden.closed,
      Bun.sleep(2_000).then(() => {
        throw new Error("Capture command was not refused");
      }),
    ]);
    expect(forbidden.inbox).toEqual([]);
    expect((await view(restarted.judge))?.pause).toMatchObject({
      state: "paused",
      missingCount: 0,
    });
    const refAgain = restarted.connect(referee.cookie);
    await refAgain.next();
    await cmd(refAgain, { operation: "resume" }, "denied");
    const resume = await cmd(restarted.judge, { operation: "resume" }, "resume");
    expect(resume?.pause).toMatchObject({
      state: "resuming",
      resumeAt: clock + 3_000,
      remainingMs: 4_000,
    });
    writeClock(2_999);
    await guess(after.a, secondRound, 1, "denied");
    expect((await view(after.a))?.attempts).toBe(0);
    writeClock(1);
    expect((await view(after.a))?.pause).toBeUndefined();
    writeClock(3_999);
    expect(await view(restarted.judge)).toMatchObject({ phase: "guessing", roundId: secondRound });
    writeClock(1);
    expect(await view(restarted.judge)).toMatchObject({
      phase: "settled",
      roundId: secondRound,
      duel: { scores: [3, 3] },
    });
    expect((await view(after.a))?.attempts).toBe(1);
  } finally {
    for (const actor of sockets) actor.socket.close();
    for (const child of workers) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await child.exited;
    }
    const found = realpathSync(dir);
    if (dirname(found) !== root || !basename(found).startsWith("BakaGame-process-recovery-"))
      throw new Error("Unexpected recovery fixture directory");
    for (const file of readdirSync(found)) unlinkSync(join(found, file));
    rmdirSync(found);
  }
}, 25_000);
