import { CEEPrivateMatchLiveBroadcast } from "../src/application/CEEPrivateMatchLiveBroadcast";
import { createCEEProvisionedMatchTransport } from "../src/transport/routes/CEEProvisionedMatchTransport";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";
import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import type { CEEPrivateMatchProvisionRecord } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { ceeOrganizerMatchRoutes } from "../src/transport/routes/CEEOrganizerMatch";

test("provision allows designated host only, keeps applications private, and admits only sealed approved seats", async () => {
  const now = 1000;
  const records = new Map<string, CEEPrivateMatchProvisionRecord>();
  const service = new CEEPrivateMatchProvisionService({
    accounts: { currentUserId: async (headers) => headers.get("cookie") },
    store: {
      create: (entry) => {
        if (records.has(entry.matchId)) return false;
        records.set(entry.matchId, entry);
        return true;
      },
      read: (id) => records.get(id) ?? null,
      compareReplace: (id, expected, replacement) => {
        if (records.get(id)?.revision !== expected) return false;
        records.set(id, replacement);
        return true;
      },
    },
    mayCreate: (id) => id === "allowed-host",
    now: () => now,
  });
  const origin = "http://organizer.test";
  const app = new Elysia().use(ceeOrganizerMatchRoutes(service.access, service, origin));
  const base = `${origin}/api/cee/organizer-matches`;
  const post = (url: string, actor: string, value: unknown, source: string | null = origin) =>
    app.handle(
      new Request(url, {
        method: "POST",
        headers: {
          cookie: actor,
          ...(source ? { origin: source } : {}),
          "content-type": "application/json",
        },
        body: JSON.stringify(value),
      })
    );
  const get = (url: string, actor?: string) =>
    app.handle(new Request(url, { headers: actor ? { cookie: actor } : undefined }));
  const creation = {
    title: "Invited event",
    startAt: 0,
    endAt: 10_000,
    timeZone: "Asia/Shanghai",
    mode: "duel",
    seatLimit: 2,
  };
  expect((await post(base, "logged-in-admin", creation)).status).toBe(404);
  expect((await post(base, "allowed-host", creation, null)).status).toBe(404);
  expect((await post(base, "allowed-host", creation, "http://other.test")).status).toBe(404);
  expect((await post(base, "allowed-host", { ...creation, ownerUserId: "forged" })).status).toBe(
    404
  );
  expect((await post(base, "allowed-host", { ...creation, timeZone: "+08:00" })).status).toBe(404);
  expect(records.size).toBe(0);
  const created = await post(base, "allowed-host", creation);
  expect(created.status).toBe(200);
  const owner = await created.json();
  const match = `${base}/${owner.matchId}`;
  expect(owner).toMatchObject({
    revision: 0,
    sealed: false,
    applications: [],
    teamIds: ["team-1", "team-2"],
  });
  expect(owner).not.toHaveProperty("ownerUserId");
  expect(owner).not.toHaveProperty("roomId");
  expect((await get(match + "/application")).status).toBe(404);
  expect((await get(match + "/applications", "logged-in-admin")).status).toBe(404);

  const h = (user: string) => new Headers({ cookie: user });
  const one = await (await post(match + "/applications", "one", { label: "Seat One" })).json();
  const retried = await (
    await post(match + "/applications", "one", { label: "Different local draft" })
  ).json();
  expect(one.application).toEqual(retried.application);
  expect(one.application).toMatchObject({ label: "Seat One", status: "pending" });
  expect(one.application).not.toHaveProperty("seatId");
  expect(one).not.toHaveProperty("applications");
  expect(one).not.toHaveProperty("roomId");
  expect((await (await get(match + "/application", "another")).json()).application).toBeNull();
  expect(await service.entry.enter(h("one"), owner.matchId)).toBeNull();

  const two = await (await post(match + "/applications", "two", { label: "Seat Two" })).json();
  const approve = (id: string, teamId: string, revision: number, actor = "allowed-host") =>
    post(match + "/applications/review", actor, {
      applicationId: id,
      decision: "approve",
      teamId,
      expectedRevision: revision,
    });
  expect(
    (await approve(one.application.applicationId, "team-1", 2, "logged-in-admin")).status
  ).toBe(404);
  const approved = await (await approve(one.application.applicationId, "team-1", 2)).json();
  expect(approved.applications[0].status).toBe("approved");
  const originalSeat = approved.applications[0].seatId;
  expect(typeof originalSeat).toBe("string");
  expect(approved.applications[0]).not.toHaveProperty("userId");
  expect((await approve(one.application.applicationId, "team-1", 3)).status).toBe(404);
  expect(await service.entry.enter(h("one"), owner.matchId)).toBeNull();
  expect((await post(match + "/seal", "allowed-host", { expectedRevision: 3 })).status).toBe(404);
  expect((await approve(two.application.applicationId, "team-2", 3)).status).toBe(200);
  expect((await post(match + "/seal", "allowed-host", { expectedRevision: 4 })).status).toBe(200);
  expect(await service.entry.enter(h("one"), owner.matchId)).toMatchObject({
    role: "player",
    seatId: originalSeat,
  });
  expect(await service.entry.enter(h("another"), owner.matchId)).toBeNull();
});

