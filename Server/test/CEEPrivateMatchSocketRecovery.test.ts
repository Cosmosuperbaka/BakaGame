import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchSocketRoutes } from "../src/transport/routes/CEEPrivateMatchSocket";

test("storage failure closes as unknown outcome; reconnect reads committed state without resending", async () => {
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({
      matchId,
      grant: (userId) => (userId === "player" ? { role: "player", seatId: "seat" } : undefined),
    })
  );
  let attempts = 0;
  let invocations = 0;
  const started = Promise.withResolvers<void>();
  const finishCommit = Promise.withResolvers<void>();
  const match = {
    enter: async () => ({ seatId: "seat", attempts }),
    open: async () => null,
    guess: async () => {
      invocations++;
      started.resolve();
      await finishCommit.promise;
      // Emulate a possible durable success before the connection can send an acknowledgment.
      attempts++;
      throw new Error("Storage outcome not delivered");
    },
  };
  const origin = "http://operator.test";
  const app = new Elysia()
    .use(ceePrivateMatchSocketRoutes(access, () => match, origin))
    .listen({ hostname: "127.0.0.1", port: 0 });
  const url = `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixture/socket`;
  const clients: WebSocket[] = [];
  const attach = () => {
    const socket = new WebSocket(url, { headers: { cookie: "player" } } as unknown as string[]);
    clients.push(socket);
    const packets: unknown[] = [];
    socket.addEventListener("message", (event) => packets.push(JSON.parse(String(event.data))));
    const closed = new Promise<number>((resolve) =>
      socket.addEventListener("close", (event) => resolve(event.code), { once: true })
    );
    const entry = async () => {
      const limit = Date.now() + 1000;
      while (!packets.length && Date.now() < limit) await Bun.sleep(5);
      return packets[0];
    };
    return { socket, packets, closed, entry };
  };
  try {
    const player = attach();
    expect(await player.entry()).toEqual({
      operation: "entry",
      state: { seatId: "seat", attempts: 0 },
    });
    player.socket.send(JSON.stringify({ operation: "guess", roundId: "round", characterId: 1 }));
    await started.promise;
    expect(player.packets).toHaveLength(1);
    finishCommit.resolve();
    expect(await player.closed).toBe(1011);
    expect(player.packets).toHaveLength(1); // no false rejection or success
    const reloaded = attach();
    expect(await reloaded.entry()).toEqual({
      operation: "entry",
      state: { seatId: "seat", attempts: 1 },
    });
    expect(invocations).toBe(1);
  } finally {
    clients.forEach((client) => client.close());
    await app.stop(true);
  }
});
