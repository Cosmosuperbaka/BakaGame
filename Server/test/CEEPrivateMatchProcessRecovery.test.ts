import { expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { serialize } from "node:v8";
import { createAccountTestApp } from "./AccountFixtures";

function socketFor(port: number, cookie: string) {
  const socket = new WebSocket(
    `ws://127.0.0.1:${port}/api/cee/private-matches/process-match/socket`,
    { headers: { cookie } } as unknown as string[]
  );
  const inbox: Record<string, unknown>[] = [];
  socket.addEventListener("message", (event) => inbox.push(JSON.parse(String(event.data))));
  const ended = new Promise<void>((resolve) =>
    socket.addEventListener("close", () => resolve(), { once: true })
  );
  const opened = new Promise<boolean>((resolve) => {
    socket.addEventListener("open", () => resolve(true), { once: true });
    socket.addEventListener("error", () => resolve(false), { once: true });
    socket.addEventListener("close", () => resolve(false), { once: true });
  });
  const send = (value: unknown) => socket.send(JSON.stringify(value));
  const next = async () => {
    const deadline = Date.now() + 3_000;
    while (!inbox.length && Date.now() < deadline) await Bun.sleep(5);
    if (!inbox.length) throw new Error("No isolated child frame");
    return inbox.shift()!;
  };
  return { inbox, ended, opened, send, next, socket };
}

test("a forced new native process restores accepted unacknowledged guess and settlement once", async () => {
  const root = realpathSync(tmpdir());
  const dir = mkdtempSync(join(root, "BakaGame-process-recovery-"));
  const socketList: ReturnType<typeof socketFor>[] = [];
  const workers = new Set<ReturnType<typeof Bun.spawn>>();
  try {
    const account = createAccountTestApp();
    const login = async (qq: string, name: string) => {
      const { response, cookie } = await account.signIn(qq, name);
      expect(response.status).toBe(200);
      const userId = await account.service.currentUserId(new Headers({ cookie }));
      if (!userId) throw new Error("Synthetic account did not authenticate");
      return { userId, cookie };
    };
    const owner = await login("100000801", "Organizer");
    const red = await login("100000802", "RedPlayer");
    const blue = await login("100000803", "BluePlayer");
    const outsider = await login("100000804", "Outsider");
    const manifest = {
      matchId: "process-match",
      ownerUserId: owner.userId,
      refereeUserIds: [],
      entrants: [
        { userId: red.userId, seatId: "red-seat", teamId: "red" },
        { userId: blue.userId, seatId: "blue-seat", teamId: "blue" },
      ],
    };
    writeFileSync(join(dir, "auth-fixture.bin"), serialize({ db: account.db, manifest }), {
      flag: "wx",
      mode: 0o600,
    });
    const ready = join(dir, "ready");
    const marker = join(dir, "committed-unacked");
    const arm = join(dir, "hold-next-save");
    const workerPath = join(
      import.meta.dir,
      "support",
      "CEEPrivateMatchProcessWorker.child.test.ts"
    );

    const waitFile = async (path: string, worker: ReturnType<typeof Bun.spawn>) => {
      const deadline = Date.now() + 5_000;
      while (!existsSync(path)) {
        if (worker.exitCode !== null || Date.now() >= deadline) {
          if (worker.exitCode !== null && worker.stderr) {
            const output = await new Response(worker.stderr as ReadableStream).text();
            throw new Error(
              `Isolated fixture exited before ${basename(path)}: ${output.slice(-2500)}`
            );
          }
          throw new Error(`Isolated fixture did not produce ${basename(path)}`);
        }
        await Bun.sleep(10);
      }
    };
    const launch = async (mode: "create" | "restore") => {
      if (existsSync(ready)) unlinkSync(ready);
      const child = Bun.spawn([process.execPath, "--no-env-file", "test", workerPath], {
        env: {
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          BKG_E2E_PROCESS_ROOT: dir,
          BKG_E2E_PROCESS_MODE: mode,
        },
        stdout: "ignore",
        stderr: "pipe",
      });
      workers.add(child);
      await waitFile(ready, child);
      const port = Number(readFileSync(ready, "utf8"));
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Invalid isolate port");
      const connect = (cookie: string) => {
        const session = socketFor(port, cookie);
        socketList.push(session);
        return session;
      };
      const control = connect(owner.cookie);
      const a = connect(red.cookie);
      const b = connect(blue.cookie);
      const ownerEntry = await control.next();
      const redEntry = await a.next();
      const blueEntry = await b.next();
      return { child, port, connect, control, a, b, ownerEntry, redEntry, blueEntry };
    };
    const command = async (
      client: ReturnType<typeof socketFor>,
      payload: object,
      operation: string
    ) => {
      client.send(payload);
      const frame = await client.next();
      expect(frame.operation).toBe(operation);
      return frame.state as { roundId?: string; phase?: string; attempts?: number };
    };
    const commitThenKill = async (
      generation: Awaited<ReturnType<typeof launch>>,
      player: ReturnType<typeof socketFor>,
      packet: object
    ) => {
      writeFileSync(arm, "hold", { flag: "wx", mode: 0o600 });
      player.send(packet);
      await waitFile(marker, generation.child);
      expect(player.inbox).toEqual([]);
      // Terminate only this test's child; no lookup by executable name, port, or owner service.
      generation.child.kill("SIGKILL");
      await generation.child.exited;
      workers.delete(generation.child);
      expect(generation.child.exitCode === 0).toBe(false);
      await player.ended;
      expect(player.inbox).toEqual([]);
      unlinkSync(marker);
    };
    const initial = await launch("create");
    const denied = initial.connect(outsider.cookie);
    expect(await denied.opened).toBe(false);
    expect(denied.inbox).toEqual([]);
    const open = await command(initial.control, { operation: "open" }, "open");
    const roundId = open.roundId;
    if (!roundId) throw new Error("Fixture did not open a native round");
    const guess = (
      client: ReturnType<typeof socketFor>,
      id: string,
      characterId: number,
      operation = "guess"
    ) => command(client, { operation: "guess", roundId: id, characterId }, operation);
    await commitThenKill(initial, initial.a, { operation: "guess", roundId, characterId: 2 });

    const restarted = await launch("restore");
    expect(restarted.child.pid).not.toBe(initial.child.pid);
    expect(restarted.redEntry).toMatchObject({
      operation: "entry",
      state: {
        matchId: manifest.matchId,
        roomId: "process-room",
        seatId: "red-seat",
        teamId: "red",
        phase: "guessing",
        roundId,
        attempts: 1,
      },
    });
    await guess(restarted.a, roundId, 2, "denied");
    await commitThenKill(restarted, restarted.b, { operation: "guess", roundId, characterId: 1 });

    const restored = await launch("restore");
    expect(restored.child.pid).not.toBe(restarted.child.pid);
    expect(restored.ownerEntry).toMatchObject({
      operation: "entry",
      state: {
        phase: "settled",
        roundId,
        duel: { scores: [0, 3] },
      },
    });
    const readout = await fetch(
      `http://127.0.0.1:${restored.port}/api/cee/private-matches/process-match/broadcast-readout`,
      {
        headers: { cookie: owner.cookie },
      }
    );
    expect(readout.status).toBe(200);
    const official = await readout.json();
    expect(official.scores.map(({ score }: { score: number }) => score)).toEqual([0, 3]);
    expect(official.releasedQuestion).toBeUndefined();
    expect(official.revealableQuestionNumber).toBeUndefined();
    expect(restored.blueEntry).toMatchObject({
      operation: "entry",
      state: { seatId: "blue-seat", teamId: "blue", attempts: 1 },
    });
    await guess(restored.b, roundId, 1, "denied");
    expect(await command(restored.control, { operation: "entry" }, "entry")).toMatchObject({
      duel: { scores: [0, 3] },
    });

    const next = await command(restored.control, { operation: "open" }, "open");
    if (!next.roundId) throw new Error("Fixture did not open the next question");
    expect(next.roundId).not.toBe(roundId);
    await guess(restored.a, next.roundId, 3, "denied");
    await guess(restored.b, next.roundId, 3);
    await guess(restored.a, next.roundId, 4);
    expect(await command(restored.control, { operation: "entry" }, "entry")).toMatchObject({
      duel: { scores: [0, 3] },
    });
  } finally {
    for (const { socket } of socketList) socket.close();
    for (const worker of workers) {
      if (worker.exitCode === null) worker.kill("SIGKILL");
      await worker.exited;
    }
    const resolved = realpathSync(dir);
    if (dirname(resolved) !== root || !basename(resolved).startsWith("BakaGame-process-recovery-"))
      throw new Error("Unexpected recovery fixture path");
    for (const file of readdirSync(resolved)) unlinkSync(join(resolved, file));
    rmdirSync(resolved);
  }
}, 25_000);
