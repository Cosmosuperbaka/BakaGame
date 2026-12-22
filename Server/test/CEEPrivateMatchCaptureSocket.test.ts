import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchCaptureSocketRoutes } from "../src/transport/routes/CEEPrivateMatchCaptureSocket";

test("capture requires assigned identity, tracks tabs by generation, and never accepts controls", async () => {
  const origin = "http://operator.test";
  let assigned = "capture";
  let generation = 1;
  let approved = true;
  let loads = 0;
  const events: [string, boolean, number][] = [];
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    () => null
  );
  const runtime = {
    captureConnectionKey: (user: string) => (user === assigned ? generation : null),
    observeCapturePresence: (userId: string, online: boolean, epoch: number) => {
      if (userId === assigned && epoch === generation) events.push([userId, online, epoch]);
    },
  };
  const app = new Elysia()
    .use(
      ceePrivateMatchCaptureSocketRoutes(
        access,
        () => {
          loads++;
          return runtime;
        },
        origin,
        { disconnectGraceMs: 0, heartbeatMs: 25, leaseMs: 150 },
        async (headers, id) => approved && id === "fixed" && headers.get("cookie") === "capture"
      )
    )
    .listen({ hostname: "127.0.0.1", port: 0 });
  const clients: WebSocket[] = [];
  const connect = (cookie: string) => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixed/capture-socket`,
      { headers: { cookie, origin } } as unknown as string[]
    );
    clients.push(socket);
    const frames: unknown[] = [];
    const closed = Promise.withResolvers<number>();
    socket.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data))));
    socket.addEventListener("close", (event) => closed.resolve(event.code), { once: true });
    return { socket, frames, closed: closed.promise };
  };
  const wait = async (done: () => boolean) => {
    const end = Date.now() + 1_000;
    while (!done() && Date.now() < end) await Bun.sleep(5);
    expect(done()).toBe(true);
  };
  try {
    const owner = connect("owner");
    await owner.closed;
    expect(owner.frames).toEqual([]);
    expect(events).toEqual([]);
    expect(loads).toBe(0);
    const first = connect("capture");
    const second = connect("capture");
    await wait(() => first.frames.length === 1 && second.frames.length === 1);
    expect(first.frames).toEqual([{ operation: "capture-ready" }]);
    expect(events).toEqual([["capture", true, 1]]);
    first.socket.send(JSON.stringify({ operation: "resume" }));
    expect(await first.closed).toBe(1008);
    expect(events).toEqual([["capture", true, 1]]);
    assigned = "different";
    generation++;
    assigned = "capture";
    generation++;
    expect(await second.closed).toBe(1008);
    const current = connect("capture");
    await wait(() => current.frames.length === 1);
    expect(events).toEqual([
      ["capture", true, 1],
      ["capture", true, 3],
    ]);
    approved = false;
    const readsAtRevocation = loads;
    expect(await current.closed).toBe(1008);
    expect(loads).toBe(readsAtRevocation);
    await wait(() => events.length === 3);
    expect(events[2]).toEqual(["capture", false, 3]);
  } finally {
    clients.forEach((client) => client.close());
    await app.stop(true);
  }
});

test("capture never acknowledges an uncommitted first heartbeat or inherits a replaced runtime", async () => {
  const origin = "http://operator.test";
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    () => null
  );
  let rejectCommit = true;
  const writes: boolean[] = [];
  const source = () => ({
    captureConnectionKey: (user: string) => (user === "capture" ? 1 : null),
    observeCapturePresence: (_: string, online: boolean) => {
      if (rejectCommit) throw new Error("could not commit establishment");
      writes.push(online);
    },
  });
  let active = source();
  const app = new Elysia()
    .use(
      ceePrivateMatchCaptureSocketRoutes(access, () => active, origin, {
        disconnectGraceMs: 0,
        heartbeatMs: 25,
        leaseMs: 150,
      })
    )
    .listen({ hostname: "127.0.0.1", port: 0 });
  const clients: WebSocket[] = [];
  function attach() {
    const socket = new WebSocket(
      `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixed/capture-socket`,
      { headers: { origin, cookie: "capture" } } as unknown as string[]
    );
    clients.push(socket);
    const frames: unknown[] = [];
    const acknowledged = Promise.withResolvers<void>();
    socket.addEventListener("message", (event) => {
      frames.push(JSON.parse(String(event.data)));
      acknowledged.resolve();
    });
    const closed = new Promise<number>((resolve) =>
      socket.addEventListener("close", (event) => resolve(event.code), { once: true })
    );
    return { socket, frames, closed, acknowledged: acknowledged.promise };
  }
  try {
    const failed = attach();
    expect(await failed.closed).toBe(1011);
    expect(failed.frames).toEqual([]);
    expect(writes).toEqual([]);
    rejectCommit = false;
    const previous = attach();
    await previous.acknowledged;
    active = source();
    expect(await previous.closed).toBe(1008);
    const successor = attach();
    await successor.acknowledged;
    expect(successor.frames).toEqual([{ operation: "capture-ready" }]);
    expect(writes).toEqual([true, false, true]);
  } finally {
    clients.forEach((client) => client.close());
    await app.stop(true);
  }
});
