import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { WhoIsFakerService } from "../src/application/WhoIsFakerService";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { EventLogger } from "../src/infrastructure/EventLogger";
import { createAccountTestApp } from "./AccountFixtures";
import { createTestApp } from "./AppFixtures";

const origin = "http://localhost:5173";
const base = "/api/cee/organizer-matches";
const scheduledStart = 20_000;
const scheduledEnd = 40_000;
const creation = {
  title: "Private tournament enrollment",
  startAt: scheduledStart,
  endAt: scheduledEnd,
  timeZone: "Asia/Shanghai",
  mode: "duel",
  seatLimit: 2,
  teamNames: ["Ocean", "Mountain"],
  clueKeys: ["gender"],
};

type SiteApp = ReturnType<typeof createAccountTestApp>["app"];

function requester(app: SiteApp) {
  return (
    path: string,
    cookie?: string,
    body?: unknown,
    source: string | null = body === undefined ? null : origin
  ) =>
    app.handle(
      new Request("http://localhost" + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(source === null ? {} : { origin: source }),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    );
}

type Application = {
  applicationId: string;
  label: string;
  status: string;
  seatId?: string;
  teamId?: string;
};

type OwnerView = {
  matchId: string;
  revision: number;
  sealed: boolean;
  applications: Application[];
};

async function view<T>(response: Response): Promise<T> {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return (await response.json()) as T;
}

async function missing(response: Response): Promise<void> {
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ error: "not_found" });
}

async function signedIn(fixture: ReturnType<typeof createAccountTestApp>, qq: string) {
  const session = await fixture.signIn(qq);
  expect(session.response.status).toBe(200);
  expect(session.cookie).toContain("bakagame.session_token=");
  return session.cookie;
}

test("roster registration routes are absent from the ordinary site even with a valid owner session", async () => {
  const fixture = createAccountTestApp({ ownerQqNumber: "10001", adminQqNumbers: ["10001"] });
  const cookie = await signedIn(fixture, "10001");
  const request = requester(fixture.app);
  expect((await request(base, cookie, creation)).status).toBe(404);
  expect((await request(base + "/missing/applications", cookie)).status).toBe(404);
  expect((await request("/api/cee/private-matches/missing", cookie)).status).toBe(404);
  expect((await request("/health")).status).toBe(200);
});

