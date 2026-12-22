import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

test("site organizer approval provisions one fixed private native roster across restart", async () => {
  let now = 50;
  const dir = mkdtempSync(join(tmpdir(), "cee-provision-service-"));
  const path = join(dir, "provision.sqlite");
  const original = createCEEPrivateMatchProvisionStore(path);
  const service = (store: ReturnType<typeof createCEEPrivateMatchProvisionStore>) =>
    new CEEPrivateMatchProvisionService({
      accounts: { currentUserId: async (headers) => headers.get("fixture-identity") },
      mayCreate: (id) => id === "verified-organizer" || id === "different-organizer",
      store,
      now: () => now,
    });
  const h = (id: string) => new Headers({ "fixture-identity": id });
  const seed = {
    title: "Private fixture",
    startAt: 100,
    endAt: 10_000,
    timeZone: "Asia/Shanghai",
    mode: "duel",
    seatLimit: 2,
  };
  const native = {
    settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false, maxAttempts: 1 },
    catalog: { version: "fiction-v1", seriesKeyFor: () => undefined },
    pickAnswer: async () => character(1),
    getCharacter: async (id: number) => character(id),
  };
  let savedId: string;
  let leftSeat: string;
  try {
    const app = service(original);
    expect(await app.create(h("unlisted"), seed)).toBeNull();
    expect(
      await app.create(h("verified-organizer"), { ...seed, timeZone: "GMT+08:00" })
    ).toBeNull();
    const created = (await app.create(h("verified-organizer"), seed))!;
    const second = (await app.create(h("different-organizer"), seed))!;
    savedId = created.matchId;
    expect(second.matchId).not.toBe(created.matchId);
    expect(created).toMatchObject({
      teamIds: ["team-1", "team-2"],
      revision: 0,
      sealed: false,
      applications: [],
    });
    expect(JSON.stringify(created)).not.toContain("verified-organizer");
    expect(await app.entry.enter(h("verified-organizer"), savedId)).toBeNull();
    expect(app.createRuntime(savedId, native)).toBeNull();
    expect(await app.seal(h("verified-organizer"), savedId, 0)).toBeNull();
    const left = (await app.apply(h("left-account"), savedId, { label: "Left" }))!;
    const right = (await app.apply(h("right-account"), savedId, { label: "Right" }))!;
    await app.apply(h("outsider"), savedId, { label: "Pending applicant" });
    expect(await app.apply(h("left-account"), savedId, { label: "Untrusted refresh" })).toEqual(
      left
    );
    expect(await app.readOwner(h("left-account"), savedId)).toBeNull();
    expect(await app.readOwner(h("different-organizer"), savedId)).toBeNull();
    expect(await app.readOwn(h("right-account"), savedId)).toMatchObject({
      application: right.application,
    });
    expect(JSON.stringify(await app.readOwn(h("right-account"), savedId))).not.toContain("Left");
    const owner = (await app.readOwner(h("verified-organizer"), savedId))!;
    const leftReview = {
      applicationId: left.application!.applicationId,
      decision: "approve",
      teamId: "team-1",
      expectedRevision: owner.revision,
    };
    expect(await app.review(h("different-organizer"), savedId, leftReview)).toBeNull();
    expect(
      await app.review(h("different-organizer"), second.matchId, {
        ...leftReview,
        expectedRevision: 0,
      })
    ).toBeNull();
    expect(
      await app.review(h("verified-organizer"), savedId, { ...leftReview, teamId: "team-999" })
    ).toBeNull();
    const assigned = (await app.review(h("verified-organizer"), savedId, leftReview))!;
    leftSeat = assigned.applications[0]!.seatId!;
    expect(await app.entry.enter(h("left-account"), savedId)).toBeNull();
    expect(
      await app.review(h("verified-organizer"), savedId, {
        applicationId: right.application!.applicationId,
        decision: "approve",
        teamId: "team-2",
        expectedRevision: owner.revision,
      })
    ).toBeNull();
    const full = (await app.review(h("verified-organizer"), savedId, {
      applicationId: right.application!.applicationId,
      decision: "approve",
      teamId: "team-2",
      expectedRevision: assigned.revision,
    }))!;
    expect(await app.seal(h("verified-organizer"), savedId, full.revision)).toMatchObject({
      sealed: true,
    });
  } finally {
    original.close();
  }
  const reopened = createCEEPrivateMatchProvisionStore(path);
  try {
    const app = service(reopened);
    expect(await app.entry.enter(h("outsider"), savedId)).toBeNull();
    expect(await app.entry.enter(h("different-organizer"), savedId)).toBeNull();
    const entry = await app.entry.enter(h("left-account"), savedId);
    expect(entry).toMatchObject({
      role: "player",
      seatId: leftSeat,
      teamId: "team-1",
      phase: "before",
    });
    expect(entry?.roomId).not.toBe(savedId);
    const runtime = app.createRuntime(savedId, native)!;
    expect(runtime).not.toBeNull();
    expect(await runtime.open(h("verified-organizer"))).toBeNull();
    now = 100;
    expect(await runtime.open(h("left-account"))).toBeNull();
    expect(await runtime.enter(h("outsider"))).toBeNull();
    const round = (await runtime.open(h("verified-organizer")))!.roundId!;
    expect((await runtime.guess(h("left-account"), round, 1))?.seatId).toBe(leftSeat);
    expect((await runtime.guess(h("right-account"), round, 1))?.duel?.scores).toEqual([3, 3]);
  } finally {
    reopened.close();
  }
});

