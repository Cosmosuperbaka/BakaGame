import { CEEPrivateMatchLiveBroadcast } from "../src/application/CEEPrivateMatchLiveBroadcast";
import { createCEEPrivateMatchTransport } from "../src/transport/routes/CEEPrivateMatchTransport";
import { CEEPrivateMatchRoom } from "../src/application/CEEPrivateMatchRoom";
import { createDefaultCEESettings } from "../src/shared/Index";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchRuntime } from "../src/application/CEEPrivateMatchRuntime";
import { character } from "./CEENativeFixtures";
import { expect, test } from "bun:test";
import { createAccountTestApp } from "./AccountFixtures";

async function accountFixture() {
  let now = Date.now();
  const { signIn, service } = createAccountTestApp({ now: () => now });
  return {
    service,
    advanceLoginClock: () => {
      now += 61_000;
    },
    async login(qq: string, name: string) {
      const { cookie, response } = await signIn(qq, name);
      expect(response.status).toBe(200);
      const id = await service.currentUserId(new Headers({ cookie }));
      if (!id) throw new Error("Fixture login did not authenticate");
      return { id, cookie };
    },
  };
}

function connect(url: string, cookie: string) {
  const socket = new WebSocket(url, { headers: { cookie } } as unknown as string[]);
  const inbox: unknown[] = [];
  socket.addEventListener("message", (event) => inbox.push(JSON.parse(String(event.data))));
  const opened = new Promise<boolean>((resolve) => {
    socket.addEventListener("open", () => resolve(true), { once: true });
    socket.addEventListener("error", () => resolve(false), { once: true });
    socket.addEventListener("close", () => resolve(false), { once: true });
  });
  const closed = new Promise<void>((resolve) => {
    socket.addEventListener("close", () => resolve(), { once: true });
  });
  const send = (payload: unknown) => socket.send(JSON.stringify(payload));
  const next = async () => {
    const deadline = Date.now() + 2_000;
    while (inbox.length === 0 && Date.now() < deadline) await Bun.sleep(5);
    if (inbox.length === 0) throw new Error("No frame from test socket");
    return inbox.shift();
  };
  return { opened, closed, send, next, socket, inbox };
}

