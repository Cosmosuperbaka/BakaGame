import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
const h = (cookie: string) => new Headers({ cookie });
const owner = h("host"),
  other = h("other-host"),
  one = h("one"),
  two = h("two");
async function setup(
  run: (ctx: {
    service: CEEPrivateMatchProvisionService;
    db: ReturnType<typeof createCEEPrivateMatchProvisionStore>;
    file: string;
  }) => Promise<void>
) {
  const dir = mkdtempSync(join(tmpdir(), "cee-event-store-")),
    file = join(dir, "p.sqlite");
  const db = createCEEPrivateMatchProvisionStore(file);
  const service = new CEEPrivateMatchProvisionService({
    store: db,
    accounts: { currentUserId: async (a) => a.get("cookie") },
    mayCreate: (a) => a === "host" || a === "other-host",
    now: () => 100,
  });
  try {
    await run({ service, db, file });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
const config = { title: "决赛房", timeZone: "UTC", startAt: 0, endAt: 10000, mode: "duel" };

test("two events with the same title and two rooms have independent membership, frozen team snapshots and atomic insertion", async () => {
  await setup(async ({ db, service: s, file }) => {
    const create = { title: "春季杯", teamNames: ["冬木", "春樱", "夏夜"] };
    expect(await s.createEvent(one, create)).toBeNull();
    const e = (await s.createEvent(owner, create))!,
      otherEvent = (await s.createEvent(other, create))!;
    expect((await s.listEvents(one))?.events).toEqual([]);
    expect((await s.listEvents(owner))?.events.map((x) => x.eventId)).toEqual([e.eventId]);
    expect(await s.readEvent(other, e.eventId)).toBeNull();
    const first = (await s.applyEvent(one, e.eventId, { label: "甲" }))!,
      second = (await s.applyEvent(two, e.eventId, { label: "乙" }))!;
    const three = h("three"),
      third = (await s.applyEvent(three, e.eventId, { label: "丙" }))!;
    expect(first.teams).toEqual([]);
    expect(first.rooms).toEqual([]);
    expect(first.revision).toBeUndefined();
    const ids = [first.own!.applicationId, second.own!.applicationId, third.own!.applicationId];
    for (let i = 0; i < 3; i++)
      expect(
        (
          await s.reviewEvent(owner, e.eventId, {
            expectedRevision: i + 3,
            applicationId: ids[i],
            teamId: "team-" + (i + 1),
          })
        )?.revision
      ).toBe(i + 4);
    const a = {
      ...config,
      expectedRevision: 6,
      teamIds: ["team-1", "team-2"],
      applicationIds: ids.slice(0, 2),
      clueKeys: [],
    };
    const sql = new Database(file);
    try {
      const num = () =>
        sql
          .query<{ n: number }, []>("SELECT COUNT(*) AS n FROM cee_private_match_runtime_v1")
          .get()!.n;
      const before = num();
      sql.run(
        "CREATE TRIGGER fixture_receipt_failure BEFORE INSERT ON cee_private_match_runtime_v1 WHEN NEW.match_id GLOB '@cee:link:*' BEGIN SELECT RAISE(ABORT,'injected write failure'); END"
      );
      await expect(s.createEventRoom(owner, e.eventId, a)).rejects.toThrow();
      expect(num()).toBe(before);
      expect((await s.readEvent(owner, e.eventId))?.revision).toBe(6);
      sql.run("DROP TRIGGER fixture_receipt_failure");
    } finally {
      sql.close();
    }
    const opened = (await s.createEventRoom(owner, e.eventId, a))!,
      id = opened.rooms[0]!.matchId;
    expect(db.read(id)?.clueKeys).toEqual([]);
    expect(db.read(id)?.teamNames).toEqual(["冬木", "春樱"]);
    expect(await s.createEventRoom(owner, e.eventId, a)).toBeNull();
    expect((await s.readEvent(three, e.eventId))?.rooms).toEqual([]);
    expect(await s.eventForAuthorizedRoom(other, id)).toBeNull();
    expect(await s.readOwn(three, id)).toBeNull();
    expect(await s.apply(three, id, { label: "丙" })).toBeNull();
    expect((await s.readOwn(one, id))?.application?.status).toBe("approved");
    expect(await s.eventForAuthorizedRoom(three, id)).toBeNull();
    expect((await s.eventForAuthorizedRoom(one, id))?.eventId).toBe(e.eventId);
    expect(await s.entry.enter(three, id)).toBeNull();
    expect(await s.readEvent(one, otherEvent.eventId)).toBeNull();
    expect(
      (
        await s.updateEventTeams(owner, e.eventId, {
          expectedRevision: 7,
          teamNames: ["新冬木", "春樱", "夏夜"],
        })
      )?.revision
    ).toBe(8);
    expect(
      (
        await s.reviewEvent(owner, e.eventId, {
          expectedRevision: 8,
          applicationId: ids[0],
          teamId: "team-2",
        })
      )?.revision
    ).toBe(9);
    const final = (await s.createEventRoom(owner, e.eventId, {
      ...config,
      title: "下一场",
      expectedRevision: 9,
      teamIds: ["team-2", "team-3"],
      applicationIds: [ids[0], ids[2]],
    }))!;
    const id2 = final.rooms[1]!.matchId;
    expect(db.read(id2)?.teamNames).toEqual(["春樱", "夏夜"]);
    expect(db.read(id)?.teamNames).toEqual(["冬木", "春樱"]);
    const history = (await s.readEvent(one, e.eventId))!;
    expect(history.rooms).toHaveLength(2);
    expect(history.own?.teamId).toBe("team-2");
    expect(history.applications).toBeUndefined();
    expect((await s.readEvent(two, e.eventId))?.rooms.map((r) => r.matchId)).toEqual([id]);
    expect((await s.readEvent(three, e.eventId))?.rooms.map((r) => r.matchId)).toEqual([id2]);
    const again = createCEEPrivateMatchProvisionStore(file);
    try {
      expect(again.events?.linked(id2)).toBe(e.eventId);
      expect(again.read(id)?.applications[0]!.seatId).not.toBe(
        again.read(id2)?.applications[0]!.seatId
      );
    } finally {
      again.close();
    }
  });
});
test("legacy import leaves sealed room untouched and binds one immutable event link idempotently", async () => {
  await setup(async ({ db, service: s }) => {
    const old = (await s.create(owner, { ...config, seatLimit: 2 }))!,
      id = old.matchId;
    expect(await s.importExistingEvent(owner, id)).toBeNull();
    const a = (await s.apply(one, id, { label: "甲" }))!.application!,
      b = (await s.apply(two, id, { label: "乙" }))!.application!;
    expect(
      await s.review(owner, id, {
        applicationId: a.applicationId,
        decision: "approve",
        expectedRevision: 2,
        teamId: "team-1",
      })
    ).not.toBeNull();
    expect(
      await s.review(owner, id, {
        applicationId: b.applicationId,
        decision: "approve",
        expectedRevision: 3,
        teamId: "team-2",
      })
    ).not.toBeNull();
    expect(await s.seal(owner, id, 4)).not.toBeNull();
    const saved = db.read(id);
    expect(await s.importExistingEvent(other, id)).toBeNull();
    const event = (await s.importExistingEvent(owner, id))!;
    expect(event.rooms[0]?.matchId).toBe(id);
    expect((await s.importExistingEvent(owner, id))?.eventId).toBe(event.eventId);
    expect(db.read(id)).toEqual(saved);
    expect((await s.readEvent(one, event.eventId))?.rooms[0]?.matchId).toBe(id);
  });
});
