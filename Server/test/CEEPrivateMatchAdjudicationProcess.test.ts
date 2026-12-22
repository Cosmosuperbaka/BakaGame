import { character } from "./CEENativeFixtures";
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

test("durable BP reset and explicit publication survive isolated process loss before HTTP reply", async () => {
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
    const owner = await login("100000901", "Organizer");
    const red = await login("100000902", "RedPlayer");
    const blue = await login("100000903", "BluePlayer");
    const outsider = await login("100000904", "Outsider");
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
    const waitFile = async (
      path: string,
      child: ReturnType<typeof Bun.spawn>,
      earlyReply?: () => number | undefined
    ) => {
      const deadline = Date.now() + 5_000;
      while (!existsSync(path)) {
        const status = earlyReply?.();
        if (status !== undefined)
          throw new Error(`HTTP replied ${status} without the expected durable commit marker`);
        if (child.exitCode !== null) {
          const error = child.stderr
            ? await new Response(child.stderr as ReadableStream).text()
            : "";
          throw new Error(`Fixture exited before ${basename(path)}: ${error.slice(-2000)}`);
        }
        if (Date.now() >= deadline) throw new Error(`Fixture did not create ${basename(path)}`);
        await Bun.sleep(10);
      }
    };
    type Action = { operationId: string; roundId: string; expectedRevision: number };
    type Authority = {
      roundId: string;
      revision: number;
      bpResetEpoch: number;
      canReset: boolean;
      canReveal: boolean;
    };
    type Receipt = {
      kind: "bp-reset" | "answer-publish";
      operationId: string;
      roundId: string;
      revision: number;
      bpResetEpoch: number;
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
        },
        stdout: "ignore",
        stderr: "pipe",
      });
      workers.add(child);
      await waitFile(ready, child);
      const port = Number(readFileSync(ready, "utf8"));
      if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("Invalid isolate port");
      const origin = `http://127.0.0.1:${port}`;
      const url = `${origin}/api/cee/private-matches/process-match`;
      const connect = (cookie: string) => {
        const session = socketFor(port, cookie);
        socketList.push(session);
        return session;
      };
      const control = connect(owner.cookie);
      const a = connect(red.cookie);
      const b = connect(blue.cookie);
      const [ownerEntry, redEntry, blueEntry] = await Promise.all([
        control.next(),
        a.next(),
        b.next(),
      ]);
      const read = (pathname: string, cookie = owner.cookie) =>
        fetch(`${url}/${pathname}`, { headers: { cookie } });
      const submit = (pathname: string, body: Action, cookie = owner.cookie) =>
        fetch(`${url}/${pathname}`, {
          method: "POST",
          headers: { cookie, origin: "http://127.0.0.1", "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const authority = async () => {
        const response = await read("adjudication");
        expect(response.status).toBe(200);
        return response.json() as Promise<Authority>;
      };
      const preview = async () => {
        const response = await read("broadcast-readout");
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        return response.json();
      };
      return {
        child,
        control,
        a,
        b,
        ownerEntry,
        redEntry,
        blueEntry,
        read,
        submit,
        authority,
        preview,
      };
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
    const guess = (
      client: ReturnType<typeof socketFor>,
      roundId: string,
      characterId: number,
      operation = "guess"
    ) => command(client, { operation: "guess", roundId, characterId }, operation);
    const pinned = ({ roundId, revision }: Authority): Action => ({
      roundId,
      expectedRevision: revision,
      operationId: crypto.randomUUID(),
    });
    const crashAfterSave = async (
      generation: Awaited<ReturnType<typeof launch>>,
      path: string,
      body: Action
    ) => {
      writeFileSync(arm, "hold after SQLite save", { flag: "wx", mode: 0o600 });
      let responseStatus: number | undefined;
      const pending = generation.submit(path, body).then(
        (response) => {
          responseStatus = response.status;
          return response;
        },
        () => null
      );
      await waitFile(marker, generation.child, () => responseStatus);
      expect(responseStatus).toBeUndefined();
      // Kill only this test's own spawned process handle.
      generation.child.kill("SIGKILL");
      expect(await generation.child.exited).not.toBe(0);
      workers.delete(generation.child);
      expect(await pending).toBeNull();
      unlinkSync(marker);
    };
    const readReceipt = async (response: Response) => {
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const receipt = (await response.json()) as Receipt;
      expect(Object.keys(receipt).sort()).toEqual([
        "bpResetEpoch",
        "kind",
        "operationId",
        "revision",
        "roundId",
      ]);
      return receipt;
    };
    const first = await launch("create");
    expect((await first.read("adjudication", outsider.cookie)).status).toBe(404);
    const open = await command(first.control, { operation: "open" }, "open");
    const roundId = open.roundId;
    if (!roundId) throw new Error("Fixture did not open the first question");
    const live = await first.authority();
    expect(live).toMatchObject({ canReset: false, canReveal: false });
    const invalidDuringPlay = { ...pinned(live), roundId };
    expect((await first.submit("bp-reset", invalidDuringPlay)).status).toBe(404);
    expect((await first.submit("broadcast-release", invalidDuringPlay)).status).toBe(404);
    await guess(first.a, roundId, 2);
    await guess(first.b, roundId, 1);
    const sealed = await first.authority();
    expect(sealed).toMatchObject({ roundId, bpResetEpoch: 0, canReset: true, canReveal: true });
    expect((await first.preview()).releasedQuestion).toBeUndefined();
    const reset = pinned(sealed);
    expect((await first.submit("bp-reset", reset, red.cookie)).status).toBe(404);
    expect(
      (await first.submit("bp-reset", { ...reset, expectedRevision: reset.expectedRevision + 100 }))
        .status
    ).toBe(404);
    await crashAfterSave(first, "bp-reset", reset);

    const second = await launch("restore");
    const resetState = await second.authority();
    expect(resetState).toMatchObject({ roundId, bpResetEpoch: 1 });
    expect(second.ownerEntry).toMatchObject({
      operation: "entry",
      state: { roomId: "process-room", roundId, duel: { scores: [0, 3] } },
    });
    expect(second.redEntry).toMatchObject({
      operation: "entry",
      state: { seatId: "red-seat", teamId: "red", attempts: 1 },
    });
    const resetReceipt = await readReceipt(await second.submit("bp-reset", reset));
    expect(resetReceipt).toMatchObject({
      kind: "bp-reset",
      operationId: reset.operationId,
      roundId,
      bpResetEpoch: 1,
    });
    expect(await readReceipt(await second.submit("bp-reset", reset))).toEqual(resetReceipt);
    expect((await second.submit("bp-reset", { ...reset, roundId: "other-question" })).status).toBe(
      404
    );
    expect((await second.submit("bp-reset", reset, outsider.cookie)).status).toBe(404);
    expect((await second.submit("broadcast-release", reset)).status).toBe(404);
    expect(await second.authority()).toEqual(resetState);
    const release = pinned(resetState);
    expect((await second.submit("broadcast-release", release, blue.cookie)).status).toBe(404);
    expect(
      (
        await second.submit("broadcast-release", {
          ...release,
          expectedRevision: release.expectedRevision + 1,
        })
      ).status
    ).toBe(404);
    await crashAfterSave(second, "broadcast-release", release);

    const third = await launch("restore");
    const published = await third.authority();
    expect(third.ownerEntry).toMatchObject({
      operation: "entry",
      state: { roomId: "process-room", roundId, duel: { scores: [0, 3] } },
    });
    expect(published).toMatchObject({ roundId, bpResetEpoch: 1, canReveal: false });
    const view = await third.preview();
    expect(view.scores.map(({ score }: { score: number }) => score)).toEqual([0, 3]);
    expect(view.releasedQuestion).toEqual({
      number: 1,
      answerLabel: character(1).nameCn || character(1).name,
    });
    expect(JSON.stringify(view)).not.toContain("red-seat");
    expect(JSON.stringify(view)).not.toContain(roundId);
    expect((await third.read("broadcast-readout", outsider.cookie)).status).toBe(404);
    expect((await third.read("broadcast-readout", red.cookie)).status).toBe(404);
    const releaseReceipt = await readReceipt(await third.submit("broadcast-release", release));
    expect(releaseReceipt).toMatchObject({
      kind: "answer-publish",
      operationId: release.operationId,
      roundId,
      bpResetEpoch: 1,
    });
    expect(await readReceipt(await third.submit("broadcast-release", release))).toEqual(
      releaseReceipt
    );
    expect(await third.authority()).toEqual(published);
    expect(await third.preview()).toEqual(view);
    const next = await command(third.control, { operation: "open" }, "open");
    if (!next.roundId) throw new Error("Fixture did not open the next question");
    expect(next.roundId).not.toBe(roundId);
    expect((await third.preview()).releasedQuestion).toBeUndefined();
    const nextAuthority = await third.authority();
    expect(await readReceipt(await third.submit("broadcast-release", release))).toEqual(
      releaseReceipt
    );
    expect(await third.authority()).toEqual(nextAuthority);
    expect((await third.preview()).releasedQuestion).toBeUndefined();
    expect(
      (await third.submit("broadcast-release", { ...release, operationId: crypto.randomUUID() }))
        .status
    ).toBe(404);
    await guess(third.a, next.roundId, 3); // Same family as 2 is now permitted after the one durable reset.
    await guess(third.b, next.roundId, 1);
  } finally {
    for (const { socket } of socketList) socket.close();
    for (const worker of workers) {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGKILL");
      await worker.exited;
    }
    const resolved = realpathSync(dir);
    if (dirname(resolved) !== root || !basename(resolved).startsWith("BakaGame-process-recovery-"))
      throw new Error("Unexpected adjudication fixture path");
    for (const file of readdirSync(resolved)) unlinkSync(join(resolved, file));
    rmdirSync(resolved);
  }
}, 25_000);
