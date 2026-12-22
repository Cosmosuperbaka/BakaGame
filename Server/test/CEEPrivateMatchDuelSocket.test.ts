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

for (const mode of ["race", "cs"] as const) {
  for (const reset of ["default", "preserve"] as const) {
    test(`native duel over actual private sockets: ${mode} overtime, ${reset} BP and resume`, async () => {
      const fixture = await accountFixture();
      const owner = await fixture.login("100000501", "Organizer");
      const red = await fixture.login("100000502", "RedPlayer");
      const blue = await fixture.login("100000503", "BluePlayer");
      const matchId = `native-duel-${mode}`;
      const roomId = "duel-fixed-room";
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
      let clock = Date.now();
      const runtime = new CEEPrivateMatchRuntime({
        matchId,
        roomId,
        access,
        seats,
        now: () => ++clock,
        settings: {
          ...createDefaultCEESettings(2026),
          maxAttempts: 1,
          nonstopMode: true,
          timeLimit: 0,
        },
        pickAnswer: async () => character(1),
        getCharacter: async (id) => character(id),
        catalog: {
          version: "fixture",
          seriesKeyFor: (id) => (id <= 3 ? "answer-series" : `unique-${id}`),
        },
        duel: {
          teams: ["red", "blue"],
          rules: {
            matchPoint: 4,
            overtime: mode === "race" ? { mode, target: 2 } : { mode },
            ...(reset === "preserve" ? { resetBPOnOvertime: false } : {}),
          },
        },
      });
      const entry = new CEEPrivateMatchRoom(access, (id) =>
        id === matchId ? { matchId, roomId, phase: "open" } : null
      );
      const broadcast = new CEEPrivateMatchLiveBroadcast({
        matchId,
        runtime,
        access,
        now: () => clock,
        approvedLabelsByPlayerId: new Map(seats.map((seat) => [seat.seatId, seat.name])),
        approvedDuelTeamLabels: new Map([
          ["red", "Red"],
          ["blue", "Blue"],
        ]),
      });
      const running = createCEEPrivateMatchTransport({
        access,
        entry,
        trustedOrigin: "http://127.0.0.1",
        findRuntime: (id) => (id === matchId ? runtime : undefined),
        findBroadcast: (id) => (id === matchId ? broadcast : undefined),
      }).listen({ hostname: "127.0.0.1", port: 0 });
      const port = running.server?.port;
      if (!port) throw new Error("Loopback server did not start");
      const scores = async () => {
        const response = await fetch(
          `http://127.0.0.1:${port}/api/cee/private-matches/${matchId}/broadcast-readout`,
          { headers: { cookie: owner.cookie } }
        );
        expect(response.status).toBe(200);
        return (await response.json()).scores.map(({ score }: { score: number }) => score);
      };
      const url = `ws://127.0.0.1:${port}/api/cee/private-matches/${matchId}/socket`;
      const sockets: ReturnType<typeof connect>[] = [];
      const ws = (cookie: string) => {
        const client = connect(url, cookie);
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
      try {
        const judge = ws(owner.cookie);
        let a = ws(red.cookie);
        const b = ws(blue.cookie);
        await judge.next();
        await a.next();
        await b.next();
        const enter = () => command(judge, { operation: "entry" }, "entry");
        const open = async () => {
          const state = await command(judge, { operation: "open" }, "open");
          if (!state?.roundId) throw new Error("Missing question");
          return state.roundId;
        };
        const guess = (
          socket: ReturnType<typeof connect>,
          roundId: string,
          characterId: number,
          operation = "guess"
        ) => command(socket, { operation: "guess", roundId, characterId }, operation);
        const play = async (left: number, right: number) => {
          const id = await open();
          await guess(a, id, left);
          await guess(b, id, right);
          return id;
        };
        const scoring = (state: State | undefined) => state?.duel;
        const qualifier = await open();
        await guess(a, qualifier, 2);
        expect(scoring(await enter())).toMatchObject({ phase: "regulation", scores: [0, 0] });
        a.socket.close();
        await a.closed;
        fixture.advanceLoginClock();
        const relogin = await fixture.login("100000502", "RedPlayer");
        a = ws(relogin.cookie);
        expect(await a.next()).toMatchObject({
          operation: "entry",
          state: { seatId: "red-seat", teamId: "red", roundId: qualifier, attempts: 1 },
        });
        await guess(a, qualifier, 2, "denied");
        expect(await scores()).toEqual([0, 0]);
        await guess(b, qualifier, 2);
        expect(scoring(await enter())).toMatchObject({ phase: "regulation", scores: [1, 1] });
        expect(await scores()).toEqual([1, 1]);
        const lastRegulation = await play(1, 1);
        expect(scoring(await enter())).toMatchObject({
          phase: "overtime",
          scores: [4, 4],
          overtimeMode: mode,
          overtimeBlock: 1,
          winner: null,
        });
        expect(runtime.broadcastSource().lifecycle.bpResetEpoch).toBe(reset === "default" ? 1 : 0);

        await guess(a, lastRegulation, 1, "denied");
        expect(runtime.broadcastSource().lifecycle.bpResetEpoch).toBe(reset === "default" ? 1 : 0);
        const openingOT = await open();
        if (reset === "preserve") {
          await guess(a, openingOT, 2, "denied");
          await guess(a, openingOT, 4);
        } else {
          await guess(a, openingOT, 2);
        }
        await guess(b, openingOT, 1);
        expect(scoring(await enter())).toMatchObject({ overtimeTotal: [0, 1] });
        await guess(a, openingOT, 1, "denied");
        if (mode === "race") {
          expect(await scores()).toEqual([4, 4]);
          await play(1, 1);
          expect(scoring(await enter())).toMatchObject({
            phase: "finished",
            scores: [4, 4],
            overtimeTotal: [1, 2],
            winner: 1,
          });
        } else {
          for (const [left, right] of [
            [1, 10],
            [1, 11],
            [12, 1],
            [13, 1],
            [1, 14],
          ] as const)
            await play(left, right);
          expect(scoring(await enter())).toMatchObject({
            phase: "overtime",
            scores: [7, 7],
            overtimeTotal: [3, 3],
            overtimeBlock: 2,
            winner: null,
          });
          expect(runtime.broadcastSource().lifecycle.bpResetEpoch).toBe(
            reset === "default" ? 1 : 0
          );
          const block2 = await open();
          await guess(a, block2, 3, "denied");
          await guess(a, block2, 1);
          await guess(b, block2, 15);
          for (const miss of [16, 17, 18]) await play(1, miss);
          expect(scoring(await enter())).toMatchObject({
            phase: "finished",
            scores: [11, 7],
            overtimeTotal: [7, 3],
            overtimeBlock: 2,
            winner: 0,
          });
        }
        const final = scoring(await enter());
        expect(await scores()).toEqual(mode === "race" ? [4, 4] : [11, 7]);
        expect(scoring(await enter())).toEqual(final);
        await command(judge, { operation: "open" }, "denied");
      } finally {
        for (const { socket } of sockets) socket.close();
        await running.stop(true);
      }
    }, 12_000);
  }
}
