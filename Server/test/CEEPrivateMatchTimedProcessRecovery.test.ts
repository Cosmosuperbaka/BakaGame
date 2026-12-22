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
import { createAccountTestApp } from "./AccountFixtures";

type View = {
  phase: string;
  roundId?: string;
  attempts?: number;
  pause?: { state: string; remainingMs: number | null; missingCount: number; resumeAt?: number };
  duel?: { scores: readonly number[] };
};
type Reply = { operation: string; state?: View };
function attach(port: number, cookie: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/cee/private-matches/process-match/socket`, {
    headers: { cookie },
  } as unknown as string[]);
  const inbox: Reply[] = [];
  ws.addEventListener("message", (event) => inbox.push(JSON.parse(String(event.data))));
  const closed = new Promise<void>((resolve) =>
    ws.addEventListener("close", () => resolve(), { once: true })
  );
  const next = async () => {
    const until = Date.now() + 3_000;
    while (!inbox.length && Date.now() < until) await Bun.sleep(5);
    if (!inbox.length) throw new Error("Fixture did not send private WS state");
    return inbox.shift()!;
  };
  const send = (value: unknown) => ws.send(JSON.stringify(value));
  return { ws, inbox, closed, send, next };
}

test("timed native match remains single-settled and keeps paused deadline after two forced process losses", async () => {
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
    const fixture = createAccountTestApp();
    const login = async (qq: string, name: string) => {
      const { cookie, response } = await fixture.signIn(qq, name);
      expect(response.status).toBe(200);
      const userId = await fixture.service.currentUserId(new Headers({ cookie }));
      if (!userId) throw new Error("Synthetic OTP account did not authenticate");
      return { cookie, userId };
    };
    const owner = await login("100000831", "Organizer");
    const red = await login("100000832", "RedPlayer");
    const blue = await login("100000833", "BluePlayer");
    const manifest = {
      matchId: "process-match",
      ownerUserId: owner.userId,
      refereeUserIds: [],
      entrants: [
        { userId: red.userId, seatId: "red-seat", teamId: "red" },
        { userId: blue.userId, seatId: "blue-seat", teamId: "blue" },
      ],
    };
    writeFileSync(join(dir, "auth-fixture.bin"), serialize({ db: fixture.db, manifest }), {
      flag: "wx",
      mode: 0o600,
    });
    writeClock();
    const ready = join(dir, "ready");
    const marker = join(dir, "committed-unacked");
    const arm = join(dir, "hold-next-save");
    const workerPath = join(
      import.meta.dir,
      "support",
      "CEEPrivateMatchProcessWorker.child.test.ts"
    );
    const waitFile = async (path: string, worker: ReturnType<typeof Bun.spawn>) => {
      const until = Date.now() + 5_000;
      while (!existsSync(path)) {
        if (worker.exitCode !== null) {
          const error = worker.stderr
            ? await new Response(worker.stderr as ReadableStream).text()
            : "";
          throw new Error(`Child exited before ${basename(path)}: ${error.slice(-2000)}`);
        }
        if (Date.now() >= until) throw new Error(`Child did not create ${basename(path)}`);
        await Bun.sleep(5);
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
          BKG_E2E_PROCESS_PROFILE: "timed",
        },
        stdout: "ignore",
        stderr: "pipe",
      });
      workers.add(child);
      await waitFile(ready, child);
      const port = Number(readFileSync(ready, "utf8"));
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Invalid loopback port");
      const connect = (cookie: string) => {
        const client = attach(port, cookie);
        sockets.push(client);
        return client;
      };
      const judge = connect(owner.cookie);
      const state = await judge.next();
      expect(state.operation).toBe("entry");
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
        return { a, b, redEntry, blueEntry };
      };
      return { child, judge, state: state.state, players };
    };
    const kill = async (child: ReturnType<typeof Bun.spawn>) => {
      // The only target is an actual process handle created by this test.
      child.kill("SIGKILL");
      expect(await child.exited).not.toBe(0);
      workers.delete(child);
    };
    const send = async (actor: ReturnType<typeof attach>, request: object, expected: string) => {
      actor.send(request);
      const reply = await actor.next();
      expect(reply.operation).toBe(expected);
      return reply.state;
    };
    const view = (actor: ReturnType<typeof attach>) => send(actor, { operation: "entry" }, "entry");
    const open = async (actor: ReturnType<typeof attach>) => {
      const state = await send(actor, { operation: "open" }, "open");
      if (!state?.roundId) throw new Error("Did not start real native question");
      return state.roundId;
    };
    const guess = (
      actor: ReturnType<typeof attach>,
      roundId: string,
      characterId: number,
      expected = "guess"
    ) => send(actor, { operation: "guess", roundId, characterId }, expected);

    const before = await launch("create");
    await send(before.judge, { operation: "open" }, "denied");
    const { a } = await before.players();
    const round1 = await open(before.judge);
    await guess(a, round1, 1);
    writeClock(9_999);
    expect(await view(before.judge)).toMatchObject({
      phase: "guessing",
      roundId: round1,
      duel: { scores: [0, 0] },
    });
    writeFileSync(arm, "hold timer settlement", { flag: "wx", mode: 0o600 });
    writeClock(1);
    before.judge.send({ operation: "entry" });
    await waitFile(marker, before.child);
    expect(before.judge.inbox).toEqual([]);
    await kill(before.child);
    expect(before.judge.inbox).toEqual([]);
    unlinkSync(marker);

    const after = await launch("restore");
    expect(after.state).toMatchObject({
      phase: "settled",
      roundId: round1,
      duel: { scores: [3, 0] },
    });
    expect(await view(after.judge)).toMatchObject({
      phase: "settled",
      roundId: round1,
      duel: { scores: [3, 0] },
    });
    await send(after.judge, { operation: "open" }, "denied");
    const active = await after.players();
    expect(active.blueEntry.state?.attempts).toBe(1);
    await guess(active.b, round1, 1, "denied");

    writeClock(1_000);
    const round2 = await open(after.judge);
    expect(round2).not.toBe(round1);
    writeClock(6_000);
    active.b.ws.close();
    await active.b.closed;
    let paused: View | undefined;
    for (let i = 0; i < 40; i++) {
      paused = await view(after.judge);
      if (paused?.pause?.state === "paused") break;
      await Bun.sleep(10);
    }
    expect(paused).toMatchObject({
      phase: "guessing",
      roundId: round2,
      pause: { state: "paused", remainingMs: 4_000 },
    });

    const returning = await after.players();
    expect(returning.blueEntry.state?.attempts).toBe(0);
    expect((await send(after.judge, { operation: "resume" }, "resume"))?.pause).toMatchObject({
      state: "resuming",
      remainingMs: 4_000,
      resumeAt: clock + 3_000,
    });
    writeClock(1_500);
    expect((await view(after.judge))?.pause?.state).toBe("resuming");
    await kill(after.child);
    writeClock(90_000);
    const reloaded = await launch("restore");
    expect(reloaded.state).toMatchObject({
      phase: "guessing",
      roundId: round2,
      pause: { state: "paused", remainingMs: 4_000 },
    });
    expect(reloaded.state?.pause?.resumeAt).toBeUndefined();
    await send(reloaded.judge, { operation: "resume" }, "denied");
    writeClock(60_000);
    expect(await view(reloaded.judge)).toMatchObject({
      roundId: round2,
      pause: { remainingMs: 4_000 },
      duel: { scores: [3, 0] },
    });

    const back = await reloaded.players();
    expect(back.blueEntry.state?.attempts).toBe(0);
    const resume = await send(reloaded.judge, { operation: "resume" }, "resume");
    expect(resume?.pause).toMatchObject({
      state: "resuming",
      remainingMs: 4_000,
      resumeAt: clock + 3_000,
    });
    writeClock(2_999);
    await guess(back.a, round2, 1, "denied");
    expect((await view(back.a))?.attempts).toBe(0);
    writeClock(1);
    expect((await view(back.a))?.pause).toBeUndefined();
    writeClock(3_999);
    expect(await view(reloaded.judge)).toMatchObject({ phase: "guessing", roundId: round2 });
    writeClock(1);
    expect(await view(reloaded.judge)).toMatchObject({
      phase: "settled",
      roundId: round2,
      duel: { scores: [3, 0] },
    });
    expect((await view(back.a))?.attempts).toBe(1);
  } finally {
    for (const client of sockets) client.ws.close();
    for (const child of workers) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await child.exited;
    }
    const resolved = realpathSync(dir);
    if (dirname(resolved) !== root || !basename(resolved).startsWith("BakaGame-process-recovery-"))
      throw new Error("Unexpected recovery fixture directory");
    for (const file of readdirSync(resolved)) unlinkSync(join(resolved, file));
    rmdirSync(resolved);
  }
}, 25_000);