test("self-requested staff stay least-privilege and revoked capture never binds to sealed runtime", async () => {
  let now = 50;
  const dir = mkdtempSync(join(tmpdir(), "cee-staff-service-"));
  const path = join(dir, "provision.sqlite");
  const db = createCEEPrivateMatchProvisionStore(path);
  const attach = (store: ReturnType<typeof createCEEPrivateMatchProvisionStore>) =>
    new CEEPrivateMatchProvisionService({
      accounts: { currentUserId: async (headers) => headers.get("fixture-identity") },
      mayCreate: (id) => id === "owner",
      store,
      now: () => now,
    });
  const h = (id: string) => new Headers({ "fixture-identity": id });
  let matchId: string;
  try {
    const app = attach(db);
    matchId = (await app.create(h("owner"), {
      title: "Staff fixture",
      timeZone: "Asia/Shanghai",
      startAt: 100,
      endAt: 20_000,
      seatLimit: 2,
      mode: "duel",
    }))!.matchId;
    const apply = (id: string, role: "player" | "referee" | "capture") =>
      app.apply(h(id), matchId, { label: `Public ${role}`, requestedRole: role });
    const a = (await apply("private-a", "player"))!.application!;
    const b = (await apply("private-b", "player"))!.application!;
    const referee = (await apply("private-ref", "referee"))!.application!;
    const revoked = (await apply("private-old-capture", "capture"))!.application!;
    const capture = (await apply("private-new-capture", "capture"))!.application!;
    expect(await apply("private-a", "referee")).toBeNull();
    expect(await apply("owner", "capture")).toBeNull();
    expect(await app.canReadApprovedCapture(h("private-new-capture"), matchId)).toBe(false);
    const review = async (
      applicationId: string,
      decision: "approve" | "reject" | "revoke",
      teamId?: string
    ) => {
      const view = (await app.readOwner(h("owner"), matchId))!;
      return app.review(h("owner"), matchId, {
        applicationId,
        expectedRevision: view.revision,
        decision,
        ...(teamId ? { teamId } : {}),
      });
    };
    expect(await review(referee.applicationId, "approve", "team-1")).toBeNull();
    expect(await review(referee.applicationId, "approve")).not.toBeNull();
    expect(await review(revoked.applicationId, "approve")).not.toBeNull();
    expect(await review(capture.applicationId, "approve")).toBeNull();
    expect(await review(revoked.applicationId, "revoke")).not.toBeNull();
    expect(await review(capture.applicationId, "approve")).not.toBeNull();
    expect(await review(a.applicationId, "approve", "team-1")).not.toBeNull();
    expect(await review(b.applicationId, "approve", "team-2")).not.toBeNull();
    expect(await review(a.applicationId, "revoke")).toBeNull();
    const current = (await app.readOwner(h("owner"), matchId))!;
    expect(JSON.stringify(current)).not.toContain("private-ref");
    expect(
      current.applications.find(({ applicationId }) => applicationId === capture.applicationId)
    ).toEqual({
      applicationId: capture.applicationId,
      label: "Public capture",
      status: "approved",
      requestedRole: "capture",
    });
    expect(await app.seal(h("owner"), matchId, current.revision)).toMatchObject({ sealed: true });
    expect(await review(referee.applicationId, "revoke")).toBeNull();
  } finally {
    db.close();
  }
  const reopened = createCEEPrivateMatchProvisionStore(path);
  try {
    const app = attach(reopened);
    expect(await app.entry.enter(h("private-ref"), matchId)).toMatchObject({ role: "referee" });
    expect(await app.entry.enter(h("private-new-capture"), matchId)).toBeNull();
    expect(await app.canReadApprovedCapture(h("private-new-capture"), matchId)).toBe(true);
    expect(await app.canReadApprovedCapture(h("private-old-capture"), matchId)).toBe(false);
    expect(await app.canReadApprovedCapture(h("private-ref"), matchId)).toBe(false);
    expect(app.captureCandidates(matchId)).toMatchObject([
      { userId: "private-new-capture", label: "Public capture" },
    ]);
    const runtime = app.createRuntime(matchId, {
      settings: { ...createDefaultCEESettings(2026), timeLimit: 0, syncMode: false },
      catalog: { version: "staff-v1", seriesKeyFor: () => undefined },
      pickAnswer: async () => character(1),
      getCharacter: async (id) => character(id),
      pauseOnDisconnect: true,
    })!;
    expect(await runtime.readDuelRules(h("private-ref"))).toBeNull();
    expect(
      await runtime.configureCapture(h("private-ref"), "private-new-capture", false)
    ).toBeNull();
    expect(await runtime.configureCapture(h("owner"), "private-old-capture", false)).toBeNull();
    expect(await runtime.configureCapture(h("owner"), "private-new-capture", false)).toMatchObject({
      assigned: true,
      armed: false,
    });
    expect(runtime.canConnectCapture("private-new-capture")).toBe(true);
    expect(await runtime.enter(h("private-new-capture"))).toBeNull();
    const a = (await app.entry.enter(h("private-a"), matchId))!;
    const b = (await app.entry.enter(h("private-b"), matchId))!;
    if (a.role !== "player" || b.role !== "player") throw new Error("Missing stable player seats");
    runtime.observePlayerPresence(a.seatId, true);
    runtime.observePlayerPresence(b.seatId, true);
    now = 100;
    const opened = (await runtime.open(h("private-ref")))!;
    expect(opened).toMatchObject({ role: "referee", phase: "guessing" });
    expect(await runtime.guess(h("private-ref"), opened.roundId!, 1)).toBeNull();
    runtime.observePlayerPresence(a.seatId, false);
    runtime.observePlayerPresence(a.seatId, true);
    expect((await runtime.enter(h("private-ref")))?.pause?.canResume).toBe(false);
    expect(await runtime.resume(h("private-ref"))).toBeNull();
    expect((await runtime.resume(h("owner")))?.pause?.state).toBe("resuming");
  } finally {
    reopened.close();
  }
});
