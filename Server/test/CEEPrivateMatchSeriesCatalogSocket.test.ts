import { importCEEAuditedSeriesCatalog } from "../src/domain/CEEAuditedSeriesCatalog";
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

test("native audited catalog is immutable, owner-preflight only, and never treats unverified series as known", async () => {
  const fixture = await accountFixture();
  const owner = await fixture.login("100000981", "Organizer");
  const red = await fixture.login("100000982", "RedPlayer");
  const blue = await fixture.login("100000983", "BluePlayer");
  const outsider = await fixture.login("100000984", "Outsider");
  const seats = [
    { userId: red.id, seatId: "red-seat", teamId: "red", name: "Red" },
    { userId: blue.id, seatId: "blue-seat", teamId: "blue", name: "Blue" },
  ];
  const matchId = "audited-series-match";
  const roomId = "audited-fixed-room";
  const roster = createCEEMatchRoster({
    matchId,
    ownerUserId: owner.id,
    refereeUserIds: [],
    entrants: seats,
  });
  const access = new CEEPrivateMatchAccess(fixture.service, (id) =>
    id === matchId ? roster : null
  );
  const source = (id: number) => `https://example.test/synthetic-review/${id}`;
  const manifest = {
    schemaVersion: 1,
    revision: "synthetic-reviewed-1",
    reviews: [
      { characterId: 1, seriesKey: "fixture-alpha", relation: "main", evidence: source(1) },
      { characterId: 2, seriesKey: "fixture-alpha", relation: "main", evidence: source(2) },
      { characterId: 3, seriesKey: "fixture-alpha", relation: "main", evidence: source(3) },
      { characterId: 4, seriesKey: "fixture-alpha", relation: "cameo", evidence: source(4) },
      { characterId: 5, seriesKey: "fixture-beta", relation: "main", evidence: source(5) },
      { characterId: 8, seriesKey: "fixture-alpha", relation: "main", evidence: source(8) },
      { characterId: 8, seriesKey: "fixture-beta", relation: "main", evidence: source(80) },
      { characterId: 10, seriesKey: null, relation: "unknown", evidence: source(10) },
    ],
  };
  const expectedVersion = importCEEAuditedSeriesCatalog(manifest).version;
  const scopeCharacterIds = [1, 2, 3, 4, 5, 8, 9, 10];
  const answers = [5, 1, 1, 8, 1, 10];
  let nextAnswer = 0;
  let timer = Date.now();
  const options = {
    matchId,
    roomId,
    access,
    seats,
    now: () => ++timer,
    settings: {
      ...createDefaultCEESettings(2026),
      timeLimit: 0,
      maxAttempts: 1,
      nonstopMode: true,
    },
    pickAnswer: async () => character(answers[nextAnswer++]!),
    getCharacter: async (id: number) => character(id),
    auditedSeriesCatalog: { manifest, expectedVersion, scopeCharacterIds },
    duel: { teams: ["red", "blue"] as const },
  };
  expect(
    () =>
      new CEEPrivateMatchRuntime({
        ...options,
        auditedSeriesCatalog: { ...options.auditedSeriesCatalog, expectedVersion: "wrong-version" },
      })
  ).toThrow();
  const runtime = new CEEPrivateMatchRuntime(options);
  // A later mutation of the untrusted import input cannot change the active version or its decisions.
  manifest.reviews[1]!.seriesKey = "replaced-after-import";
  scopeCharacterIds.push(11);

  let runtimeReads = 0;
  const app = createCEEPrivateMatchTransport({
    access,
    entry: new CEEPrivateMatchRoom(access, (id) =>
      id === matchId ? { matchId, roomId, phase: "open" } : null
    ),
    trustedOrigin: "http://127.0.0.1",
    seriesPreflight: true,
    findRuntime: (id) => {
      runtimeReads++;
      return id === matchId ? runtime : undefined;
    },
    findBroadcast: () => undefined,
  }).listen({ hostname: "127.0.0.1", port: 0 });
  const port = app.server?.port;
  if (!port) throw new Error("No isolated loopback HTTP listener");
  const url = `127.0.0.1:${port}/api/cee/private-matches/${matchId}`;
  const preflight = (cookie: string) =>
    fetch(`http://${url}/series-preflight`, { headers: { cookie } });
  const sockets: ReturnType<typeof connect>[] = [];
  const start = (cookie: string) => {
    const c = connect(`ws://${url}/socket`, cookie);
    sockets.push(c);
    return c;
  };
  type State = NonNullable<Awaited<ReturnType<typeof runtime.enter>>>;
  const command = async (
    client: ReturnType<typeof connect>,
    payload: object,
    operation: string
  ) => {
    client.send(payload);
    const received = (await client.next()) as { operation: string; state?: State };
    expect(received.operation).toBe(operation);
    return received.state;
  };
  try {
    expect((await preflight(outsider.cookie)).status).toBe(404);
    expect((await preflight(red.cookie)).status).toBe(404);
    expect(
      (
        await fetch(`http://${url}/series-preflight?characterId=1`, {
          headers: { cookie: owner.cookie },
        })
      ).status
    ).toBe(404);
    expect(runtimeReads).toBe(0);
    const ownerResponse = await preflight(owner.cookie);
    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.headers.get("cache-control")).toBe("private, no-store");
    const audited = await ownerResponse.json();
    expect(audited).toEqual({
      catalogVersion: expectedVersion,
      status: "incomplete",
      counts: { total: 8, known: 4, conflict: 1, cameoOnly: 1, unresolved: 1, unreviewed: 1 },
    });
    expect(JSON.stringify(audited)).not.toContain("fixture-alpha");
    expect(JSON.stringify(audited)).not.toContain("https://example.test");
    expect(nextAnswer).toBe(0);
    const judge = start(owner.cookie);
    const a = start(red.cookie);
    const b = start(blue.cookie);
    await Promise.all([judge.next(), a.next(), b.next()]);
    const open = async () => {
      const state = await command(judge, { operation: "open" }, "open");
      if (!state?.roundId) throw new Error("No native round was opened");
      return state.roundId;
    };
    const guess = (
      client: ReturnType<typeof connect>,
      roundId: string,
      characterId: number,
      operation = "guess"
    ) => command(client, { operation: "guess", roundId, characterId }, operation);
    const scores = async () =>
      (await command(judge, { operation: "entry" }, "entry"))?.duel?.scores;

    const r1 = await open();
    await guess(a, r1, 2);
    await guess(b, r1, 4); // Cameo alone cannot give same-series points or a lock.
    expect(await scores()).toEqual([0, 0]);

    const r2 = await open();
    await guess(a, r2, 3, "denied");
    await guess(a, r2, 1); // Exact correct character is still accepted on a locked series.
    await guess(b, r2, 4); // Repeating cameo while answer is from its cameo series still earns nothing.
    expect(await scores()).toEqual([3, 0]);

    const r3 = await open();
    await guess(a, r3, 9); // Completely unreviewed: accepted wrong, no lock.
    await guess(b, r3, 3); // Verified membership still scores normally for the other team.
    expect(await scores()).toEqual([3, 1]);

    const r4 = await open();
    await guess(a, r4, 9);
    await guess(b, r4, 8); // Exact hit works even when the answer's series data is conflicted.
    expect(await scores()).toEqual([3, 4]);
    const r5 = await open();
    await guess(a, r5, 10);
    await guess(b, r5, 10); // A reviewed-but-unresolved ID is not membership, even with prior locks.
    expect(await scores()).toEqual([3, 4]);

    const r6 = await open();
    await guess(a, r6, 8); // Conflict cannot match an unresolved answer's series.
    await guess(b, r6, 10);
    expect(await scores()).toEqual([3, 7]);
    expect(await (await preflight(owner.cookie)).json()).toEqual(audited);
  } finally {
    for (const client of sockets) client.socket.close();
    await app.stop(true);
  }
}, 12_000);
