import { createCEEPublicGuessNameIndex } from "../src/application/CEEPrivateMatchBroadcastNames";
import { createCEEPrivateMatchTransport } from "../src/transport/routes/CEEPrivateMatchTransport";
import { CEEPrivateMatchLiveBroadcast } from "../src/application/CEEPrivateMatchLiveBroadcast";
import type { CEEMatchBroadcastSnapshot } from "../src/shared/CEEMatchBroadcast";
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

test("loopback private match authenticates each socket and retains team BP after reconnect", async () => {
  const fixture = await accountFixture();
  const owner = await fixture.login("100000301", "Organizer");
  const red = await fixture.login("100000302", "RedPlayer");
  const blue = await fixture.login("100000303", "BluePlayer");
  const outsider = await fixture.login("100000304", "NotOnRoster");
  const matchId = "loopback-match";
  const roomId = "fixed-loopback-room";
  const seats = [
    { userId: red.id, seatId: "red-seat", name: "Red", teamId: "red" },
    { userId: blue.id, seatId: "blue-seat", name: "Blue", teamId: "blue" },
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
  const runtime = new CEEPrivateMatchRuntime({
    matchId,
    roomId,
    access,
    seats,
    settings: { ...createDefaultCEESettings(2026), nonstopMode: true, timeLimit: 0 },
    duel: { teams: ["red", "blue"] },
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    catalog: {
      version: "fixture",
      seriesKeyFor: (id) => (id === 2 || id === 3 ? "shared-series" : `series-${id}`),
    },
  });
  const broadcast = new CEEPrivateMatchLiveBroadcast({
    matchId,
    runtime,
    access,
    approvedLabelsByPlayerId: new Map(seats.map((seat) => [seat.seatId, seat.name])),
    publicFeedback: ["gender"],
    publishAcceptedGuesses: true,
    publicGuessNames: createCEEPublicGuessNameIndex([1, 2, 3, 4].map((id) => character(id))),
  });
  let broadcastReads = 0;
  let runtimeReads = 0;
  let scheduleReads = 0;
  const http = new CEEPrivateMatchRoom(access, (id) => {
    scheduleReads++;
    return id === matchId ? { matchId, roomId, phase: "open" } : null;
  });
  const running = createCEEPrivateMatchTransport({
    access,
    entry: http,
    trustedOrigin: "http://127.0.0.1",
    findRuntime: (id) => {
      runtimeReads++;
      return id === matchId ? runtime : undefined;
    },
    findBroadcast: (id) => {
      broadcastReads++;
      return id === matchId ? broadcast : undefined;
    },
  }).listen({ hostname: "127.0.0.1", port: 0 });
  const port = running.server?.port;
  if (!port) throw new Error("Loopback server not available");
  const url = `ws://127.0.0.1:${port}/api/cee/private-matches/${matchId}/socket`;
  const sockets: ReturnType<typeof connect>[] = [];
  const ws = (cookie: string) => {
    const client = connect(url, cookie);
    sockets.push(client);
    return client;
  };
  try {
    const request = (cookie: string) =>
      fetch(`http://127.0.0.1:${port}/api/cee/private-matches/${matchId}`, {
        headers: { cookie },
      });
    expect((await request(outsider.cookie)).status).toBe(404);
    expect(scheduleReads).toBe(0);
    expect(await (await request(red.cookie)).json()).toMatchObject({
      matchId,
      roomId,
      seatId: "red-seat",
      teamId: "red",
    });
    const readout = (cookie: string) =>
      fetch(`http://127.0.0.1:${port}/api/cee/private-matches/${matchId}/broadcast-readout`, {
        headers: { cookie },
      });
    expect((await readout(red.cookie)).status).toBe(404);
    expect((await readout(outsider.cookie)).status).toBe(404);
    expect(broadcastReads).toBe(0);
    const readHost = async (): Promise<CEEMatchBroadcastSnapshot> => {
      const response = await readout(owner.cookie);
      expect(response.status).toBe(200);
      return response.json();
    };
    const denied = ws(outsider.cookie);
    expect(await denied.opened).toBe(false);
    expect(denied.inbox).toEqual([]);
    expect(runtimeReads).toBe(0);
    const organizer = ws(owner.cookie);
    const a = ws(red.cookie);
    const b = ws(blue.cookie);
    const entry = await a.next();
    expect(entry).toMatchObject({
      operation: "entry",
      state: { matchId, roomId, seatId: "red-seat", teamId: "red" },
    });
    expect(await b.next()).toMatchObject({
      operation: "entry",
      state: { matchId, roomId, seatId: "blue-seat", teamId: "blue" },
    });
    expect(await organizer.next()).toMatchObject({ operation: "entry" });
    const open = async () => {
      organizer.send({ operation: "open" });
      const packet = (await organizer.next()) as {
        operation: string;
        state?: { roundId?: string };
      };
      expect(packet.operation).toBe("open");
      if (!packet.state?.roundId) throw new Error("Expected live round");
      return packet.state.roundId;
    };
    const guess = async (
      client: ReturnType<typeof connect>,
      roundId: string,
      characterId: number,
      operation = "guess"
    ) => {
      client.send({ operation: "guess", roundId, characterId });
      expect(await client.next()).toMatchObject({ operation });
    };
    const round1 = await open();
    await guess(a, round1, 2);
    expect((await readHost()).liveGuesses).toEqual([
      {
        entrantLabel: "Red",
        kind: "wrong",
        side: 0,
        characterLabel: character(2).nameCn,
        feedback: { gender: "yes" },
      },
    ]);
    a.socket.close();
    await a.closed;
    fixture.advanceLoginClock();
    const rejoined = await fixture.login("100000302", "RedPlayer");
    const reconnect = ws(rejoined.cookie);
    expect(await reconnect.next()).toMatchObject({
      operation: "entry",
      state: { matchId, roomId, seatId: "red-seat", teamId: "red" },
    });
    reconnect.send({ operation: "entry" });
    expect(await reconnect.next()).toMatchObject({
      operation: "entry",
      state: { roundId: round1, attempts: 1 },
    });
    await guess(reconnect, round1, 1);
    const partial = await readHost();
    expect(partial.liveGuesses?.at(-1)).toEqual({ side: 0, entrantLabel: "Red", kind: "complete" });
    expect(partial.releasedQuestion).toBeUndefined();
    const hostHeaders = new Headers({ cookie: owner.cookie });
    expect(await broadcast.release(hostHeaders, matchId, partial.revision)).toBe(false);
    await guess(b, round1, 1);
    const settled = await readHost();
    expect(settled.releasedQuestion).toBeUndefined();
    expect(
      await broadcast.release(new Headers({ cookie: red.cookie }), matchId, settled.revision)
    ).toBe(false);
    expect(await broadcast.release(hostHeaders, matchId, settled.revision)).toBe(true);
    expect((await readHost()).releasedQuestion).toEqual({
      number: 1,
      answerLabel: character(1).nameCn,
    });
    const round2 = await open();
    expect((await readHost()).releasedQuestion).toBeUndefined();
    expect(round2).not.toBe(round1);
    await guess(reconnect, round1, 3, "denied");
    await guess(reconnect, round2, 3, "denied");
    await guess(b, round2, 3);
    await guess(reconnect, round2, 1);
    await guess(b, round2, 1);
  } finally {
    for (const { socket } of sockets) socket.close();
    await running.stop(true);
  }
}, 12_000);
