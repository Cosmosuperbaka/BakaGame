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
import type { CEEPrivateMatchRuntimeView } from "../src/application/CEEPrivateMatchRuntime";
import { createAccountTestApp } from "./AccountFixtures";

type Reply = { operation: string; state?: CEEPrivateMatchRuntimeView };
function connect(port: number, cookie: string) {
  const socket = new WebSocket(
    `ws://127.0.0.1:${port}/api/cee/private-matches/process-match/socket`,
    { headers: { cookie } } as unknown as string[]
  );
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
    const deadline = Date.now() + 3_000;
    while (!inbox.length && Date.now() < deadline) await Bun.sleep(5);
    if (!inbox.length) throw new Error("No frame from isolated child room");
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

for (const mode of ["solo", "teams"] as const) {
  test(`durable ${mode} qualifier loses ACKs at cutoff and tiebreak but still reaches a fair native final`, async () => {
    const root = realpathSync(tmpdir());
    const dir = mkdtempSync(join(root, "BakaGame-process-recovery-"));
    const workers = new Set<ReturnType<typeof Bun.spawn>>();
    const clients: ReturnType<typeof connect>[] = [];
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
      const organizer = await login("100000961", "Organizer");
      const red = await login("100000962", "Red");
      const blue = await login("100000963", "Blue");
      const green = await login("100000964", "Green");
      const outsider = await login("100000965", "Outsider");
      const partner = mode === "teams" ? await login("100000966", "RedPartner") : null;
      loginClock += 61_000;
      const returningBlue = await login("100000963", "Blue");
      expect(returningBlue.userId).toBe(blue.userId);
      expect(returningBlue.cookie).not.toBe(blue.cookie);
      const makeSeat = (id: string, userId: string) => ({
        userId,
        seatId: `${id}-seat`,
        ...(mode === "teams" ? { teamId: id } : {}),
      });
      const manifest = {
        matchId: "process-match",
        ownerUserId: organizer.userId,
        refereeUserIds: [],
        entrants: [
          makeSeat("red", red.userId),
          makeSeat("blue", blue.userId),
          makeSeat("green", green.userId),
          ...(partner ? [{ ...makeSeat("red", partner.userId), seatId: "red-partner-seat" }] : []),
        ],
      };
      writeFileSync(join(dir, "auth-fixture.bin"), serialize({ db: fixture.db, manifest }), {
        flag: "wx",
        mode: 0o600,
      });
      const ready = join(dir, "ready");
      const marker = join(dir, "committed-unacked");
      const arm = join(dir, "hold-next-save");
      const storageFailure = join(dir, "fail-next-save");
      const workerPath = join(
        import.meta.dir,
        "support",
        "CEEPrivateMatchProcessWorker.child.test.ts"
      );
      const untilFile = async (file: string, child: ReturnType<typeof Bun.spawn>) => {
        const deadline = Date.now() + 5_000;
        while (!existsSync(file)) {
          if (child.exitCode !== null) {
            const error = child.stderr
              ? await new Response(child.stderr as ReadableStream).text()
              : "";
            throw new Error(`Fixture exited before ${basename(file)}: ${error.slice(-1700)}`);
          }
          if (Date.now() >= deadline) throw new Error(`No ${basename(file)} from fixture`);
          await Bun.sleep(10);
        }
      };
      const launch = async (runtimeMode: "create" | "restore") => {
        if (existsSync(ready)) unlinkSync(ready);
        const child = Bun.spawn([process.execPath, "--no-env-file", "test", workerPath], {
          env: {
            SystemRoot: process.env.SystemRoot,
            TEMP: process.env.TEMP,
            TMP: process.env.TMP,
            BKG_E2E_PROCESS_ROOT: dir,
            BKG_E2E_PROCESS_MODE: runtimeMode,
            BKG_E2E_PROCESS_PROFILE: `qualifier-${mode}`,
          },
          stdout: "ignore",
          stderr: "pipe",
        });
        workers.add(child);
        await untilFile(ready, child);
        const port = Number(readFileSync(ready, "utf8"));
        if (!Number.isInteger(port) || port < 1 || port > 65535)
          throw new Error("Invalid loopback listener");
        const joinSeat = (cookie: string) => {
          const client = connect(port, cookie);
          clients.push(client);
          return client;
        };
        const judge = joinSeat(organizer.cookie);
        const a = joinSeat(red.cookie);
        const b = joinSeat(runtimeMode === "create" ? blue.cookie : returningBlue.cookie);
        const c = joinSeat(green.cookie);
        const mate = partner ? joinSeat(partner.cookie) : null;
        const [hostEntry, redEntry, blueEntry, greenEntry] = await Promise.all([
          judge.next(),
          a.next(),
          b.next(),
          c.next(),
        ]);
        await mate?.next();
        expect(redEntry).toMatchObject({ operation: "entry", state: { seatId: "red-seat" } });
        expect(blueEntry).toMatchObject({ operation: "entry", state: { seatId: "blue-seat" } });
        expect(greenEntry).toMatchObject({ operation: "entry", state: { seatId: "green-seat" } });
        return { child, judge, a, b, c, mate, hostEntry, blueEntry, joinSeat };
      };
      const terminate = async (child: ReturnType<typeof Bun.spawn>) => {
        // Scope is the handle actually returned by this test's own Bun.spawn.
        child.kill("SIGKILL");
        expect(await child.exited).not.toBe(0);
        workers.delete(child);
      };
      const cmd = async (actor: ReturnType<typeof connect>, message: object, expected: string) => {
        actor.send(message);
        const reply = await actor.next();
        expect(reply.operation).toBe(expected);
        return reply.state;
      };
      const view = (actor: ReturnType<typeof connect>) =>
        cmd(actor, { operation: "entry" }, "entry");
      const open = async (judge: ReturnType<typeof connect>) => {
        const state = await cmd(judge, { operation: "open" }, "open");
        if (!state?.roundId) throw new Error("Native question did not open");
        return state.roundId;
      };
      const guess = (
        actor: ReturnType<typeof connect>,
        roundId: string,
        characterId: number,
        expected = "guess"
      ) => cmd(actor, { operation: "guess", roundId, characterId }, expected);
      const commitWithoutReply = async (
        instance: Awaited<ReturnType<typeof launch>>,
        actor: ReturnType<typeof connect>,
        roundId: string,
        characterId: number
      ) => {
        writeFileSync(arm, "hold after SQLite save", { flag: "wx", mode: 0o600 });
        actor.send({ operation: "guess", roundId, characterId });
        await untilFile(marker, instance.child);
        expect(actor.inbox).toEqual([]);
        await terminate(instance.child);
        expect(actor.inbox).toEqual([]);
        unlinkSync(marker);
      };

      const first = await launch("create");
      const denied = first.joinSeat(outsider.cookie);
      expect(await denied.opened).toBe(false);
      expect(denied.inbox).toEqual([]);
      expect(first.hostEntry.state?.qualifier?.standings).toHaveLength(3);
      const qualifier = await open(first.judge);
      await guess(first.a, qualifier, 1);
      await guess(first.b, qualifier, 2);
      await commitWithoutReply(first, first.c, qualifier, 3);

      const tied = await launch("restore");
      expect(tied.child.pid).not.toBe(first.child.pid);
      expect(tied.hostEntry.state).toMatchObject({
        roomId: "process-room",
        roundId: qualifier,
        qualifier: { phase: "tiebreak" },
      });
      expect(tied.blueEntry.state?.attempts).toBe(1);
      await guess(tied.c, qualifier, 3, "denied");
      const tie = await open(tied.judge);
      expect(await view(tied.a)).toMatchObject({
        canGuess: false,
        qualifier: { ownStatus: "waiting" },
      });
      await guess(tied.a, tie, 1, "denied");
      await cmd(tied.b, { operation: "search", keyword: "Character" }, "search");
      await guess(tied.b, tie, 3, "denied"); // The original qualifier's BP persisted across the cutoff tie.
      await guess(tied.b, tie, 1);
      await commitWithoutReply(tied, tied.c, tie, 4);

      const confirmed = await launch("restore");
      const reset = confirmed.hostEntry.state?.qualifier;
      expect(reset?.phase).toBe("finals");
      expect(reset?.standings.map((row) => row.score)).toEqual([0, 0]);
      expect(await view(confirmed.c)).toMatchObject({
        canGuess: false,
        qualifier: { ownStatus: "eliminated" },
      });
      const final1 = await open(confirmed.judge);
      await guess(confirmed.c, final1, 1, "denied");
      await cmd(confirmed.c, { operation: "search", keyword: "Character" }, "denied");
      await guess(confirmed.a, final1, 1);
      await guess(confirmed.b, final1, 3); // Previously blocked, now allowed after the durable finals transition.
      const final2 = await open(confirmed.judge);
      await guess(confirmed.a, final2, 5);
      await guess(confirmed.b, final2, 1);
      const eligible = (await view(confirmed.judge))?.qualifier;
      expect(eligible?.phase).toBe("finals");
      expect(eligible?.winner).toBeUndefined();
      expect(eligible?.standings.map((row) => [row.score, row.eligible])).toEqual([
        [3, true],
        [3, true],
      ]);

      // Inject a single local precommit failure. The tentative next round must not be acknowledged.
      writeFileSync(storageFailure, "fail before save", { flag: "wx", mode: 0o600 });
      confirmed.judge.send({ operation: "open" });
      await Promise.race([
        confirmed.judge.closed,
        Bun.sleep(2_000).then(() => {
          throw new Error("Failed storage did not close the authoritative command socket");
        }),
      ]);
      expect(existsSync(storageFailure)).toBe(false);
      expect(confirmed.judge.inbox).toEqual([]);
      await terminate(confirmed.child);

      const final = await launch("restore");
      expect(final.hostEntry.state).toMatchObject({
        phase: "settled",
        roundId: final2,
        qualifier: eligible,
      });
      const final3 = await open(final.judge);
      await guess(final.b, final3, 1);
      await guess(final.a, final3, 1);
      expect((await view(final.judge))?.qualifier?.winner).toBeUndefined(); // simultaneous eligible exacts do not award.
      const final4 = await open(final.judge);
      await guess(final.b, final4, 1);
      await guess(final.a, final4, 6);
      const won = (await view(final.judge))?.qualifier;
      expect(won).toMatchObject({ phase: "finished", winner: reset?.standings[1]?.label });
      expect((await view(final.judge))?.qualifier).toEqual(won);
      await cmd(final.judge, { operation: "open" }, "denied");
    } finally {
      for (const actor of clients) actor.socket.close();
      for (const child of workers) {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await child.exited;
      }
      const resolved = realpathSync(dir);
      if (
        dirname(resolved) !== root ||
        !basename(resolved).startsWith("BakaGame-process-recovery-")
      )
        throw new Error("Unexpected recovery fixture directory");
      for (const file of readdirSync(resolved)) unlinkSync(join(resolved, file));
      rmdirSync(resolved);
    }
  }, 28_000);
}
