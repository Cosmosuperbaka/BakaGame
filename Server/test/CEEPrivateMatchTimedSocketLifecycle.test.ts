import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchSocketRoutes } from "../src/transport/routes/CEEPrivateMatchSocket";

test("private timed socket schedules a server deadline only after authenticated participant entry", async () => {
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({
      matchId,
      grant: (userId) =>
        userId === "player"
          ? { role: "player", seatId: "seat" }
          : userId === "owner"
            ? { role: "owner" }
            : undefined,
    })
  );
  const woke = Promise.withResolvers<void>();
  const calls: { roundId: string; at: number }[] = [];
  const seen: boolean[] = [];
  let ready = false;
  let at = 0;
  let settled = false;
  const runtime = {
    enter: async () => ({ settled }),
    open: async () => ({ settled }),
    guess: async () => null,
    observePlayerPresence: (seatId: string, online: boolean) => {
      expect(seatId).toBe("seat");
      seen.push(online);
      ready = online;
      if (online) at = Date.now() + 30;
    },
    timedClock: {
      readWake: (seats: readonly string[]) =>
        ready && !settled && seats.includes("seat")
          ? { roundId: "trusted-round", at, delayMs: Math.max(0, at - Date.now()) }
          : null,
      runWake: (roundId: string, time: number) => {
        calls.push({ roundId, at: time });
        settled = true;
        woke.resolve();
      },
    },
  };
  const app = new Elysia()
    .use(ceePrivateMatchSocketRoutes(access, () => runtime, "http://fixture.test"))
    .listen({ hostname: "127.0.0.1", port: 0 });
  const sockets: WebSocket[] = [];
  async function connect(cookie: string) {
    const socket = new WebSocket(
      `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/timed/socket`,
      { headers: { cookie } } as unknown as string[]
    );
    sockets.push(socket);
    const first = Promise.withResolvers<void>();
    socket.addEventListener("message", () => first.resolve(), { once: true });
    await first.promise;
    return socket;
  }
  try {
    await connect("owner");
    await Bun.sleep(40);
    expect(calls).toEqual([]);
    expect(seen).toEqual([]);
    await connect("player");
    await woke.promise;
    expect(calls).toEqual([{ roundId: "trusted-round", at }]);
    expect(seen).toEqual([true]);
  } finally {
    sockets.forEach((socket) => socket.close());
    await app.stop(true);
  }
});
