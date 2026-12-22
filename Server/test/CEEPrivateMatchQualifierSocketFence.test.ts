import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchSocketRoutes } from "../src/transport/routes/CEEPrivateMatchSocket";

test("untimed durable qualifier reauthenticates reentry and fences old sockets and late search at cutoff", async () => {
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({
      matchId,
      grant: (id) => (id === "qualifier" ? { role: "player", seatId: "fixed-seat" } : undefined),
    })
  );
  let stage: "qualifier" | "finals" = "qualifier";
  let adapterCalls = 0;
  const searched = Promise.withResolvers<void>();
  const finishSearch = Promise.withResolvers<void>();
  const view = () => ({
    seatId: "fixed-seat",
    stage,
    competing: stage === "qualifier",
  });
  const makeRuntime = () => ({
    durableIdentity: {},
    enter: async () => view(),
    open: async () => null,
    guess: async () => {
      adapterCalls++;
      return view();
    },
    search: async () => {
      searched.resolve();
      await finishSearch.promise;
      return [{ id: 1, label: "must not escape final cutoff" }];
    },
    isSearchEligible: (current: ReturnType<typeof view>) => current.competing,
  });
  let runtime = makeRuntime();
  let runtimeReads = 0;
  const app = new Elysia()
    .use(
      ceePrivateMatchSocketRoutes(
        access,
        () => {
          runtimeReads++;
          return runtime;
        },
        "http://fixture.test"
      )
    )
    .listen({ hostname: "127.0.0.1", port: 0 });
  const clients: WebSocket[] = [];
  const attach = (cookie: string) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixed/socket`,
      {
        headers: { cookie },
      } as unknown as string[]
    );
    clients.push(socket);
    const frames: unknown[] = [];
    const closed = new Promise<number>((resolve) =>
      socket.addEventListener("close", (e) => resolve(e.code), { once: true })
    );
    socket.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data))));
    const next = async () => {
      const end = Date.now() + 1000;
      while (!frames.length && Date.now() < end) await Bun.sleep(5);
      return frames.shift();
    };
    return { socket, closed, next, frames };
  };
  try {
    const outsider = attach("outsider");
    await outsider.closed;
    expect(outsider.frames).toEqual([]);
    expect(runtimeReads).toBe(0);
    const old = attach("qualifier");
    expect(await old.next()).toMatchObject({ operation: "entry", state: { stage: "qualifier" } });
    old.socket.send(JSON.stringify({ operation: "search", keyword: "x" }));
    await searched.promise;
    stage = "finals";
    finishSearch.resolve();
    expect(await old.next()).toEqual({ operation: "denied" });
    runtime = makeRuntime();
    old.socket.send(JSON.stringify({ operation: "guess", characterId: 1, roundId: "old-round" }));
    expect(await old.closed).toBe(1011);
    expect(adapterCalls).toBe(0);
    const rejoined = attach("qualifier");
    expect(await rejoined.next()).toEqual({
      operation: "entry",
      state: { seatId: "fixed-seat", stage: "finals", competing: false },
    });
  } finally {
    clients.forEach((client) => client.close());
    await app.stop(true);
  }
});