test("actual qualifier sockets pause once for a missing active seat and preserve time, scores and BP", async () => {
  const fixture = await accountFixture();
  const owner = await fixture.login("100000711", "Organizer");
  const red = await fixture.login("100000712", "RedPlayer");
  const blue = await fixture.login("100000713", "BluePlayer");
  const green = await fixture.login("100000714", "GreenPlayer");
  const outsider = await fixture.login("100000715", "Outsider");
  const caster = await fixture.login("100000716", "CaptureActor");
  const matchId = "pause-league";
  const roomId = "fixed-pause-room";
  const seats = [red, blue, green].map((account, i) => ({
    userId: account.id,
    seatId: `private-seat-${i}`,
    name: ["Red", "Blue", "Green"][i]!,
  }));
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: owner.id,
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(fixture.service, (id) =>
    id === matchId ? roster : null
  );
  let time = Date.now();
  let lookups = 0;
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId,
    access,
    seats,
    now: () => time,
    settings: {
      ...createDefaultCEESettings(2026),
      maxAttempts: 1,
      nonstopMode: true,
      timeLimit: 30,
    },
    pickAnswer: async () => character(1),
    getCharacter: async (id) => {
      lookups++;
      return character(id);
    },
    catalog: {
      version: "fixture",
      seriesKeyFor: (id) => (id < 3 ? "answer-series" : `series-${id}`),
    },
    qualifier: { questions: 1, matchPoint: 3 },
    pauseOnDisconnect: true,
    pausePublicLabelsBySeat: new Map([["private-seat-1", "Blue"]]),
  });
  const entry = new CEEPrivateMatchRoom(access, (id) =>
    id === matchId ? { matchId, roomId, phase: "open" } : null
  );
  const broadcast = new CEEPrivateMatchLiveBroadcast({
    matchId,
    runtime,
    access,
    now: () => time,
    publishAcceptedGuesses: true,
    approvedLabelsByPlayerId: new Map(seats.map((seat) => [seat.seatId, seat.name])),
  });
  let reads = 0;
  const running = createCEEPrivateMatchTransport({
    access,
    entry,
    trustedOrigin: "http://127.0.0.1",
    presence: { disconnectGraceMs: 0, heartbeatMs: 250, leaseMs: 1000 },
    findRuntime: (id) => {
      reads++;
      return id === matchId ? runtime : undefined;
    },
    findBroadcast: (id) => (id === matchId ? broadcast : undefined),
  }).listen({ hostname: "127.0.0.1", port: 0 });
  const port = running.server?.port;
  if (!port) throw new Error("Loopback listener did not start");
  const url = `ws://127.0.0.1:${port}/api/cee/private-matches/${matchId}/socket`;
  const sockets: ReturnType<typeof connect>[] = [];
  const ws = (cookie: string, forCapture = false) => {
    const client = connect(forCapture ? url.replace(/\/socket$/, "/capture-socket") : url, cookie);
    sockets.push(client);
    return client;
  };
  type State = NonNullable<Awaited<ReturnType<typeof runtime.enter>>>;
  const command = async (
    socket: ReturnType<typeof connect>,
    payload: object,
    operation: string
  ) => {
    socket.send(payload);
    const frame = (await socket.next()) as { operation: string; state?: State };
    expect(frame.operation).toBe(operation);
    return frame.state;
  };
  const retry = async <T>(get: () => Promise<T>, ready: (value: T) => boolean) => {
    const deadline = Date.now() + 2_000;
    for (;;) {
      const value = await get();
      if (ready(value)) return value;
      if (Date.now() >= deadline) throw new Error("Expected native state not reached");
      await Bun.sleep(10);
    }
  };
  const closeSocket = async (socket: ReturnType<typeof connect>) => {
    socket.socket.close();
    await socket.closed;
  };
  try {
    const denied = ws(outsider.cookie);
    expect(await denied.opened).toBe(false);
    expect(denied.inbox).toEqual([]);
    expect(reads).toBe(0);
    let judge = ws(owner.cookie);
    let a = ws(red.cookie);
    let b = ws(blue.cookie);
    const c = ws(green.cookie);
    await judge.next();
    await a.next();
    await b.next();
    await c.next();
    const view = (socket = judge) => command(socket, { operation: "entry" }, "entry");
    const open = async () => {
      const result = await command(judge, { operation: "open" }, "open");
      if (!result?.roundId) throw new Error("Expected native round ID");
      return result.roundId;
    };
    const guess = (
      socket: ReturnType<typeof connect>,
      roundId: string,
      characterId: number,
      operation = "guess"
    ) => command(socket, { operation: "guess", roundId, characterId }, operation);
    const ownerHeaders = new Headers({ cookie: owner.cookie });
    expect(await runtime.configureCapture(ownerHeaders, caster.id, false)).not.toBeNull();
    const optionalSource = ws(caster.cookie, true);
    expect(await optionalSource.next()).toEqual({ operation: "capture-ready" });
    const before = await open();
    await closeSocket(optionalSource);
    await Bun.sleep(50);
    expect((await view())?.pause).toBeUndefined();
    await guess(a, before, 1);
    await guess(b, before, 2);
    await guess(c, before, 9);
    expect((await view(c))?.qualifier?.ownStatus).toBe("eliminated");
    time += 1_000;
    const final1 = await open();
    expect(await view(a)).toMatchObject({
      roundId: final1,
      serverNow: time,
      roundDeadlineAt: time + 30_000,
    });
    expect((await view(c))?.roundDeadlineAt).toBeUndefined();
    expect((await view())?.roundDeadlineAt).toBeUndefined();

    await closeSocket(c); // An eliminated seat is not a required contender.
    const twin = ws(red.cookie);
    await twin.next();
    await closeSocket(a);
    a = twin;
    await closeSocket(judge);
    judge = ws(owner.cookie);
    await judge.next(); // Neither an organizer nor loss of only one same-seat connection freezes play.
    expect((await view())?.pause).toBeUndefined();

    time += 7_000;
    await closeSocket(b);
    const paused = await retry(
      () => view(),
      (value) => value?.pause?.state === "paused"
    );
    expect(paused?.pause).toMatchObject({ state: "paused", missingCount: 1, remainingMs: 23_000 });
    expect((await view(a))?.roundDeadlineAt).toBeUndefined();
    expect(paused?.qualifier?.standings.map((row) => row.score)).toEqual([0, 0]);
    expect((await view(a))?.attempts).toBe(0);
    const prior = lookups;
    await guess(a, final1, 5, "denied");
    expect(lookups).toBe(prior);
    await command(judge, { operation: "resume" }, "denied");

    time += 50_000; // Longer than the original deadline; the same question is still active.
    expect((await view(a))?.roundId).toBe(final1);
    const obsResponse = await fetch(
      `http://127.0.0.1:${port}/api/cee/private-matches/${matchId}/broadcast-readout`,
      { headers: { cookie: owner.cookie } }
    );
    expect(obsResponse.status).toBe(200);
    const obs = await obsResponse.json();
    expect(obs.releasedQuestion).toBeUndefined();
    expect(obs.pause).toMatchObject({ state: "paused", remainingMs: 23_000, missingCount: 1 });
    expect(obs.scores.map((row: { score: number }) => row.score)).toEqual([0, 0]);
    expect(JSON.stringify(obs)).not.toContain("private-seat");

    fixture.advanceLoginClock();
    const loggedAgain = await fixture.login("100000713", "BluePlayer");
    b = ws(loggedAgain.cookie);
    expect(await b.next()).toMatchObject({
      operation: "entry",
      state: { roundId: final1, seatId: "private-seat-1", attempts: 0 },
    });
    const ready = await retry(
      () => view(),
      (value) => value?.pause?.missingCount === 0
    );
    expect(ready?.pause).toMatchObject({ state: "paused", remainingMs: 23_000 });
    await command(a, { operation: "resume" }, "denied");
    const restart = await command(judge, { operation: "resume" }, "resume");
    expect(restart?.pause).toMatchObject({
      state: "resuming",
      resumeAt: time + 3_000,
      remainingMs: 23_000,
    });
    expect((await view(a))?.roundDeadlineAt).toBeUndefined();
    time += 2_999;
    await guess(a, final1, 5, "denied");
    expect(lookups).toBe(prior);
    expect((await view(a))?.attempts).toBe(0);
    time += 1;
    expect((await view(a))?.pause).toBeUndefined();
    expect(await view(a)).toMatchObject({ serverNow: time, roundDeadlineAt: time + 23_000 });
    await guess(a, final1, 4);
    await guess(b, final1, 1);
    expect((await view(a))?.roundDeadlineAt).toBeUndefined();
    expect((await view())?.qualifier?.standings.map((row) => row.score)).toEqual([0, 3]);

    time += 1_000;
    const captureOutsider = ws(outsider.cookie, true);
    expect(await captureOutsider.opened).toBe(false);
    expect(captureOutsider.inbox).toEqual([]);
    await runtime.configureCapture(ownerHeaders, caster.id, true);
    const final2 = await open();
    expect((await view())?.pause).toBeUndefined();
    const notTheCapture = ws(owner.cookie, true);
    expect(await notTheCapture.opened).toBe(false);

    const capture = ws(caster.cookie, true);
    const captureTwin = ws(caster.cookie, true);
    expect(await capture.next()).toEqual({ operation: "capture-ready" });
    expect(await captureTwin.next()).toEqual({ operation: "capture-ready" });
    await closeSocket(capture);
    await Bun.sleep(280);
    expect((await view())?.pause).toBeUndefined();
    await closeSocket(captureTwin);
    const noCapture = await retry(
      () => view(),
      (value) => value?.pause?.state === "paused"
    );
    expect(noCapture?.pause).toMatchObject({ state: "paused", missingCount: 1 });
    expect(await runtime.configureCapture(ownerHeaders, null, false)).toBeNull();
    await command(judge, { operation: "resume" }, "denied");
    const captureReturned = ws(caster.cookie, true);
    expect(await captureReturned.next()).toEqual({ operation: "capture-ready" });
    await retry(
      () => view(),
      (value) => value?.pause?.missingCount === 0
    );
    await command(judge, { operation: "resume" }, "resume");
    time += 3_000;
    expect((await view(a))?.roundId).toBe(final2);
    expect((await view(a))?.pause).toBeUndefined();
    await guess(a, final2, 4, "denied"); // Only accepted prior guesses populate the BP ledger.
    await guess(a, final2, 5);
    await guess(b, final2, 1);
    expect((await view())?.qualifier?.phase).toBe("finished");
  } finally {
    for (const { socket } of sockets) socket.close();
    await running.stop(true);
  }
}, 12_000);

