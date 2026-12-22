import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAccountTestApp } from "./AccountFixtures";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { removeOwnedFixtureDirectory } from "./support/CEEPrivateFixtureCleanup";

const origin = "http://localhost:5173";
const path = "/api/cee/tournament-events";

test("the regular site does not mount tournament routes by default", async () => {
  const fixture = createAccountTestApp();
  const response = await fixture.app.handle(new Request("http://localhost" + path));
  expect(response.status).toBe(404);
});

test("explicit site composition uses real fixture account sessions and isolates tournament membership", async () => {
  const root = realpathSync(tmpdir());
  const dir = mkdtempSync(join(root, "cee-site-opt-in-"));
  const store = createCEEPrivateMatchProvisionStore(join(dir, "roster.sqlite"));
  const journal = new CEEPrivateMatchRuntimeStore({
    path: join(dir, "matches.sqlite"),
    create: true,
  });
  let ownerId = "";
  let disposed = false;
  const fixture = createAccountTestApp({
    privateTournament: {
      store,
      checkpointStore: journal,
      mayCreate: (id) => id === ownerId,
      configure: () => undefined,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        journal.close();
        store.close();
      },
    },
  });
  try {
    const owner = await fixture.signIn("100003901", "Organizer");
    const other = await fixture.signIn("100003902", "Other");
    const id = await fixture.service.currentUserId(new Headers({ cookie: owner.cookie }));
    if (!id) throw new Error("Synthetic organizer login failed");
    ownerId = id;
    const call = (suffix = "", cookie?: string, body?: unknown, requestOrigin = origin) =>
      fixture.app.handle(
        new Request("http://localhost" + path + suffix, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            origin: requestOrigin,
            ...(cookie ? { cookie } : {}),
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
      );
    expect((await call()).status).toBe(404);
    const list = await call("", owner.cookie);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ canCreate: true, events: [] });
    const body = { title: "Private cup", teamNames: ["Red", "Blue"] };
    expect((await call("", other.cookie, body)).status).toBe(404);
    expect((await call("", owner.cookie, body, "http://untrusted.example")).status).not.toBe(200);
    const created = await call("", owner.cookie, body);
    expect(created.status).toBe(200);
    const event = await created.json();
    expect(event).toMatchObject({ title: "Private cup", role: "owner" });
    expect((await call("/" + event.eventId, other.cookie)).status).toBe(404);
    const otherList = await call("", other.cookie);
    expect(await otherList.json()).toEqual({ canCreate: false, events: [] });
  } finally {
    await fixture.closeTestApp();
    if (!disposed) {
      journal.close();
      store.close();
    }
    removeOwnedFixtureDirectory(dir, root, "cee-site-opt-in-");
  }
  expect(disposed).toBe(true);
});
