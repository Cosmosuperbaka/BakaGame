import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchBroadcastReleaseRoutes } from "../src/transport/routes/CEEPrivateMatchBroadcastRelease";

test("broadcast reveal requires explicit same-origin organizer request with current sealed revision", async () => {
  const trustedOrigin = "http://operator.test";
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) =>
      matchId === "fixture"
        ? {
            matchId,
            grant: (id) => (id === "owner" ? { role: "owner" } : { role: "referee" }),
          }
        : null
  );
  const revisions: number[] = [];
  let sealed = false;
  const app = new Elysia().use(
    ceePrivateMatchBroadcastReleaseRoutes(
      access,
      async (_, __, revision) => {
        revisions.push(revision);
        return sealed && revision === 2;
      },
      trustedOrigin
    )
  );
  const make = (cookie: string, body: string, origin?: string) =>
    new Request(`${trustedOrigin}/api/cee/private-matches/fixture/broadcast-release`, {
      method: "POST",
      body,
      headers: { "content-type": "application/json", cookie, ...(origin ? { origin } : {}) },
    });
  for (const req of [
    make("owner", '{"expectedRevision":2}'),
    make("owner", '{"expectedRevision":2}', "http://other.test"),
    make("referee", '{"expectedRevision":2}', trustedOrigin),
    make("owner", '{"expectedRevision":2,"answer":"illegal"}', trustedOrigin),
    make("owner", "{bad-json", trustedOrigin),
    make("owner", '{"expectedRevision":1}' + " ".repeat(300), trustedOrigin),
  ]) {
    const response = await app.handle(req);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "not_found" });
  }
  expect(revisions).toEqual([]);
  expect((await app.handle(make("owner", '{"expectedRevision":2}', trustedOrigin))).status).toBe(
    404
  );
  sealed = true;
  expect((await app.handle(make("owner", '{"expectedRevision":1}', trustedOrigin))).status).toBe(
    404
  );
  const released = await app.handle(make("owner", '{"expectedRevision":2}', trustedOrigin));
  expect(released.status).toBe(204);
  expect(released.headers.get("cache-control")).toBe("private, no-store");
  expect(await released.text()).toBe("");
});

test("same-origin reveal JSON body completes over a real loopback HTTP connection", async () => {
  const trustedOrigin = "http://operator.test";
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({ matchId, grant: () => ({ role: "owner" }) })
  );
  const app = new Elysia()
    .use(
      ceePrivateMatchBroadcastReleaseRoutes(
        access,
        (_, id, revision) => id === "fixture" && revision === 2,
        trustedOrigin
      )
    )
    .listen({ hostname: "127.0.0.1", port: 0 });
  try {
    const response = await fetch(
      `http://127.0.0.1:${app.server?.port}/api/cee/private-matches/fixture/broadcast-release`,
      {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "owner", origin: trustedOrigin },
        body: JSON.stringify({ expectedRevision: 2 }),
        signal: AbortSignal.timeout(1000),
      }
    );
    expect(response.status).toBe(204);
  } finally {
    await app.stop(true);
  }
});
