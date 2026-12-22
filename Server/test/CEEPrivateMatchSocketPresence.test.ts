import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { CEEPrivateMatchSocketPresence } from "../src/application/CEEPrivateMatchSocketPresence";
import { ceePrivateMatchSocketRoutes } from "../src/transport/routes/CEEPrivateMatchSocket";

test("multitab presence counts last close once and a return during grace cancels only its own match", async () => {
  const hub = new CEEPrivateMatchSocketPresence({ disconnectGraceMs: 20 });
  const events: string[] = [];
  const join = (matchId: string) =>
    hub.join(matchId, "seat", (online) => events.push(`${matchId}:${online}`));
  const tab1 = join("first");
  const tab2 = join("first");
  const other = join("second");
  tab1();
  tab1();
  tab2();
  const rejoin = join("first");
  other();
  await Bun.sleep(40);
  expect(events).toEqual(["first:true", "second:true", "second:false"]);
  rejoin();
  await Bun.sleep(40);
  expect(events).toEqual(["first:true", "second:true", "second:false", "first:false"]);
});

test("passive player stays online via native ping, revoked lease closes without a player packet", async () => {
  let approved = true;
  const origin = "http://operator.test";
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({
      matchId,
      grant: (userId) =>
        userId === "p"
          ? approved
            ? { role: "player", seatId: "seat" }
            : undefined
          : { role: "owner" },
    })
  );
  const events: boolean[] = [];
  let resumes = 0;
  const app = new Elysia()
    .use(
      ceePrivateMatchSocketRoutes(
        access,
        () => ({
          enter: async () => ({ ok: true }),
          open: async () => null,
          guess: async () => null,
          resume: async () => ({ ok: true, resume: ++resumes }),
          observePlayerPresence: (_, online) => {
            events.push(online);
          },
        }),
        origin,
        { disconnectGraceMs: 0, heartbeatMs: 25, leaseMs: 150 }
      )
    )
    .listen({ hostname: "127.0.0.1", port: 0 });
  const url = `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixed/socket`;
  const sockets: WebSocket[] = [];
  const connect = (cookie: string) => {
    const socket = new WebSocket(url, { headers: { cookie } } as unknown as string[]);
    sockets.push(socket);
    const frames: unknown[] = [];
    socket.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data))));
    return { socket, frames };
  };
  const waitFor = async (predicate: () => boolean) => {
    const end = Date.now() + 1000;
    while (!predicate() && Date.now() < end) await Bun.sleep(5);
    expect(predicate()).toBe(true);
  };
  try {
    const player = connect("p");
    const owner = connect("o");
    await waitFor(() => player.frames.length === 1 && owner.frames.length === 1);
    expect(events).toEqual([true]);
    player.socket.send(JSON.stringify({ operation: "resume" }));
    owner.socket.send(JSON.stringify({ operation: "resume" }));
    await waitFor(() => player.frames.length === 2 && owner.frames.length === 2);
    expect(player.frames[1]).toEqual({ operation: "denied" });
    expect(owner.frames[1]).toEqual({ operation: "resume", state: { ok: true, resume: 1 } });
    await Bun.sleep(325);
    expect(events).toEqual([true]);
    expect(player.socket.readyState).toBe(WebSocket.OPEN);
    approved = false;
    await waitFor(() => player.socket.readyState === WebSocket.CLOSED);
    expect(events).toEqual([true, false]);
    expect(player.frames).toHaveLength(2);
  } finally {
    sockets.forEach((socket) => socket.close());
    await app.stop(true);
  }
});
