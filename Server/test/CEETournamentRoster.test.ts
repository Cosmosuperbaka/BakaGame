import { describe, expect, test } from "bun:test";
import {
  arrangeCEETournamentMatches,
  freezeCEETournamentMatch,
} from "../src/domain/tournament/CEETournamentArrangement";
import { changeCEETournamentStages } from "../src/domain/tournament/CEETournamentDirectory";
import {
  ceeTournamentRoster,
  type CEETournamentRecord,
} from "../src/domain/tournament/CEETournamentRecord";
import {
  applyToCEETournament,
  changeCEETournamentMember,
  changeCEETournamentTeams,
  createCEETournamentInvites,
  fillCEETournamentRoster,
  joinCEETournament,
  linkCEETournamentMember,
  removeCEETournamentMember,
  requireCEETournamentInvite,
  revokeCEETournamentInvites,
  transferCEETournament,
  withdrawFromCEETournament,
} from "../src/domain/tournament/CEETournamentRoster";
import {
  CEE_TOURNAMENT_LIMITS,
  type CEETournamentGrant,
  type CEETournamentInfo,
} from "../src/shared/CEETournament";
import {
  ANY_CREW,
  HOUR,
  TOURNAMENT_NOW as NOW,
  matchDraft,
  nodeContest,
  tournamentRecord,
  tournamentWithTeams,
  withPlayers,
} from "./support/CEETournamentRecords";
import { seedsOf, stageOf } from "./support/CEETournamentSimulator";
import { codeOf } from "./support/CodeOf";

const registering = (
  mode: CEETournamentInfo["registration"]["mode"],
  approval = false
): CEETournamentRecord => tournamentRecord({ registration: { mode, until: null, approval } });
const apply = (record: CEETournamentRecord, name: string, label = name, now = NOW) =>
  applyToCEETournament(record, { accountId: name, label, teamWish: null }, now, () => name);
const memberOf = (record: CEETournamentRecord, id: string) =>
  record.members.find((member) => member.id === id);
const PLAYER: CEETournamentGrant = { staff: [], player: true, teamId: null };
const REFEREE: CEETournamentGrant = { staff: ["referee"], player: false, teamId: null };
const change = (
  record: CEETournamentRecord,
  id: string,
  patch: Partial<Parameters<typeof changeCEETournamentMember>[1]>,
  rebind: Parameters<typeof changeCEETournamentMember>[2] = null
) => {
  const { label, staff, teamId } = memberOf(record, id)!;
  return changeCEETournamentMember(
    record,
    { memberId: id, label, staff, player: "approved", teamId, ...patch },
    rebind
  );
};
/** 两队打一场，已经开打。 */
const started = () => {
  let record = tournamentWithTeams(3);
  record = changeCEETournamentStages(record, record.revision, [
    stageOf("a", "single", [seedsOf(["team1", "team2"])]),
  ]);
  record = arrangeCEETournamentMatches(
    record,
    [{ match: matchDraft(nodeContest("a-u1-0")), crew: ANY_CREW }],
    NOW,
    () => "m1"
  );
  return freezeCEETournamentMatch(record, "m1");
};

