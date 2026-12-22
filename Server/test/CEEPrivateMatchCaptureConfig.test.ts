import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchAccess } from "../src/application/CEEPrivateMatchAccess";
import { ceePrivateMatchCaptureConfigRoutes } from "../src/transport/routes/CEEPrivateMatchCaptureConfig";

test("only owner can choose a fixed verified capture alias and private account ID never leaves route", async () => {
  const origin = "http://operator.test";
  const path = `${origin}/api/cee/private-matches/match/capture-config`;
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({ matchId, grant: (id) => ({ role: id === "owner" ? "owner" : "referee" }) })
  );
  let allowed = true;
  let assigned: string | null = null;
  let armed = false;
  const state = () => ({ assigned: assigned !== null, armed, online: false, editable: allowed });
  const app = new Elysia().use(
    ceePrivateMatchCaptureConfigRoutes(
      access,
      () => ({
        readCaptureConfig: async () => state(),
        configureCapture: async (_, userId, next) => {
          if (!allowed) return null;
          assigned = userId;
          armed = next;
          return state();
        },
      }),
      () => [{ key: "capture-alias", label: "Approved capture", userId: "private-id" }],
      origin
    )
  );
  const post = (cookie: string, key: string, source = origin) =>
    app.handle(
      new Request(path, {
        method: "POST",
        headers: { cookie, origin: source, "content-type": "application/json" },
        body: JSON.stringify({ key, armed: true }),
      })
    );
  expect((await post("owner", "private-id")).status).toBe(404);
  expect((await post("referee", "capture-alias")).status).toBe(404);
  expect((await post("owner", "capture-alias", "http://cross.test")).status).toBe(404);
  expect(assigned).toBeNull();
  const response = await post("owner", "capture-alias");
  expect(response.status).toBe(200);
  expect(assigned as string | null).toBe("private-id");
  expect(await response.json()).toEqual({
    assigned: true,
    armed: true,
    online: false,
    editable: true,
    selectedKey: "capture-alias",
    candidates: [{ key: "capture-alias", label: "Approved capture" }],
  });
  allowed = false;
  expect((await post("owner", "capture-alias")).status).toBe(404);
});

test("durable capture config pins fresh revision and reads approved persisted alias after transport replacement", async () => {
  const origin = "http://operator.test";
  const path = `${origin}/api/cee/private-matches/match/capture-config`;
  const access = new CEEPrivateMatchAccess(
    { currentUserId: async (headers) => headers.get("cookie") },
    (matchId) => ({ matchId, grant: (id) => ({ role: id === "owner" ? "owner" : "referee" }) })
  );
  let revision = 3;
  let selectedKey: string | undefined = undefined;
  let armed = false;
  let writes = 0;
  const state = () => ({
    assigned: selectedKey !== undefined,
    armed,
    online: false,
    editable: true,
    revision,
    selectedKey,
  });
  const runtime = {
    readCaptureConfig: async () => state(),
    configureCapture: async (
      _: Headers,
      userId: string | null,
      next: boolean,
      expected?: number,
      candidateKey?: string
    ) => {
      if (expected !== revision || !!candidateKey !== !!userId) return null;
      if (candidateKey === "fail") throw new Error("unavailable checkpoint");
      writes++;
      selectedKey = candidateKey;
      armed = next;
      revision++;
      return state();
    },
  };
  const app = () =>
    new Elysia().use(
      ceePrivateMatchCaptureConfigRoutes(
        access,
        () => runtime,
        () => [
          { key: "approved", label: "Capture", userId: "never-return-id" },
          { key: "fail", label: "Test failure", userId: "private-second" },
        ],
        origin
      )
    );
  const first = app();
  const post = (data: unknown) =>
    first.handle(
      new Request(path, {
        method: "POST",
        headers: { origin, cookie: "owner", "content-type": "application/json" },
        body: JSON.stringify(data),
      })
    );
  expect((await post({ key: "approved", armed: true })).status).toBe(404);
  expect((await post({ key: "approved", armed: true, expectedRevision: "3" })).status).toBe(404);
  expect((await post({ key: "approved", armed: true, expectedRevision: 2 })).status).toBe(409);
  const uncertain = await post({ key: "fail", armed: true, expectedRevision: 3 });
  expect(uncertain.status).toBe(503);
  expect(await uncertain.json()).toEqual({ error: "outcome_unknown" });
  expect(writes).toBe(0);
  const committed = await post({ key: "approved", armed: true, expectedRevision: 3 });
  expect(committed.status).toBe(200);
  const reopened = await app().handle(new Request(path, { headers: { cookie: "owner" } }));
  expect(await reopened.json()).toEqual({
    assigned: true,
    armed: true,
    online: false,
    editable: true,
    revision: 4,
    selectedKey: "approved",
    candidates: [
      { key: "approved", label: "Capture" },
      { key: "fail", label: "Test failure" },
    ],
  });
  expect(writes).toBe(1);
});
