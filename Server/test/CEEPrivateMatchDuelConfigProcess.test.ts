import { expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serialize } from "node:v8";

import type { CEEDuelRules } from "../src/domain/CEEMatchDuel";
import { createAccountTestApp } from "./AccountFixtures";

type Worker = ReturnType<typeof Bun.spawn>;
type Frame = Readonly<{
  operation: string;
  state?: { roundId?: string; duel?: { phase: string; scores: readonly number[] } };
}>;
const matchId = "process-match";
const origin = "http://127.0.0.1";

async function awaitMarker(path: string, worker: Worker) {
  const until = Date.now() + 6_000;
  while (!existsSync(path)) {
    if (worker.exitCode !== null || Date.now() > until)
      throw new Error("Isolated fixture marker not produced");
    await Bun.sleep(10);
  }
}

function connect(port: number, cookie: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/cee/private-matches/${matchId}/socket`, {
    headers: { cookie },
  } as unknown as string[]);
  const frames: Frame[] = [];
  socket.addEventListener("message", (e) => frames.push(JSON.parse(String(e.data)) as Frame));
  const read = async () => {
    const deadline = Date.now() + 4_000;
    while (!frames.length && Date.now() < deadline) await Bun.sleep(5);
    const frame = frames.shift();
    if (!frame) throw new Error("Missing isolated process frame");
    return frame;
  };
  return {
    socket,
    read,
    async command(packet: Record<string, unknown>, expected: string) {
      socket.send(JSON.stringify(packet));
      const frame = await read();
      expect(frame.operation).toBe(expected);
      return frame.state;
    },
  };
}

test("pre-start false survives a new process after commit before reply and preserves BP in actual overtime", async () => {
  const directory = mkdtempSync(join(tmpdir(), "BakaGame-process-recovery-"));
  const workers: Worker[] = [];
  const sockets: WebSocket[] = [];
  const file = (name: string) => join(directory, name);
  try {
    let signInClock = Date.now() - 120_000;
    const auth = createAccountTestApp({ now: () => signInClock });
    const login = async (qq: string, name: string) => {
      const { cookie, response } = await auth.signIn(qq, name);
      const userId = await auth.service.currentUserId(new Headers({ cookie }));
      if (!response.ok || !userId) throw new Error("Synthetic login unavailable");
      return { cookie, userId };
    };
    const owner = await login("100000881", "Owner");
    const red = await login("100000882", "Red");
    const blue = await login("100000883", "Blue");
    signInClock += 61_000;
    const postRestartOwner = await login("100000881", "Owner");
    expect(postRestartOwner.userId).toBe(owner.userId);
    expect(postRestartOwner.cookie).not.toBe(owner.cookie);
    writeFileSync(
      file("auth-fixture.bin"),
      serialize({
        db: auth.db,
        manifest: {
          matchId,
          ownerUserId: owner.userId,
          refereeUserIds: [],
          entrants: [
            { userId: red.userId, seatId: "red-seat", teamId: "red" },
            { userId: blue.userId, seatId: "blue-seat", teamId: "blue" },
          ],
        },
      }),
      { flag: "wx", mode: 0o600 }
    );
    const workerPath = join(
      import.meta.dir,
      "support",
      "CEEPrivateMatchProcessWorker.child.test.ts"
    );
    const launch = async (mode: "create" | "restore") => {
      if (existsSync(file("ready"))) unlinkSync(file("ready"));
      const child = Bun.spawn([process.execPath, "--no-env-file", "test", workerPath], {
        env: {
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          BKG_E2E_PROCESS_ROOT: directory,
          BKG_E2E_PROCESS_MODE: mode,
        },
        stdout: "ignore",
        stderr: "ignore",
      });
      workers.push(child);
      await awaitMarker(file("ready"), child);
      const port = Number(readFileSync(file("ready"), "utf8"));
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Invalid local port");
      const url = `${origin}:${port}/api/cee/private-matches/${matchId}/duel-rules`;
      return {
        child,
        port,
        read: async (cookie: string) => {
          const reply = await fetch(url, { headers: { cookie } });
          expect(reply.status).toBe(200);
          return (await reply.json()) as {
            rules: CEEDuelRules;
            revision: number;
            editable: boolean;
          };
        },
        update: (cookie: string, expectedRevision: number, rules: CEEDuelRules) =>
          fetch(url, {
            method: "POST",
            headers: { cookie, origin, "content-type": "application/json" },
            body: JSON.stringify({ expectedRevision, rules }),
          }),
      };
    };

    const first = await launch("create");
    const original = await first.read(owner.cookie);
    expect(original).toMatchObject({ editable: true, rules: { resetBPOnOvertime: true } });
    const updated = { ...original.rules, matchPoint: 3, resetBPOnOvertime: false };
    expect((await first.update(red.cookie, original.revision, updated)).status).toBe(404);
    writeFileSync(file("hold-next-save"), "hold", { flag: "wx", mode: 0o600 });
    let delivered = false;
    const waiting = first.update(owner.cookie, original.revision, updated).then(
      () => {
        delivered = true;
      },
      () => undefined
    );
    await awaitMarker(file("committed-unacked"), first.child);
    expect(delivered).toBe(false);
    first.child.kill("SIGKILL");
    await first.child.exited;
    await waiting;
    expect(delivered).toBe(false);

    const second = await launch("restore");
    expect(second.child.pid).not.toBe(first.child.pid);
    const restored = await second.read(postRestartOwner.cookie);
    expect(restored).toMatchObject({ editable: true, rules: updated });
    expect(restored.revision).toBeGreaterThan(original.revision);
    const stale = await second.update(postRestartOwner.cookie, original.revision, original.rules);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "stale_revision" });

    const operator = connect(second.port, postRestartOwner.cookie);
    const a = connect(second.port, red.cookie);
    const b = connect(second.port, blue.cookie);
    for (const client of [operator, a, b]) {
      sockets.push(client.socket);
      expect((await client.read()).operation).toBe("entry");
    }
    const open = async () => {
      const round = await operator.command({ operation: "open" }, "open");
      if (!round?.roundId) throw new Error("Expected native round");
      return round.roundId;
    };
    const guess = (client: typeof a, roundId: string, characterId: number, expected = "guess") =>
      client.command({ operation: "guess", roundId, characterId }, expected);

    const lockedIn = await open();
    const live = await second.read(postRestartOwner.cookie);
    expect(live.editable).toBe(false);
    const locked = await second.update(postRestartOwner.cookie, live.revision, original.rules);
    expect(locked.status).toBe(409);
    expect(await locked.json()).toEqual({ error: "rules_locked" });
    await guess(a, lockedIn, 2);
    await guess(b, lockedIn, 3);
    const qualification = await open();
    await guess(a, qualification, 1);
    const result = await guess(b, qualification, 1);
    expect(result?.duel).toMatchObject({ phase: "overtime", scores: [3, 3] });
    const overtime = await open();
    await guess(a, overtime, 3, "denied");
    expect((await second.read(postRestartOwner.cookie)).rules).toEqual(updated);
  } finally {
    for (const socket of sockets) socket.close();
    for (const worker of workers) {
      if (worker.exitCode === null) worker.kill("SIGKILL");
      await worker.exited;
    }
    for (const filename of readdirSync(directory)) unlinkSync(file(filename));
    rmdirSync(directory);
  }
}, 25_000);
