import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEEPrivateMatchProvisionService } from "../src/application/CEEPrivateMatchProvisionService";
import { createCEEPrivateMatchProvisionStore } from "../src/infrastructure/CEEPrivateMatchProvisionStore";
import { ceeOrganizerMatchRoutes } from "../src/transport/routes/CEEOrganizerMatch";

test("owner manages pre-seal named teams, same-seat assignments and a single durable clue policy", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cee-private-team-policy-"));
  const db = join(dir, "fixture.sqlite");
  const origin = "http://organizer.test";
  const build = () => {
    const store = createCEEPrivateMatchProvisionStore(db);
    const service = new CEEPrivateMatchProvisionService({
      store,
      accounts: { currentUserId: async (h) => h.get("cookie") },
      mayCreate: (id) => id === "owner",
      now: () => 1000,
    });
    const app = new Elysia().use(ceeOrganizerMatchRoutes(service.access, service, origin));
    const req = async (path: string, actor: string, data?: unknown, source = origin) => {
      const result = await app.handle(
        new Request(origin + "/api/cee/organizer-matches" + path, {
          method: data === undefined ? "GET" : "POST",
          headers: { cookie: actor, origin: source, "content-type": "application/json" },
          ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
        })
      );
      return { status: result.status, body: await result.json() };
    };
    return { store, service, req };
  };
  let lane = build();
  try {
    const h = "owner";
    const create = {
      title: "节庆小杯",
      timeZone: "UTC",
      mode: "teamQualifier",
      teamCount: 3,
      seatLimit: 4,
      startAt: 0,
      endAt: 10000,
    };
    for (const names of [
      ["Ａ", "a", "三"],
      ["初", "二", "初"],
      ["一", "二", "太".repeat(33)],
      ["一", "二", "空\n格"],
    ]) {
      expect((await lane.req("", h, { ...create, teamNames: names })).status).toBe(404);
    }
    expect((await lane.req("", h, { ...create, clueKeys: ["year", "year"] })).status).toBe(404);
    const first = await lane.req("", h, {
      ...create,
      teamNames: ["冬木", "星海", "花咲"],
      clueKeys: ["gender", "subjectTags"],
    });
    expect(first.status).toBe(200);
    const id = first.body.matchId,
      path = "/" + id;
    const titles = ["冬木新队", "星海", "花咲", "学园"];
    const teamEdit = { expectedRevision: 0, teamNames: titles };
    expect((await lane.req(path + "/teams", "other", teamEdit)).status).toBe(404);
    expect((await lane.req(path + "/teams", h, teamEdit, "http://elsewhere.invalid")).status).toBe(
      404
    );
    const teams = await lane.req(path + "/teams", h, teamEdit);
    expect(teams.status).toBe(200);
    expect(teams.body.teams.map((x: { label: string }) => x.label)).toEqual(titles);
    expect(teams.body.teamIds).toEqual(["team-1", "team-2", "team-3", "team-4"]);
    expect((await lane.req(path + "/teams", h, teamEdit)).status).toBe(404);
    expect(
      (await lane.req(path + "/teams", h, { expectedRevision: 1, teamNames: titles.slice(1) }))
        .status
    ).toBe(404);
    expect(
      (await lane.req(path + "/clues", "other", { expectedRevision: 1, clueKeys: [] })).status
    ).toBe(404);
    expect((await lane.req(path + "/clues", h, { expectedRevision: 0, clueKeys: [] })).status).toBe(
      404
    );
    expect(
      (await lane.req(path + "/clues", h, { expectedRevision: 1, clueKeys: ["answer"] })).status
    ).toBe(404);
    const empty = await lane.req(path + "/clues", h, { expectedRevision: 1, clueKeys: [] });
    expect(empty.body.clueKeys).toEqual([]);
    lane.store.close();
    lane = build();
    expect((await lane.req(path + "/applications", h)).body.clueKeys).toEqual([]);
    const updated = await lane.req(path + "/clues", h, {
      expectedRevision: 2,
      clueKeys: ["year", "characterTags"],
    });
    expect(updated.body.revision).toBe(3);
    let rev = 3,
      seat = "",
      firstApp = "";
    for (let i = 1; i <= 4; i++) {
      const row = await lane.req(path + "/applications", "p" + i, { label: "选手" + i });
      expect(row.status).toBe(200);
      rev++;
      expect(row.body).not.toHaveProperty("teams");
      const applicationId = row.body.application.applicationId;
      if (i === 1) firstApp = applicationId;
      const approved = await lane.req(path + "/applications/review", h, {
        expectedRevision: rev,
        decision: "approve",
        applicationId,
        teamId: "team-" + (i === 1 ? 2 : i),
      });
      expect(approved.status).toBe(200);
      rev++;
      if (i === 1) seat = approved.body.applications[0].seatId;
    }
    const assign = {
      expectedRevision: rev,
      decision: "assign",
      applicationId: firstApp,
      teamId: "team-1",
    };
    expect((await lane.req(path + "/applications/review", "other", assign)).status).toBe(404);
    expect((await lane.req(path + "/applications/review", h, assign)).status).toBe(200);
    rev++;
    expect((await lane.req(path + "/application", "p1")).body.application).toMatchObject({
      seatId: seat,
      teamId: "team-1",
      teamName: titles[0],
    });
    expect((await lane.req(path + "/seal", h, { expectedRevision: rev })).body.sealed).toBe(true);
    rev++;
    expect(
      (await lane.req(path + "/clues", h, { expectedRevision: rev, clueKeys: [] })).status
    ).toBe(404);
    expect(
      (await lane.req(path + "/teams", h, { expectedRevision: rev, teamNames: titles })).status
    ).toBe(404);
    expect(
      (
        await lane.req(path + "/applications/review", h, {
          ...assign,
          expectedRevision: rev,
          teamId: "team-2",
        })
      ).status
    ).toBe(404);
    lane.store.close();
    lane = build();
    expect([...lane.service.approvedTeamLabels(id).values()]).toEqual(titles);
    expect((await lane.req(path + "/application", "p1")).body.application.seatId).toBe(seat);
    expect((await lane.req(path + "/applications", h)).body.clueKeys).toEqual([
      "year",
      "characterTags",
    ]);
  } finally {
    lane.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("eight named teams occupy eight stable seats; twelve teams / seventy-two seats is the stored registration ceiling", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cee-teams-limit-"));
  const store = createCEEPrivateMatchProvisionStore(join(dir, "scope.sqlite"));
  const host = new Headers({ cookie: "organizer" }),
    user = (id: string) => new Headers({ cookie: id });
  const service = new CEEPrivateMatchProvisionService({
    store,
    accounts: { currentUserId: async (h) => h.get("cookie") },
    mayCreate: (id) => id === "organizer",
    now: () => 1,
  });
  const make = (n: number, seats: number) =>
    service.create(host, {
      title: "Team registration",
      mode: "teamQualifier",
      teamCount: n,
      teamNames: Array.from({ length: n }, (_, i) => "俱乐部 " + (i + 1)),
      seatLimit: seats,
      timeZone: "UTC",
      startAt: 0,
      endAt: 1000,
    });
  try {
    expect(await make(13, 72)).toBeNull();
    expect(await make(12, 11)).toBeNull();
    expect(await make(12, 73)).toBeNull();
    const largest = await make(12, 72);
    expect(largest?.teams).toHaveLength(12);
    expect(store.read(largest!.matchId)?.seatLimit).toBe(72);
    const event = await make(8, 10);
    expect(event?.teams).toHaveLength(8);
    const id = event!.matchId;
    let revision = event!.revision;
    let lastId = "";
    for (let i = 0; i < 10; i++) {
      const requested = await service.apply(user("entrant-" + i), id, { label: "选手 " + (i + 1) });
      revision++;
      const applicationId = requested!.application!.applicationId;
      const teamId = i < 7 ? "team-" + (i + 1) : "team-1";
      const result = await service.review(host, id, {
        decision: "approve",
        applicationId,
        teamId,
        expectedRevision: revision,
      });
      expect(result?.applications[i]).toMatchObject({ status: "approved", teamId });
      revision++;
      lastId = applicationId;
    }
    expect(await service.seal(host, id, revision)).toBeNull();
    const assigned = await service.review(host, id, {
      decision: "assign",
      applicationId: lastId,
      teamId: "team-8",
      expectedRevision: revision++,
    });
    expect(assigned?.applications.filter((a) => a.teamId === "team-1")).toHaveLength(3);
    expect((await service.seal(host, id, revision))?.sealed).toBe(true);
    expect(service.approvedTeamLabels(id).size).toBe(8);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