test("explicit roster composition without site account authority fails closed", () => {
  const dir = mkdtempSync(join(tmpdir(), "bakagame-roster-no-account-"));
  chmodSync(dir, 0o700);
  const store = createCEEPrivateMatchProvisionStore(join(dir, "provision.sqlite"));
  const logger = new EventLogger();
  try {
    expect(() =>
      createTestApp({
        env: {
          clientUrl: origin,
          serverUrl: "http://localhost:4850",
          serverListenHost: "127.0.0.1",
          serverPort: 0,
          bangumiApiUrl: "https://api.bgm.tv",
          bangumiImageUrl: "",
        },
        logger,
        games: { faker: new WhoIsFakerService({ eventLogger: logger }) },
        privateTournament: { store, mayCreate: () => true, dispose: () => store.close() },
      })
    ).toThrow("Private tournaments require site accounts");
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("real account sessions create, approve, reassign, seal and reopen a SQLite-backed roster", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bakagame-roster-"));
  chmodSync(dir, 0o700);
  const path = join(dir, "provision.sqlite");
  const store = createCEEPrivateMatchProvisionStore(path);
  let now = 10_000;
  const allowed = new Set<string>();
  const fixture = createAccountTestApp({
    adminQqNumbers: ["20002"],
    privateTournament: {
      store,
      mayCreate: (id) => allowed.has(id),
      now: () => now,
      dispose: () => store.close(),
    },
  });
  let restored: ReturnType<typeof createTestApp> | undefined;
  try {
    const owner = await signedIn(fixture, "10001");
    const outsider = await signedIn(fixture, "20002");
    const alice = await signedIn(fixture, "30003");
    const bob = await signedIn(fixture, "40004");
    const rejected = await signedIn(fixture, "50005");
    const official = await signedIn(fixture, "60006");
    const revoked = await signedIn(fixture, "70007");
    const ownerId = await fixture.service.currentUserId(new Headers({ cookie: owner }));
    if (!ownerId) throw new Error("Missing signed-in organizer identity");
    allowed.add(ownerId);

    const request = requester(fixture.app);
    await missing(await request(base, undefined, creation));
    await missing(await request(base, "bakagame.session_token=forged", creation));
    await missing(await request(base, outsider, creation));
    await missing(await request(base, owner, creation, "https://foreign.invalid"));
    await missing(await request(base, owner, creation, null));
    await missing(await request(base, owner, { ...creation, ownerUserId: ownerId }));
    await missing(await request(base, owner, { ...creation, endAt: now }));
    await missing(await request(base, owner, { ...creation, teamCount: null }));
    await missing(await request(base, owner, { ...creation, title: "invalid\u0085label" }));
    await missing(await request(base, owner, { ...creation, teamNames: ["same", "same"] }));

    // Team naming and clue policy remain editable until the schedule closes.
    const draft = await view<OwnerView>(
      await request(base, owner, {
        ...creation,
        endAt: now + 1,
        startAt: now,
        title: "Soon closed",
      })
    );
    const draftPath = base + "/" + draft.matchId;
    await missing(
      await request(draftPath + "/teams", outsider, { expectedRevision: 0, teamNames: ["A", "B"] })
    );
    await missing(
      await request(draftPath + "/teams", owner, { expectedRevision: 0, teamNames: ["A", "A"] })
    );
    expect(
      await view(
        await request(draftPath + "/teams", owner, { expectedRevision: 0, teamNames: ["A", "B"] })
      )
    ).toMatchObject({
      revision: 1,
      teams: [
        { id: "team-1", label: "A" },
        { id: "team-2", label: "B" },
      ],
    });
    await missing(
      await request(draftPath + "/clues", owner, { expectedRevision: 0, clueKeys: ["year"] })
    );
    await missing(
      await request(draftPath + "/clues", owner, { expectedRevision: 1, clueKeys: ["unknown"] })
    );
    expect(
      await view(
        await request(draftPath + "/clues", owner, { expectedRevision: 1, clueKeys: ["year"] })
      )
    ).toMatchObject({
      revision: 2,
      clueKeys: ["year"],
    });
    now++;
    expect(await view(await request(draftPath + "/application", alice))).toMatchObject({
      accepting: false,
      application: null,
    });
    await missing(await request(draftPath + "/applications", alice, { label: "Late player" }));
    await missing(
      await request(draftPath + "/teams", owner, { expectedRevision: 2, teamNames: ["X", "Y"] })
    );
    await missing(
      await request(draftPath + "/clues", owner, { expectedRevision: 2, clueKeys: ["gender"] })
    );
    await missing(await request(draftPath + "/seal", owner, { expectedRevision: 2 }));

    // A valid-looking payload may not bypass the bounded body or content-type checks.
    for (const [body, contentType] of [
      [JSON.stringify(creation) + " ".repeat(4096), "application/json"],
      ["{", "application/json"],
      [JSON.stringify(creation), "text/plain"],
    ] as const) {
      await missing(
        await fixture.app.handle(
          new Request("http://localhost" + base, {
            method: "POST",
            headers: { cookie: owner, origin, "content-type": contentType },
            body,
          })
        )
      );
    }

    const initial = await view<OwnerView>(await request(base, owner, creation));
    expect(initial).toMatchObject({
      revision: 0,
      sealed: false,
      applications: [],
      teams: [
        { id: "team-1", label: "Ocean" },
        { id: "team-2", label: "Mountain" },
      ],
      clueKeys: ["gender"],
    });
    expect(initial).not.toHaveProperty("ownerUserId");
    expect(initial).not.toHaveProperty("roomId");
    const match = base + "/" + initial.matchId;
    const entry = "/api/cee/private-matches/" + initial.matchId;
    await missing(await request(match + "/applications", outsider));
    await missing(await request(match + "/application", undefined));
    await missing(await request(entry, owner));

    type Own = { accepting: boolean; application: Application };
    const apply = (cookie: string, label: string, requestedRole?: string) =>
      request(match + "/applications", cookie, {
        label,
        ...(requestedRole === undefined ? {} : { requestedRole }),
      });
    const a = await view<Own>(await apply(alice, "Alice"));
    expect(a.application).toMatchObject({ label: "Alice", status: "pending" });
    expect(a.application).not.toHaveProperty("userId");
    expect(a.application).not.toHaveProperty("seatId");
    expect(a).not.toHaveProperty("applications");
    expect(a).not.toHaveProperty("roomId");
    expect(await view<Own>(await apply(alice, "Retry"))).toEqual(a);
    await missing(await apply(alice, "Alice", "referee"));
    await missing(await apply(owner, "Owner"));
    const b = await view<Own>(await apply(bob, "Bob"));
    const denied = await view<Own>(await apply(rejected, "Rejected"));
    const ref = await view<Own>(await apply(official, "Referee", "referee"));
    const removed = await view<Own>(await apply(revoked, "Revoked referee", "referee"));
    await missing(await apply(outsider, "Fake owner", "owner"));
    expect((await view<OwnerView>(await request(match + "/applications", owner))).revision).toBe(5);
    await missing(await request(entry, alice));

    const review = (
      applicationId: string,
      decision: string,
      expectedRevision: number,
      teamId?: string,
      cookie = owner
    ) =>
      request(match + "/applications/review", cookie, {
        applicationId,
        decision,
        expectedRevision,
        ...(teamId === undefined ? {} : { teamId }),
      });

    await missing(await review(a.application.applicationId, "approve", 5, "team-1", outsider));
    await missing(await review(a.application.applicationId, "approve", 4, "team-1"));
    await missing(await review(a.application.applicationId, "approve", 5, "team-99"));
    await missing(await review(a.application.applicationId, "reject", 5, "team-1"));
    const race = await Promise.all([
      review(a.application.applicationId, "approve", 5, "team-1"),
      review(b.application.applicationId, "approve", 5, "team-1"),
    ]);
    expect(race.map((response) => response.status).sort()).toEqual([200, 404]);
    const first = await view<OwnerView>(race.find((response) => response.ok)!);
    const pending = first.applications.find((application) =>
      application.label === "Alice" || application.label === "Bob"
        ? application.status === "pending"
        : false
    )!;
    const second = await view<OwnerView>(
      await review(pending.applicationId, "approve", 6, "team-1")
    );
    const originalSeat = second.applications.find(
      (application) => application.applicationId === a.application.applicationId
    )?.seatId;
    expect(originalSeat).toBeDefined();
    await missing(await request(match + "/seal", owner, { expectedRevision: 7 }));
    const reassigned = await view<OwnerView>(
      await review(a.application.applicationId, "assign", 7, "team-2")
    );
    expect(
      reassigned.applications.find(
        (application) => application.applicationId === a.application.applicationId
      )
    ).toMatchObject({
      status: "approved",
      seatId: originalSeat,
      teamId: "team-2",
    });
    expect(
      reassigned.applications.every((application) => !Object.hasOwn(application, "userId"))
    ).toBe(true);
    await missing(await review(b.application.applicationId, "revoke", 8));

    await view(await review(denied.application.applicationId, "reject", 8));
    await view(await review(ref.application.applicationId, "approve", 9));
    await view(await review(removed.application.applicationId, "approve", 10));
    await view(await review(removed.application.applicationId, "revoke", 11));
    await missing(await request(entry, alice));
    await missing(await request(match + "/seal", owner, { expectedRevision: 11 }));
    const sealed = await view<OwnerView>(
      await request(match + "/seal", owner, { expectedRevision: 12 })
    );
    expect(sealed).toMatchObject({ revision: 13, sealed: true });
    await missing(await review(a.application.applicationId, "assign", 13, "team-1"));
    await missing(
      await request(match + "/teams", owner, { expectedRevision: 13, teamNames: ["A", "B"] })
    );
    await missing(
      await request(match + "/clues", owner, { expectedRevision: 13, clueKeys: ["year"] })
    );
    await missing(await apply(outsider, "Late"));
    expect((await view<Own>(await request(match + "/application", alice))).accepting).toBe(false);
    expect(
      (await view<Own>(await request(match + "/application", alice))).application
    ).toMatchObject({ teamName: "Mountain", seatId: originalSeat });
    for (const cookie of [outsider, rejected, revoked]) await missing(await request(entry, cookie));
    expect(await view(await request(entry, owner))).toMatchObject({
      role: "owner",
      phase: "before",
    });
    expect(await view(await request(entry, official))).toMatchObject({
      role: "referee",
      phase: "before",
    });
    const playerEntry = await view(await request(entry, alice));
    expect(playerEntry).toMatchObject({
      role: "player",
      phase: "before",
      seatId: originalSeat,
      teamId: "team-2",
    });
    expect(playerEntry).not.toHaveProperty("userId");
    now = scheduledStart;
    expect(await view(await request(entry, alice))).toMatchObject({ phase: "open" });
    now = scheduledEnd;
    expect(await view(await request(entry, alice))).toMatchObject({ phase: "archive" });
    // No game transport exists in this signup-only slice.
    expect((await request(entry + "/broadcast-readout", owner)).status).toBe(404);

    await fixture.dispose();
    const reopened = createCEEPrivateMatchProvisionStore(path);
    const logger = new EventLogger(() => {});
    restored = createTestApp({
      env: {
        clientUrl: origin,
        serverUrl: "http://localhost:4850",
        serverListenHost: "127.0.0.1",
        serverPort: 0,
        bangumiApiUrl: "https://api.bgm.tv",
        bangumiImageUrl: "",
      },
      logger,
      games: { faker: new WhoIsFakerService({ eventLogger: logger }) },
      account: {
        auth: fixture.auth,
        service: fixture.service,
        userData: fixture.userData,
        admin: fixture.admin,
        visits: fixture.visits,
        ready: Promise.resolve(),
      },
      privateTournament: {
        store: reopened,
        mayCreate: () => false,
        now: () => now,
        dispose: () => reopened.close(),
      },
    });
    const afterRestart = requester(restored.app);
    expect(await view(await afterRestart(match + "/applications", owner))).toEqual(sealed);
    expect(await view(await afterRestart(entry, alice))).toMatchObject({
      phase: "archive",
      role: "player",
      seatId: originalSeat,
      teamId: "team-2",
    });
    await missing(await afterRestart(entry, outsider));
    await missing(await afterRestart(base, owner, creation));
    await missing(await afterRestart(match + "/seal", owner, { expectedRevision: 13 }));
  } finally {
    await restored?.dispose();
    await fixture.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
