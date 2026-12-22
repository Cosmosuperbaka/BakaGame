import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionRegistry } from "../src/application/CEEPrivateMatchProvisionRegistry";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { CEEPrivateMatchRuntimeStore } from "../src/infrastructure/CEEPrivateMatchRuntimeStore";
import { createDefaultCEESettings } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";

test("capture permission uses only approved sealed actor and current committed assignment", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cee-capture-permission-"));
  const records = createCEEPrivateMatchProvisionStore(join(dir, "rosters.sqlite"));
  const journals = new CEEPrivateMatchRuntimeStore({
    path: join(dir, "matches.sqlite"),
    create: true,
  });
  let now = 50;
  let reads = 0;
  let configureCalls = 0;
  const wrapped = {
    read: (id: string) => {
      reads++;
      return journals.read(id);
    },
    initialize: journals.initialize.bind(journals),
    save: journals.save.bind(journals),
    rotate: journals.rotate.bind(journals),
  };
  const h = (id: string) => new Headers({ fixture: id });
  const owner = h("owner");
  try {
    const provision = new CEEPrivateMatchProvisionService({
      accounts: { currentUserId: async (headers) => headers.get("fixture") },
      store: records,
      mayCreate: (id) => id === "owner",
      now: () => now,
    });
    const registry = new CEEPrivateMatchProvisionRegistry({
      provision,
      checkpointStore: wrapped,
      configure: () => {
        configureCalls++;
        return {
          settings: { ...createDefaultCEESettings(2026), timeLimit: 0 },
          catalog: { version: "fixture", seriesKeyFor: () => undefined },
          pauseOnDisconnect: true,
          pickAnswer: async () => character(1),
          getCharacter: async (id: number) => character(id),
        };
      },
    });
    const created = (await provision.create(owner, {
      title: "Permission fixture",
      mode: "duel",
      seatLimit: 2,
      timeZone: "UTC",
      startAt: 100,
      endAt: 1_000,
    }))!;
    const matchId = created.matchId;
    const a = (await provision.apply(h("a"), matchId, { label: "A" }))!.application!;
    const b = (await provision.apply(h("b"), matchId, { label: "B" }))!.application!;
    const producer = (await provision.apply(h("producer"), matchId, {
      label: "Capture",
      requestedRole: "capture",
    }))!.application!;
    const declined = (await provision.apply(h("declined"), matchId, {
      label: "Not assigned",
      requestedRole: "capture",
    }))!.application!;
    const review = async (
      applicationId: string,
      decision: "approve" | "reject",
      teamId?: string
    ) => {
      const view = (await provision.readOwner(owner, matchId))!;
      return provision.review(owner, matchId, {
        applicationId,
        decision,
        expectedRevision: view.revision,
        ...(teamId ? { teamId } : {}),
      });
    };
    await review(a.applicationId, "approve", "team-1");
    await review(b.applicationId, "approve", "team-2");
    await review(producer.applicationId, "approve");
    const full = (await review(declined.applicationId, "reject"))!;
    expect(await registry.verifyAssignedCapture(h("producer"), matchId)).toBeNull();
    expect(reads).toBe(0);
    await provision.seal(owner, matchId, full.revision);
    for (const id of ["a", "declined", "owner", "outsider"])
      expect(await registry.verifyAssignedCapture(h(id), matchId)).toBeNull();
    expect(reads).toBe(0);
    expect(await registry.verifyAssignedCapture(h("producer"), matchId)).toBeNull();
    expect(reads).toBe(1);
    expect(configureCalls).toBe(0);
    expect(journals.read(matchId)).toBeNull();
    const runtime = registry.findRuntime(matchId)!;
    expect(await registry.verifyAssignedCapture(h("producer"), matchId)).toBeNull();
    const settings = (await runtime.readCaptureConfig(owner))!;
    expect(
      await runtime.configureCapture(
        owner,
        "producer",
        false,
        settings.revision,
        producer.applicationId
      )
    ).toMatchObject({
      assigned: true,
      armed: false,
    });
    const before = journals.read(matchId)!;
    expect(await registry.verifyAssignedCapture(h("producer"), matchId)).toEqual({
      userId: "producer",
      assignmentGeneration: 1,
      writerGeneration: before.generation,
      revision: before.revision,
    });
    expect(journals.read(matchId)).toEqual(before);
    expect(configureCalls).toBe(1);
    expect(await provision.canReadApprovedCapture(h("producer"), matchId)).toBe(true);
    expect(await runtime.configureCapture(owner, null, false, before.revision)).toMatchObject({
      assigned: false,
    });
    expect(await registry.verifyAssignedCapture(h("producer"), matchId)).toBeNull();
    const newCursor = (await runtime.readCaptureConfig(owner))!.revision;
    expect(
      await runtime.configureCapture(owner, "producer", false, newCursor, producer.applicationId)
    ).not.toBeNull();
    now = 1_000;
    const beforeExpired = reads;
    expect(await registry.verifyAssignedCapture(h("producer"), matchId)).toBeNull();
    expect(reads).toBe(beforeExpired);
  } finally {
    journals.close();
    records.close();
  }
});
