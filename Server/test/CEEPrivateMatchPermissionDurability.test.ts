import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createCEEProvisionedMatchTransport } from "../src/transport/routes/CEEProvisionedMatchTransport";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { character } from "./CEENativeFixtures";

const trustedOrigin = "http://localhost";
const fixtureSession = (id?: string) => new Headers(id ? { "fixture-session": id } : {});

function createProvision(path: string) {
  const store = createCEEPrivateMatchProvisionStore(path);
  return {
    store,
    provision: new CEEPrivateMatchProvisionService({
      store,
      now: () => 10,
      accounts: { currentUserId: async (headers) => headers.get("fixture-session") },
      mayCreate: (id) => id === "organizer",
    }),
  };
}

async function setup(path: string) {
  const { store, provision } = createProvision(path);
  const owner = fixtureSession("organizer");
  try {
    const created = (await provision.create(owner, {
      title: "Capture access fixture",
      timeZone: "UTC",
      startAt: 20,
      endAt: 300_000,
      seatLimit: 2,
      mode: "duel",
    }))!;
    const add = async (
      user: string,
      requestedRole: "player" | "capture" | "referee",
      decision?: "approve" | "revoke",
      teamId?: string
    ) => {
      const applicant = (await provision.apply(fixtureSession(user), created.matchId, {
        label: user,
        requestedRole,
      }))!.application!;
      const review = async (status: "approve" | "revoke") => {
        const current = (await provision.readOwner(owner, created.matchId))!;
        return provision.review(owner, created.matchId, {
          expectedRevision: current.revision,
          applicationId: applicant.applicationId,
          decision: status,
          ...(teamId ? { teamId } : {}),
        });
      };
      if (decision) expect(await review("approve")).not.toBeNull();
      if (decision === "revoke") expect(await review("revoke")).not.toBeNull();
    };
    await add("left", "player", "approve", "team-1");
    await add("right", "player", "approve", "team-2");
    await add("former-capture", "capture", "revoke");
    await add("current-capture", "capture", "approve");
    await add("pending-capture", "capture");
    await add("referee", "referee", "approve");
    const current = (await provision.readOwner(owner, created.matchId))!;
    expect(await provision.seal(owner, created.matchId, current.revision)).not.toBeNull();
    return created.matchId;
  } finally {
    store.close();
  }
}

test("a re-opened sanctioned roster grants capture separately and denied reads do not start durable gameplay", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-permissions-"));
  const rosterPath = join(directory, "roster.sqlite");
  const matchId = await setup(rosterPath);
  const { store, provision } = createProvision(rosterPath);
  const journals = new CEEPrivateMatchRuntimeStore({
    path: join(directory, "game.sqlite"),
    create: true,
  });
  try {
    const reads = { runtime: 0, broadcast: 0, configure: 0 };
    const registry = new CEEPrivateMatchProvisionRegistry({
      provision,
      checkpointStore: journals,
      configure: () => {
        reads.configure++;
        return {
          now: () => 10,
          pauseOnDisconnect: true,
          settings: { ...createDefaultCEESettings(2026), timeLimit: 20 },
          catalog: { version: "synthetic-series", seriesKeyFor: () => undefined },
          pickAnswer: async () => character(1),
          getCharacter: async (id: number) => character(id),
        };
      },
      broadcast: () => ({ now: () => 10 }),
    });
    const transport = createCEEProvisionedMatchTransport(provision, {
      trustedOrigin,
      presence: true,
      verifyAssignedCapture: registry.verifyAssignedCapture,
      findRuntime: (id) => {
        reads.runtime++;
        return registry.findRuntime(id);
      },
      findBroadcast: (id) => {
        reads.broadcast++;
        return registry.findBroadcast(id);
      },
    });
    const permission = (id: string) =>
      provision.canReadApprovedCapture(fixtureSession(id), matchId);
    const read = (lane: "capture-readout" | "broadcast-readout", user?: string) =>
      transport.handle(
        new Request(trustedOrigin + "/api/cee/private-matches/" + matchId + "/" + lane, {
          headers: fixtureSession(user),
        })
      );
    const originalRoster = store.read(matchId);
    const producer = (id: string) => registry.verifyAssignedCapture(fixtureSession(id), matchId);
    expect(await permission("current-capture")).toBe(true);
    expect(await producer("current-capture")).toBeNull();
    expect(await producer("former-capture")).toBeNull();
    expect(await permission("former-capture")).toBe(false);
    expect(await permission("pending-capture")).toBe(false);
    expect(await permission("referee")).toBe(false);
    expect(await provision.entry.enter(fixtureSession("current-capture"), matchId)).toBeNull();
    for (const actor of [
      undefined,
      "outside",
      "former-capture",
      "pending-capture",
      "left",
      "referee",
    ]) {
      const denied = await read("capture-readout", actor);
      expect(denied.status).toBe(404);
      expect(denied.headers.get("cache-control")).toBe("private, no-store");
      expect(await denied.json()).toEqual({ error: "not_found" });
    }
    expect((await read("broadcast-readout", "current-capture")).status).toBe(404);
    expect(reads).toEqual({ runtime: 0, broadcast: 0, configure: 0 });
    expect(journals.read(matchId)).toBeNull();
    expect(store.read(matchId)).toEqual(originalRoster);

    // An explicit trusted activation, not a denied permission check, initializes the runtime.
    const runtime = registry.findRuntime(matchId)!;
    expect(runtime).toBeDefined();
    expect(await producer("current-capture")).toBeNull();
    const before = journals.read(matchId);
    expect(before).not.toBeNull();
    const unassigned = await read("capture-readout", "current-capture");
    expect(unassigned.status).toBe(404);
    expect(unassigned.headers.get("cache-control")).toBe("private, no-store");
    expect(await unassigned.json()).toEqual({ error: "not_found" });
    expect(reads).toEqual({ runtime: 0, broadcast: 0, configure: 1 });
    expect(journals.read(matchId)).toEqual(before);
    expect(store.read(matchId)).toEqual(originalRoster);
    expect(reads.configure).toBe(1);

    const owner = fixtureSession("organizer");
    const candidate = provision.captureCandidates(matchId)[0]!;
    const settings = (await runtime.readCaptureConfig(owner))!;
    expect(
      await runtime.configureCapture(
        owner,
        candidate.userId,
        true,
        settings.revision,
        candidate.key
      )
    ).toMatchObject({ assigned: true });
    const committed = journals.read(matchId)!;
    expect(await producer("current-capture")).toMatchObject({
      userId: candidate.userId,
      assignmentGeneration: 1,
      writerGeneration: committed.generation,
      revision: committed.revision,
    });
    expect(await producer("former-capture")).toBeNull();
    expect(await producer("pending-capture")).toBeNull();
    const approved = await read("capture-readout", "current-capture");
    expect(approved.status).toBe(200);
    const wire = await approved.json();
    expect(wire).toMatchObject({ matchId, scores: expect.any(Array) });
    expect(wire).not.toHaveProperty("revealableQuestionNumber");
    expect(journals.read(matchId)).toEqual(committed);
    expect(store.read(matchId)).toEqual(originalRoster);
    expect(registry.reload(matchId)).toBe(true);
    const restored = journals.read(matchId)!;
    expect(restored.generation).toBeGreaterThan(committed.generation);
    expect(await producer("current-capture")).toMatchObject({
      assignmentGeneration: 1,
      writerGeneration: restored.generation,
      revision: restored.revision,
    });
    expect(journals.read(matchId)).toEqual(restored);
  } finally {
    journals.close();
    store.close();
    rmSync(directory, { recursive: true });
  }
});