describe("公开报名", () => {
  test("要审核时先等着，不审核直接通过；内容没变的重复提交不产生变化", () => {
    const direct = apply(registering("open"), "ann");
    expect(memberOf(direct, "ann")).toMatchObject({ player: "approved", accountId: "ann" });
    expect(apply(direct, "ann")).toBe(direct);
    expect(codeOf(() => apply(direct, "ann", "安"))).toBe("TOURNAMENT_ALREADY_JOINED");
    const pending = apply(registering("open", true), "ann");
    expect(memberOf(pending, "ann")!.player).toBe("pending");
    expect(memberOf(apply(pending, "ann", "安"), "ann")!.label).toBe("安");
    const rejected = change(pending, "ann", { player: "rejected" });
    expect(codeOf(() => apply(rejected, "ann"))).toBe("TOURNAMENT_REJECTED");
  });

  test("仅邀请与不收报名时不能自己报，截止之后也不能；选手之间不能重名", () => {
    expect(codeOf(() => apply(registering("invite"), "ann"))).toBe("TOURNAMENT_INVITE_REQUIRED");
    expect(codeOf(() => apply(registering("closed"), "ann"))).toBe("TOURNAMENT_APPLY_CLOSED");
    const until = tournamentRecord({
      registration: { mode: "open", until: NOW + HOUR, approval: false },
    });
    expect(codeOf(() => apply(until, "ann", "ann", NOW + HOUR))).toBe("TOURNAMENT_APPLY_CLOSED");
    expect(codeOf(() => apply(apply(registering("open"), "ann"), "bob", "ＡＮＮ"))).toBe(
      "NAME_TAKEN"
    );
  });

  test("创建者与工作人员也能报名当选手，退出后仍留在名单上", () => {
    const record = applyToCEETournament(
      registering("open"),
      { accountId: "owner", label: "老板", teamWish: null },
      NOW,
      () => "unused"
    );
    expect(memberOf(record, "host")).toMatchObject({
      player: "approved",
      staff: ["referee", "director"],
    });
    const left = withdrawFromCEETournament(record, "owner");
    expect(memberOf(left, "host")).toMatchObject({
      player: "none",
      staff: ["referee", "director"],
    });
    expect(
      memberOf(withdrawFromCEETournament(apply(registering("open"), "ann"), "ann"), "ann")
    ).toBeUndefined();
  });

  test("名单满了先让出被拒绝的一份", () => {
    const { members: limit } = CEE_TOURNAMENT_LIMITS;
    const ids = Array.from({ length: limit - 1 }, (_, index) => `p${index}`);
    const full = withPlayers(registering("open"), ids);
    expect(codeOf(() => apply(full, "ann"))).toBe("TOURNAMENT_FULL");
    const joined = apply(change(full, "p3", { player: "rejected" }), "ann");
    expect(joined.members).toHaveLength(limit);
    expect(memberOf(joined, "p3")).toBeUndefined();
  });
});

describe("邀请码", () => {
  const join = (record: CEETournamentRecord, name: string, code = "CODE") =>
    joinCEETournament(record, { accountId: name, code, label: name }, NOW, () => name);
  const invited = (grant: CEETournamentGrant, mode: "open" | "invite" | "closed" = "invite") =>
    createCEETournamentInvites(registering(mode), grant, ["CODE", "SPARE"]);

  test("每个码只能用一次，用过之后直接通过、不再审核", () => {
    const joined = join(invited(PLAYER), "ann");
    expect(memberOf(joined, "ann")!.player).toBe("approved");
    expect(joined.invites).toMatchObject([
      { code: "CODE", memberId: "ann" },
      { code: "SPARE", memberId: null },
    ]);
    expect(codeOf(() => join(joined, "bob"))).toBe("INVITE_USED");
    expect(codeOf(() => join(joined, "bob", "NOPE"))).toBe("INVITE_NOT_FOUND");
    // 打开链接时先问一次，说法与兑换时一样。
    const check = (code: string) => () => requireCEETournamentInvite(joined, code, NOW);
    expect(check("SPARE")().grant).toEqual(PLAYER);
    expect(codeOf(check("CODE"))).toBe("INVITE_USED");
    expect(codeOf(check("NOPE"))).toBe("INVITE_NOT_FOUND");
    // 已经在名单里、什么都没多得的人不会白白用掉一个码。
    expect(codeOf(() => join(joined, "ann", "SPARE"))).toBe("TOURNAMENT_ALREADY_JOINED");
  });

  test("用过的码在这个人离开之后也不能再用；没用过的可以撤销", () => {
    const joined = join(invited(PLAYER), "ann");
    const left = removeCEETournamentMember(joined, "ann");
    expect(codeOf(() => join(left, "bob"))).toBe("INVITE_NOT_FOUND");
    const revoked = revokeCEETournamentInvites(joined, ["CODE", "SPARE"]);
    expect(revoked.invites.map((invite) => invite.code)).toEqual(["CODE"]);
  });

  test("工作人员的码在不收报名时照样能用，选手的不行；身份只加不减", () => {
    expect(codeOf(() => invited(PLAYER, "closed"))).toBe("TOURNAMENT_APPLY_CLOSED");
    expect(memberOf(join(invited(REFEREE, "closed"), "ann"), "ann")).toMatchObject({
      staff: ["referee"],
      player: "none",
    });
    const both = join(
      apply(createCEETournamentInvites(registering("open"), REFEREE, ["CODE"]), "ann"),
      "ann"
    );
    expect(memberOf(both, "ann")).toMatchObject({ staff: ["referee"], player: "approved" });
    expect(codeOf(() => invited({ ...PLAYER, player: false }))).toBe("INVALID_INVITE");
  });
});