test("ordinary fixed match starts without a capture or presence tracking and its clock does not freeze", async () => {
  const fixture = await accountFixture();
  const owner = await fixture.login("100000721", "Organizer");
  const player = await fixture.login("100000722", "RedPlayer");
  const second = await fixture.login("100000723", "BluePlayer");
  const matchId = "ordinary-without-protection";
  const roomId = "ordinary-fixed-room";
  const seats = [
    { userId: player.id, seatId: "red", teamId: "red", name: "Red" },
    { userId: second.id, seatId: "blue", teamId: "blue", name: "Blue" },
  ];
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: owner.id,
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(fixture.service, (id) =>
    id === matchId ? roster : null
  );
  let now = Date.now();
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId,
    access,
    seats,
    now: () => now,
    settings: {
      ...createDefaultCEESettings(2026),
      nonstopMode: true,
      timeLimit: 10,
      maxAttempts: 1,
    },
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    catalog: { version: "fixture", seriesKeyFor: (id) => `series-${id}` },
    duel: { teams: ["red", "blue"] },
  });
  const app = createCEEPrivateMatchTransport({
    access,
    entry: new CEEPrivateMatchRoom(access, () => ({ matchId, roomId, phase: "open" })),
    trustedOrigin: "http://127.0.0.1",
    findRuntime: () => runtime,
    findBroadcast: () => undefined,
  }).listen({ hostname: "127.0.0.1", port: 0 });
  const url = `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/${matchId}/socket`;
  const judge = connect(url, owner.cookie);
  const red = connect(url, player.cookie);
  try {
    await judge.next();
    await red.next(); // Blue never connects; this match has no protection opt-in.
    judge.send({ operation: "open" });
    expect(await judge.next()).toMatchObject({ operation: "open", state: { phase: "guessing" } });
    red.socket.close();
    await red.closed;
    now += 11_000;
    judge.send({ operation: "entry" });
    const result = (await judge.next()) as {
      operation: string;
      state: { phase: string; pause?: unknown };
    };
    expect(result).toMatchObject({ operation: "entry", state: { phase: "settled" } });
    expect(result.state.pause).toBeUndefined();
  } finally {
    judge.socket.close();
    red.socket.close();
    await app.stop(true);
  }
});
