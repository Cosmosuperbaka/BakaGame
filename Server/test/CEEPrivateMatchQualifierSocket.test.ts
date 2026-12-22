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

for (const mode of ["solo", "teams"] as const) {
  test(`native qualifiers and finals over actual sockets: ${mode}`, async () => {
    const fixture = await accountFixture();
    const owner = await fixture.login("100000611", "Organizer");
    const red = await fixture.login("100000612", "RedPlayer");
    const blue = await fixture.login("100000613", "BluePlayer");
    const green = await fixture.login("100000614", "GreenPlayer");
    const outsider = await fixture.login("100000615", "Outsider");
    const partner = mode === "teams" ? await fixture.login("100000616", "RedPartner") : null;
    const matchId = `league-${mode}`;
    const roomId = "fixed-league-room";
    const side = (id: string, label: string, userId: string) => ({
      userId,
      seatId: `private-seat-${id}`,
      name: label,
      ...(mode === "teams" ? { teamId: `private-team-${id}` } : {}),
    });
    const seats = [
      side("red", "Red", red.id),
      side("blue", "Blue", blue.id),
      side("green", "Green", green.id),
      ...(partner
        ? [{ ...side("red", "RedPartner", partner.id), seatId: "private-seat-red-partner" }]
        : []),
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
    let time = Date.now();
    const lookups = { guesses: 0, searches: 0 };
    const runtime = new CEEPrivateMatchRuntime({
      matchId,
      roomId,
      access,
      seats,
      now: () => ++time,
      settings: {
        ...createDefaultCEESettings(2026),
        maxAttempts: 1,
        nonstopMode: true,
        timeLimit: 0,
      },
      pickAnswer: async () => character(1),
      getCharacter: async (id) => {
        lookups.guesses++;
        return character(id);
      },
      searchCharacters: async () => {
        lookups.searches++;
        return [{ id: 1, label: "Character 1" }];
      },
      catalog: { version: "fixture", seriesKeyFor: (id) => `synthetic-series-${id}` },
      qualifier: { questions: 1, matchPoint: 3 },
    });
    const entry = new CEEPrivateMatchRoom(access, (id) =>
      id === matchId ? { matchId, roomId, phase: "open" } : null
    );
    let reads = 0;
    const running = createCEEPrivateMatchTransport({
      access,
      entry,
      trustedOrigin: "http://127.0.0.1",
      findRuntime: (id) => {
        reads++;
        return id === matchId ? runtime : undefined;
      },
      findBroadcast: () => undefined,
    }).listen({ hostname: "127.0.0.1", port: 0 });
    const port = running.server?.port;
    if (!port) throw new Error("Loopback listener did not start");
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
      const denied = ws(outsider.cookie);
      expect(await denied.opened).toBe(false);
      expect(denied.inbox).toEqual([]);
      expect(reads).toBe(0);
      const organizer = ws(owner.cookie);
      const a = ws(red.cookie);
      let b = ws(blue.cookie);
      const c = ws(green.cookie);
      const teammate = partner && ws(partner.cookie);
      await organizer.next();
      await a.next();
      await b.next();
      await c.next();
      await teammate?.next();
      const view = (socket = organizer) => command(socket, { operation: "entry" }, "entry");
      const open = async () => {
        const result = await command(organizer, { operation: "open" }, "open");
        if (!result?.roundId) throw new Error("Expected native round ID");
        return result.roundId;
      };
      const guess = (
        socket: ReturnType<typeof connect>,
        roundId: string,
        characterId: number,
        operation = "guess"
      ) => command(socket, { operation: "guess", roundId, characterId }, operation);
      const first = await open();
      await guess(a, first, 1);
      await guess(b, first, 2);
      await guess(c, first, 3);
      if (teammate && (await view(teammate))?.canGuess) await guess(teammate, first, 1);
      const tied = await view();
      expect(tied?.qualifier?.phase).toBe("tiebreak");
      expect(tied?.qualifier?.standings.map((row) => row.score)).toEqual([0, 0]);
      expect(JSON.stringify(tied?.qualifier)).not.toContain("private-");

      const tie = await open();
      expect(await view(a)).toMatchObject({ canGuess: false, qualifier: { ownStatus: "waiting" } });
      await guess(a, tie, 1, "denied");
      await guess(b, tie, 1);
      b.socket.close();
      await b.closed;
      fixture.advanceLoginClock();
      const secondLogin = await fixture.login("100000613", "BluePlayer");
      b = ws(secondLogin.cookie);
      expect(await b.next()).toMatchObject({
        operation: "entry",
        state: {
          roundId: tie,
          seatId: "private-seat-blue",
          attempts: 1,
          qualifier: { phase: "tiebreak" },
        },
      });
      await guess(c, tie, 4);
      const finalists = await view();
      expect(finalists?.qualifier?.phase).toBe("finals");
      expect(finalists?.qualifier?.standings.map((row) => row.score)).toEqual([0, 0]);
      expect(await view(c)).toMatchObject({
        canGuess: false,
        qualifier: { ownStatus: "eliminated" },
      });

      const final1 = await open();
      const previousLookups = { ...lookups };
      await guess(c, final1, 1, "denied");
      await command(c, { operation: "search", keyword: "Character" }, "denied");
      expect(lookups).toEqual(previousLookups);
      await guess(a, final1, 1);
      await guess(b, final1, 1);
      if (teammate && (await view(teammate))?.canGuess) await guess(teammate, final1, 1);
      const eligible = (await view())?.qualifier;
      expect(eligible?.phase).toBe("finals");
      expect(eligible?.winner).toBeUndefined();
      expect(eligible?.standings.map(({ score, eligible }) => [score, eligible])).toEqual([
        [3, true],
        [3, true],
      ]);

      const final2 = await open();
      await guess(b, final2, 1);
      expect((await view())?.qualifier?.winner).toBeUndefined();
      await guess(a, final2, 1);
      if (teammate && (await view(teammate))?.canGuess) await guess(teammate, final2, 1);
      const stillTied = (await view())?.qualifier;
      expect(stillTied?.phase).toBe("finals");
      expect(stillTied?.winner).toBeUndefined();

      const final3 = await open();
      await guess(b, final3, 1);
      await guess(a, final3, 9);
      if (teammate && (await view(teammate))?.canGuess) await guess(teammate, final3, 10);
      const winner = (await view())?.qualifier;
      expect(winner?.phase).toBe("finished");
      expect(winner?.winner).toBe(eligible?.standings[1].label);
      expect((await view())?.qualifier).toEqual(winner);
      await command(organizer, { operation: "open" }, "denied");
    } finally {
      for (const { socket } of sockets) socket.close();
      await running.stop(true);
    }
  }, 12_000);
}