describe("预填名单", () => {
  const row = (qqNumber: string, accountId: string | null, grant = PLAYER, label = qqNumber) => ({
    qqNumber,
    accountId,
    label,
    grant,
  });
  const fill = (record: CEETournamentRecord, ...rows: ReturnType<typeof row>[]) => {
    let next = record.members.length;
    return fillCEETournamentRoster(record, rows, () => `m${next++}`);
  };

  test("没注册的先留 QQ 号，登录后对上账号并去掉号码；同一个人不会填出两行", () => {
    const record = fill(registering("closed"), row("10001", null), row("10002", "bob"));
    expect(record.members.slice(1)).toMatchObject([
      { id: "m1", accountId: null, qqNumber: "10001", player: "approved" },
      { id: "m2", accountId: "bob", qqNumber: null },
    ]);
    // 这时 10001 已经注册，但还没打开过赛事：再填一次要认出是同一个人。
    const again = fill(record, row("10001", "ann", REFEREE, "安"));
    expect(again.members).toHaveLength(3);
    expect(memberOf(again, "m1")).toMatchObject({
      accountId: "ann",
      qqNumber: null,
      label: "安",
      staff: ["referee"],
      player: "approved",
    });
    const linked = linkCEETournamentMember(record, { accountId: "ann", qqNumber: "10001" });
    expect(memberOf(linked, "m1")).toMatchObject({ accountId: "ann", qqNumber: null });
    expect(linkCEETournamentMember(linked, { accountId: "ann", qqNumber: "10001" })).toBe(linked);
  });

  test("填错了号可以改绑，但不能绑成名单上的别人，也不能换掉创建者", () => {
    const record = fill(registering("closed"), row("10001", null), row("10002", "bob"));
    const rebound = change(record, "m1", {}, { qqNumber: "10009", accountId: null });
    expect(memberOf(rebound, "m1")!.qqNumber).toBe("10009");
    const bob = { qqNumber: "10002", accountId: "bob" };
    expect(codeOf(() => change(record, "m1", {}, bob))).toBe("MEMBER_EXISTS");
    expect(codeOf(() => change(record, "host", { player: "none" }, bob))).toBe("FORBIDDEN");
    const seated = started();
    expect(codeOf(() => change(seated, "team1-1", {}, bob))).toBe("TOURNAMENT_MEMBER_SEATED");
  });
});

describe("换创建者", () => {
  const owner = { accountId: "new-owner", qqNumber: "30001", name: "新主办" };
  const transfer = (record: CEETournamentRecord) =>
    transferCEETournament(record, owner, () => "added");

  test("不在名单上的补一行，带上裁判与导播身份；原来的创建者留在名单上，可以移出了", () => {
    const record = transfer(tournamentRecord());
    expect(record.ownerAccountId).toBe("new-owner");
    expect(memberOf(record, "added")).toMatchObject({
      accountId: "new-owner",
      qqNumber: null,
      label: "新主办",
      staff: ["referee", "director"],
      player: "none",
    });
    expect(memberOf(record, "host")!.staff).toEqual(["referee", "director"]);
    expect(removeCEETournamentMember(record, "host").members.map(({ id }) => id)).toEqual([
      "added",
    ]);
    expect(codeOf(() => removeCEETournamentMember(record, "added"))).not.toBeNull();
  });

  test("已经是选手、或只按 QQ 号预填过的，在原来那一行上接手，名字不变", () => {
    const seat = (accountId: string | null) =>
      fillCEETournamentRoster(
        tournamentRecord(),
        [
          {
            qqNumber: owner.qqNumber,
            accountId,
            label: "老选手",
            grant: { staff: ["admin"], player: true, teamId: null },
          },
        ],
        () => "known"
      );
    for (const accountId of ["new-owner", null]) {
      const record = transfer(seat(accountId));
      expect(record.members).toHaveLength(2);
      expect(memberOf(record, "known")).toMatchObject({
        accountId: "new-owner",
        qqNumber: null,
        label: "老选手",
        staff: ["admin", "referee", "director"],
        player: "approved",
      });
      expect(transfer(record)).toBe(record);
    }
  });
});

