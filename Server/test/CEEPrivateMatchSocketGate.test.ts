import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import type { CEEMatchRosterGrant } from "../src/domain/CEEMatchRoster";
import { ceePrivateMatchSocketRoutes } from "../src/transport/routes/CEEPrivateMatchSocket";

test("socket checks trusted origin before reading runtime and closes a changed grant before reply", async () => {
  let grant: CEEMatchRosterGrant = { role: "owner" };
  let runtimeReads = 0;
  const access = new CEEPrivateMatchAccess(
    {
      currentUserId: async (headers) =>
        headers.get("cookie") === "fixture=yes" ? "account" : null,
    },
    (matchId) => ({ matchId, grant: () => grant })
  );
  const app = new Elysia().use(
    ceePrivateMatchSocketRoutes(
      access,
      () => {
        runtimeReads++;
        return {
          enter: async () => ({ marker: "safe" }),
          open: async () => {
            grant = { role: "referee" };
            return { marker: "computed-under-old-role" };
          },
          guess: async () => null,
        };
      },
      "http://operator.test"
    )
  );
  app.listen({ hostname: "127.0.0.1", port: 0 });
  const url = `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixed/socket`;
  const connect = (origin: string) =>
    new WebSocket(url, { headers: { cookie: "fixture=yes", origin } } as unknown as string[]);
  const sockets: WebSocket[] = [];
  try {
    const denied = connect("http://untrusted.test");
    sockets.push(denied);
    expect(
      await new Promise<boolean>((resolve) => {
        denied.addEventListener("open", () => resolve(false), { once: true });
        denied.addEventListener("error", () => resolve(true), { once: true });
      })
    ).toBe(true);
    expect(runtimeReads).toBe(0);

    const owner = connect("http://operator.test");
    sockets.push(owner);
    const frames: unknown[] = [];
    owner.addEventListener("message", (event) => {
      frames.push(JSON.parse(String(event.data)));
      owner.send(JSON.stringify({ operation: "open" }));
    });
    const code = await new Promise<number>((resolve) => {
      owner.addEventListener("close", (event) => resolve(event.code), { once: true });
    });
    expect(code).toBe(1008);
    expect(frames).toEqual([{ operation: "entry", state: { marker: "safe" } }]);
  } finally {
    sockets.forEach((socket) => socket.close());
    await app.stop();
  }
});

test("private character search authorizes only a listed player and returns capped labels and ids", async () => {
  const keywords: string[] = [];
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({
      matchId,
      grant: (id) => (id === "player" ? { role: "player", seatId: "seat" } : { role: "owner" }),
    })
  );
  const app = new Elysia().use(
    ceePrivateMatchSocketRoutes(
      access,
      () => ({
        enter: async () => ({ marker: "safe" }),
        open: async () => null,
        guess: async () => null,
        search: async (_, keyword) => {
          keywords.push(keyword);
          return Array.from({ length: 21 }, (_, n) => ({
            id: n + 1,
            label: `Character ${n + 1}`,
            secrets: "drop",
          }));
        },
      }),
      "http://operator.test"
    )
  );
  app.listen({ hostname: "127.0.0.1", port: 0 });
  const url = `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixed/socket`;
  const sockets: WebSocket[] = [];
  const exchange = (cookie: string, keyword: string) =>
    new Promise<unknown>((resolve, reject) => {
      const socket = new WebSocket(url, { headers: { cookie } } as unknown as string[]);
      sockets.push(socket);
      socket.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data));
        if (message.operation === "entry")
          socket.send(JSON.stringify({ operation: "search", keyword }));
        else resolve(message);
      });
      socket.addEventListener("error", reject, { once: true });
    });
  try {
    expect(await exchange("owner", "allowed")).toEqual({ operation: "denied" });
    expect(await exchange("player", "x".repeat(81))).toEqual({ operation: "denied" });
    expect(await exchange("player", "   Character   ")).toEqual({
      operation: "search",
      results: Array.from({ length: 20 }, (_, n) => ({ id: n + 1, label: `Character ${n + 1}` })),
    });
    expect(keywords).toEqual(["Character"]);
  } finally {
    sockets.forEach((socket) => socket.close());
    await app.stop();
  }
});
