import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchSocketRoutes } from "../src/transport/routes/CEEPrivateMatchSocket";
import { ceePrivateMatchDrainHTTP } from "../src/transport/routes/CEEPrivateMatchDrain";

test("private drain waits for leased HTTP request, refuses fresh ones, and leaves ordinary routes alone", async () => {
  let accepting = true;
  let leases = 0;
  const drain = {
    tryAcquire() {
      if (!accepting) return null;
      leases++;
      return () => {
        leases--;
      };
    },
  };
  const began = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const app = new Elysia()
    .use(ceePrivateMatchDrainHTTP(drain))
    .get("/api/cee/organizer-matches/:id", async () => {
      began.resolve();
      await complete.promise;
      return "finished";
    })
    .get("/api/cee/rooms", () => "ordinary")
    .compile();
  const request = (path: string) => app.handle(new Request("https://cee.test" + path));
  const active = request("/api/cee/organizer-matches/fixed");
  await began.promise;
  expect(leases).toBe(1);
  accepting = false;
  const denied = await request("/api/cee/organizer-matches/fixed");
  expect(denied.status).toBe(404);
  expect(denied.headers.get("cache-control")).toBe("private, no-store");
  expect(await (await request("/api/cee/rooms")).text()).toBe("ordinary");
  expect(leases).toBe(1);
  complete.resolve();
  expect(await (await active).text()).toBe("finished");
  await Bun.sleep(0);
  expect(leases).toBe(0);
});

test("private WebSocket finishes the authorized in-flight mutation and rejects fresh commands after drain", async () => {
  let accepting = true;
  let leases = 0;
  let writes = 0;
  let lookups = 0;
  const began = Promise.withResolvers<void>();
  const complete = Promise.withResolvers<void>();
  const ack = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<number>();
  const origin = "http://operator.test";
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (id) => ({ matchId: id, grant: () => ({ role: "owner" }) })
  );
  const app = new Elysia()
    .use(
      ceePrivateMatchSocketRoutes(
        access,
        () => {
          lookups++;
          return {
            enter: async () => ({ marker: "safe" }),
            open: async () => {
              began.resolve();
              await complete.promise;
              writes++;
              return { marker: "committed" };
            },
            guess: async () => null,
          };
        },
        origin,
        { heartbeatMs: 25, leaseMs: 1000 },
        {
          tryAcquire() {
            if (!accepting) return null;
            leases++;
            return () => {
              leases--;
            };
          },
        }
      )
    )
    .listen({ hostname: "127.0.0.1", port: 0 });
  const url = `ws://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixed/socket`;
  const connect = () =>
    new WebSocket(url, { headers: { cookie: "owner", origin } } as unknown as string[]);
  const owner = connect();
  let refused: WebSocket | undefined;
  const frames: unknown[] = [];
  owner.addEventListener("message", (event) => {
    const frame = JSON.parse(String(event.data));
    frames.push(frame);
    if (frame.operation === "entry") owner.send(JSON.stringify({ operation: "open" }));
    if (frame.operation === "open") ack.resolve();
  });
  owner.addEventListener("close", (event) => closed.resolve(event.code), { once: true });
  try {
    await began.promise;
    expect(leases).toBe(1);
    accepting = false;
    const lookupsAtDrain = lookups;
    refused = connect();
    expect(
      await new Promise<boolean>((resolve) => {
        refused!.addEventListener("open", () => resolve(false), { once: true });
        refused!.addEventListener("error", () => resolve(true), { once: true });
      })
    ).toBe(true);
    await Bun.sleep(60); // At least one heartbeat could otherwise close the finishing socket.
    expect(lookups).toBe(lookupsAtDrain);
    expect(leases).toBe(1);
    complete.resolve();
    await ack.promise;
    expect(writes).toBe(1);
    expect(leases).toBe(0);
    if (owner.readyState === WebSocket.OPEN) owner.send(JSON.stringify({ operation: "open" }));
    expect(await closed.promise).toBe(1008);
    expect(writes).toBe(1);
    expect(frames).toEqual([
      { operation: "entry", state: { marker: "safe" } },
      { operation: "open", state: { marker: "committed" } },
    ]);
  } finally {
    complete.resolve();
    owner.close();
    refused?.close();
    await app.stop(true);
  }
});