describe("分队、身份与离开", () => {
  test("上过场的人不能移出名单，但可以换队，好让先打个人赛再组队", () => {
    const record = started();
    expect(codeOf(() => removeCEETournamentMember(record, "team1-1"))).toBe(
      "TOURNAMENT_MEMBER_SEATED"
    );
    expect(codeOf(() => change(record, "team1-1", { player: "rejected", teamId: null }))).toBe(
      "TOURNAMENT_MEMBER_SEATED"
    );
    const moved = change(record, "team1-1", { teamId: "team3" });
    expect(ceeTournamentRoster(moved, "team3").map((member) => member.id)).toEqual([
      "team1-1",
      "team3-1",
    ]);
    expect(moved.matches[0]!.frozen!.seats[0]).toMatchObject({
      memberId: "team1-1",
      entrantId: "team1",
    });
  });

  test("还没排赛的阶段随人离开更新种子，排过赛的不让走", () => {
    const solo = (record: CEETournamentRecord) =>
      changeCEETournamentStages(record, record.revision, [
        stageOf("a", "single", [seedsOf(["ann", "bob", "cat"])], {}, { unit: "solo" }),
      ]);
    const record = solo(withPlayers(registering("open"), ["ann", "bob", "cat"]));
    expect(removeCEETournamentMember(record, "bob").stages[0]!.entries).toEqual([
      { kind: "seeds", count: 3, entrantIds: ["ann", "cat"] },
    ]);
    const arranged = arrangeCEETournamentMatches(
      record,
      [{ match: matchDraft(nodeContest("a-u1-1")), crew: ANY_CREW }],
      NOW,
      () => "m1"
    );
    expect(codeOf(() => removeCEETournamentMember(arranged, "ann"))).toBe("ENTRANT_IN_USE");
  });

  test("收回裁判身份的人同时从没结束的对局上撤下，指定的都走了就改回都可以", () => {
    const crew = { ...ANY_CREW, refereeIds: ["host", "team3-1"] };
    let record = change(tournamentWithTeams(3), "team3-1", { staff: ["referee"] });
    record = changeCEETournamentStages(record, record.revision, [
      stageOf("a", "single", [seedsOf(["team1", "team2"])]),
    ]);
    record = arrangeCEETournamentMatches(
      record,
      [{ match: matchDraft(nodeContest("a-u1-0")), crew }],
      NOW,
      () => "m1"
    );
    const refereesOf = (current: CEETournamentRecord) => current.matches[0]!.crew.refereeIds;
    const demoted = change(record, "team3-1", { staff: [] });
    expect(refereesOf(demoted)).toEqual(["host"]);
    expect(refereesOf(change(demoted, "host", { staff: [], player: "none" }))).toBeNull();
  });

  test("队伍表：改名、增删，删掉的队伍不再占着选手、种子与邀请码；排过赛的不能删", () => {
    const teams = (record: CEETournamentRecord, rows: Array<{ id: string | null; name: string }>) =>
      changeCEETournamentTeams(record, record.revision, rows, () => "fresh");
    let record = tournamentWithTeams(3);
    record = createCEETournamentInvites(record, { ...PLAYER, teamId: "team3" }, ["CODE"]);
    record = changeCEETournamentStages(record, record.revision, [
      stageOf("a", "single", [seedsOf(["team1", "team2", "team3"])]),
    ]);
    const rows = [
      { id: "team1", name: "甲" },
      { id: "team2", name: "乙" },
      { id: null, name: "丙" },
    ];
    const saved = teams(record, rows);
    expect(saved.teams.map((team) => team.id)).toEqual(["team1", "team2", "fresh"]);
    expect(memberOf(saved, "team3-1")!.teamId).toBeNull();
    expect(saved.invites[0]!.grant.teamId).toBeNull();
    expect(saved.stages[0]!.entries[0]).toMatchObject({ entrantIds: ["team1", "team2"] });
    expect(
      codeOf(() =>
        teams(record, [
          { id: null, name: "甲" },
          { id: null, name: "甲" },
        ])
      )
    ).toBe("NAME_TAKEN");
    expect(codeOf(() => teams(started(), rows.slice(1)))).toBe("ENTRANT_IN_USE");
  });
});