test("official role requests use same scoped list; wrong actors, stale revision, and role tampering are denied", async () => {
  const records = new Map<string, CEEPrivateMatchProvisionRecord>();
  const service = new CEEPrivateMatchProvisionService({
    accounts: { currentUserId: async (headers) => headers.get("cookie") },
    store: {
      create: (entry) => {
        records.set(entry.matchId, entry);
        return true;
      },
      read: (id) => records.get(id) ?? null,
      compareReplace: (id, revision, next) => {
        if (records.get(id)?.revision !== revision) return false;
        records.set(id, next);
        return true;
      },
    },
    mayCreate: (id) => id === "owner",
    now: () => 1000,
  });
  const origin = "http://organizer.test";
  const app = new Elysia().use(ceeOrganizerMatchRoutes(service.access, service, origin));
  const base = `${origin}/api/cee/organizer-matches`;
  const post = (url: string, actor: string, value: unknown, source = origin) =>
    app.handle(
      new Request(url, {
        method: "POST",
        headers: { cookie: actor, origin: source, "content-type": "application/json" },
        body: JSON.stringify(value),
      })
    );
  const owner = await (
    await post(base, "owner", {
      title: "Private match",
      startAt: 0,
      endAt: 30_000,
      timeZone: "UTC",
      mode: "duel",
      seatLimit: 2,
    })
  ).json();
  const path = `${base}/${owner.matchId}`;
  expect(
    (await post(path + "/applications", "not-owner", { label: "Unknown", requestedRole: "owner" }))
      .status
  ).toBe(404);
  const referee = await (
    await post(path + "/applications", "ref", { label: "Ref", requestedRole: "referee" })
  ).json();
  const capture = await (
    await post(path + "/applications", "stream", { label: "Stream", requestedRole: "capture" })
  ).json();
  expect(referee.application).toMatchObject({ requestedRole: "referee", status: "pending" });
  expect(capture.application).toMatchObject({ requestedRole: "capture", status: "pending" });
  expect(capture).not.toHaveProperty("applications");
  const review = (
    applicationId: string,
    decision: string,
    expectedRevision: number,
    actor = "owner"
  ) => post(path + "/applications/review", actor, { applicationId, decision, expectedRevision });
  expect((await review(referee.application.applicationId, "approve", 2, "ref")).status).toBe(404);
  expect((await review(referee.application.applicationId, "approve", 1)).status).toBe(404);
  expect((await review(referee.application.applicationId, "approve", 2)).status).toBe(200);
  const requested = {
    applicationId: capture.application.applicationId,
    decision: "approve",
    expectedRevision: 3,
  };
  expect(
    (await post(path + "/applications/review", "owner", requested, "http://foreign.test")).status
  ).toBe(404);
  const approved = await (await review(capture.application.applicationId, "approve", 3)).json();
  expect(approved.applications[1]).toMatchObject({ requestedRole: "capture", status: "approved" });
  expect(approved.applications[1]).not.toHaveProperty("seatId");
  expect(approved.applications[1]).not.toHaveProperty("userId");
  expect(await service.entry.enter(new Headers({ cookie: "stream" }), owner.matchId)).toBeNull();
  const revoked = await review(capture.application.applicationId, "revoke", 4);
  expect(revoked.status).toBe(200);
  const own = await (
    await app.handle(
      new Request(path + "/application", {
        headers: { cookie: "stream" },
      })
    )
  ).json();
  expect(own.application.requestedRole).toBe("capture");
  expect(own.application.status).toBe("revoked");
  expect(own).not.toHaveProperty("applications");

  const role = await (
    await post(path + "/applications", "cast-active", {
      label: "Approved commentator",
      requestedRole: "capture",
    })
  ).json();
  expect((await review(role.application.applicationId, "approve", 6)).status).toBe(200);
  const a = await (await post(path + "/applications", "a", { label: "A" })).json();
  const b = await (await post(path + "/applications", "b", { label: "B" })).json();
  const assignPlayer = (applicationId: string, teamId: string, expectedRevision: number) =>
    post(path + "/applications/review", "owner", {
      applicationId,
      decision: "approve",
      teamId,
      expectedRevision,
    });
  expect((await assignPlayer(a.application.applicationId, "team-1", 9)).status).toBe(200);
  expect((await assignPlayer(b.application.applicationId, "team-2", 10)).status).toBe(200);
  expect((await post(path + "/seal", "owner", { expectedRevision: 11 })).status).toBe(200);

  const h = (cookie: string) => new Headers({ cookie });
  const runtime = service.createRuntime(owner.matchId, {
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0 },
    pauseOnDisconnect: true,
    pickAnswer: async () => character(1),
    getCharacter: async (id) => character(id),
    catalog: { version: "fixture", seriesKeyFor: () => "one" },
  });
  if (!runtime) throw new Error("Sealed match did not create runtime");
  expect(await service.entry.enter(h("ref"), owner.matchId)).toMatchObject({ role: "referee" });
  expect(await service.entry.enter(h("cast-active"), owner.matchId)).toBeNull();
  const broadcast = new CEEPrivateMatchLiveBroadcast({
    matchId: owner.matchId,
    runtime,
    access: service.access,
    approvedLabelsByPlayerId: new Map(),
    now: () => 1000,
  });
  let runtimeLoads = 0;
  const transport = createCEEProvisionedMatchTransport(service, {
    trustedOrigin: origin,
    findRuntime: (id) => {
      runtimeLoads++;
      return id === owner.matchId ? runtime : undefined;
    },
    findBroadcast: (id) => (id === owner.matchId ? broadcast : undefined),
    verifyAssignedCapture: async (requestHeaders, id) => {
      if (!(await service.canReadApprovedCapture(requestHeaders, id))) return null;
      const userId = await service.access.readSiteUser(requestHeaders);
      const assignmentGeneration = userId ? runtime.captureConnectionKey(userId) : null;
      return userId && assignmentGeneration != null
        ? { userId, assignmentGeneration, writerGeneration: 0, revision: 0 }
        : null;
    },
  });
  const live = `${origin}/api/cee/private-matches/${owner.matchId}`;
  const getLive = (suffix: string, cookie: string) =>
    transport.handle(new Request(live + suffix, { headers: h(cookie) }));
  const readOwn = (cookie: string) =>
    transport.handle(new Request(path + "/application", { headers: h(cookie) }));
  const casterBefore = await readOwn("cast-active");
  expect(casterBefore.headers.get("cache-control")).toBe("private, no-store");
  expect(await casterBefore.json()).toMatchObject({ canReadCapture: false });
  expect(await (await readOwn("ref")).json()).not.toHaveProperty("canReadCapture");
  expect(await (await readOwn("stream")).json()).not.toHaveProperty("canReadCapture");
  expect(runtimeLoads).toBe(0);
  const beforeAssignment = await getLive("/capture-readout", "cast-active");
  expect(beforeAssignment.status).toBe(404);
  expect(beforeAssignment.headers.get("cache-control")).toBe("private, no-store");
  expect(await runtime.configureCapture(h("owner"), "cast-active", false)).toMatchObject({
    assigned: true,
    armed: false,
  });
  const assigned = await (await readOwn("cast-active")).json();
  expect(assigned).toMatchObject({ canReadCapture: true });
  expect(assigned).not.toHaveProperty("writerGeneration");
  expect(assigned).not.toHaveProperty("userId");
  expect(runtimeLoads).toBe(0);
  expect(await runtime.configureCapture(h("owner"), null, false)).toMatchObject({
    assigned: false,
  });
  expect(await (await readOwn("cast-active")).json()).toMatchObject({ canReadCapture: false });
  expect(runtimeLoads).toBe(0);
  expect(await runtime.configureCapture(h("owner"), "cast-active", false)).toMatchObject({
    assigned: true,
    armed: false,
  });
  for (const cookie of ["a", "b"]) {
    const entry = await service.entry.enter(h(cookie), owner.matchId);
    if (entry?.role !== "player") throw new Error("Missing approved player seat");
    runtime.observePlayerPresence(entry.seatId, true);
  }
  const opened = await runtime.open(h("ref"));
  expect(opened).toMatchObject({ phase: "guessing", role: "referee" });
  expect(await runtime.guess(h("ref"), opened!.roundId!, 1)).toBeNull();
  expect(await runtime.resume(h("ref"))).toBeNull();
  const readout = await getLive("/capture-readout", "cast-active");
  expect(readout.status).toBe(200);
  expect(await readout.json()).not.toHaveProperty("releasedQuestion");
  expect((await getLive("/capture-readout", "stream")).status).toBe(404);
  expect((await getLive("/capture-readout", "ref")).status).toBe(404);
  expect((await getLive("/broadcast-readout", "cast-active")).status).toBe(404);
  const reveal = new Request(live + "/broadcast-release", {
    method: "POST",
    headers: { cookie: "ref", origin, "content-type": "application/json" },
    body: JSON.stringify({ expectedRevision: 1 }),
  });
  expect((await transport.handle(reveal)).status).toBe(404);
});
