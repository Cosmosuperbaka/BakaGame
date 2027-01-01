import { describe, expect, test } from "bun:test";
import {
  arrangeCEETournamentMatches,
  assignCEETournamentCrew,
  awardCEETournamentMatch,
  ceeTournamentEntrantsOf,
  ceeTournamentFormatOf,
  ceeTournamentLineupOf,
  ceeTournamentLineupProblem,
  extendCEETournamentMatch,
  finishCEETournamentMatch,
  freezeCEETournamentMatch,
  rearrangeCEETournamentMatch,
  removeCEETournamentMatch,
  resolveCEETournamentPlans,
} from "../src/domain/tournament/CEETournamentArrangement";
import {
  ceeTournamentScheduleOf,
  type CEETournamentRecord,
} from "../src/domain/tournament/CEETournamentRecord";
import { changeCEETournamentMember } from "../src/domain/tournament/CEETournamentRoster";
import type { AppError } from "../src/domain/Errors";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  type CEETournamentCrew,
  type CEETournamentMatchDraft,
} from "../src/shared/CEETournament";
import { ceeTournamentCardOf } from "../src/application/tournament/CEETournamentListing";
import {
  ANY_CREW,
  chronicleRecord,
  HOUR,
  TOURNAMENT_NOW as NOW,
  matchDraft,
  nodeContest,
  sequence,
  tournamentWithTeams,
  withStages,
} from "./support/CEETournamentRecords";
import { ranksOf, seedsOf, stageOf } from "./support/CEETournamentSimulator";
import { codeOf } from "./support/CodeOf";

const TEAMS = ["team1", "team2", "team3", "team4"];
const bracket = (players = 1) =>
  withStages(tournamentWithTeams(4, players), stageOf("a", "single", [seedsOf(TEAMS)]));
const place = (
  record: CEETournamentRecord,
  id: string,
  contest: CEETournamentMatchDraft["contest"],
  changes: Partial<CEETournamentMatchDraft> = {},
  crew: CEETournamentCrew = ANY_CREW
) =>
  arrangeCEETournamentMatches(
    record,
    [{ match: matchDraft(contest, changes), crew }],
    NOW,
    () => id
  );
const node = (record: CEETournamentRecord, id: string, nodeId: string) =>
  place(record, id, nodeContest(nodeId));
const matchOf = (record: CEETournamentRecord, id: string) =>
  record.matches.find((match) => match.id === id)!;
/** 打完一场，`ids` 从第一名排起。 */
const finish = (record: CEETournamentRecord, id: string, ...ids: string[]) =>
  finishCEETournamentMatch(freezeCEETournamentMatch(record, id), id, {
    ranking: ids.map((entrantId) => [entrantId]),
    wins: matchOf(record, id).entrantIds.map((entrantId) => (entrantId === ids[0] ? 1 : 0)),
    games: [],
    endedAt: NOW,
  });
const slotsOf = (record: CEETournamentRecord, nodeId: string) =>
  ceeTournamentScheduleOf(record)
    .stages.flatMap(({ run }) => run.nodes)
    .find((entry) => entry.id === nodeId)!
    .slots.map((slot) => slot.entrantId);

describe("安排对局", () => {
  test("参赛方确定才创建正式对局，重复安排和不存在的场次都拦下", () => {
    const record = node(bracket(), "m1", "a-u1-0");
    expect(matchOf(record, "m1").entrantIds).toEqual(["team1", "team4"]);
    expect(codeOf(() => node(record, "m2", "a-u1-0"))).toBe("NODE_NOT_READY");
    const planned = node(record, "p1", "a-u2-0");
    expect(planned.matches).toEqual(record.matches);
    expect(planned.plans?.[0]?.id).toBe("p1");
    expect(codeOf(() => node(planned, "m2", "a-u2-0"))).toBe("NODE_NOT_READY");
    expect(codeOf(() => node(record, "m2", "a-u9-0"))).toBe("NODE_NOT_FOUND");
    // 同一批里占两次同一个场次，整批不生效。
    const twice = ["a-u1-1", "a-u1-1"].map((nodeId) => ({
      match: matchDraft(nodeContest(nodeId)),
      crew: ANY_CREW,
    }));
    expect(codeOf(() => arrangeCEETournamentMatches(record, twice, NOW, sequence("m")))).toBe(
      "NODE_NOT_READY"
    );
  });

  test("预排可改期、撤销，未定对阵不能指定选手、开场、改排到别处或用过期时间", () => {
    const contest = nodeContest("a-u2-0");
    const before = bracket();
    const planned = place(before, "p", contest);
    expect(codeOf(() => freezeCEETournamentMatch(planned, "p"))).toBe("MATCH_NOT_FOUND");
    expect(codeOf(() => place(before, "p", { ...contest, memberIds: ["team1-1"] }))).toBe(
      "INVALID_LINEUP"
    );
    expect(codeOf(() => place(before, "p", contest, { endAt: NOW }))).toBe("INVALID_TIME");
    expect(
      codeOf(() =>
        rearrangeCEETournamentMatch(planned, "p", matchDraft(nodeContest("a-u1-0")), NOW)
      )
    ).toBe("MATCH_CHANGED");
    const moved = matchDraft(contest, { startAt: NOW + HOUR, title: "  决赛  " });
    const changed = rearrangeCEETournamentMatch(planned, "p", moved, NOW);
    expect(changed.plans?.[0]?.draft).toMatchObject({ title: "决赛", startAt: NOW + HOUR });
    expect(removeCEETournamentMatch(changed, "p")).toEqual(before);
    expect(
      codeOf(() => place(before, "p", contest, {}, { ...ANY_CREW, directorIds: ["no"] }))
    ).toBe("MEMBER_NOT_FOUND");
  });

  test("预排不影响上游赛果，两方都晋级后才按原时间落位，重复推进不生成第二场", () => {
    const draft = matchDraft(nodeContest("a-u2-0"), {
      title: "决赛",
      startAt: NOW + HOUR,
      bestOf: 3,
    });
    const planned = place(bracket(), "p", draft.contest, draft);
    const first = finish(node(planned, "m1", "a-u1-0"), "m1", "team4", "team1");
    const materialize = (record: CEETournamentRecord) =>
      resolveCEETournamentPlans(record, () => "final");
    expect(materialize(first)).toBe(first);
    const second = finish(node(first, "m2", "a-u1-1"), "m2", "team2", "team3");
    const ready = materialize(second);
    expect(ready.plans).toBeUndefined();
    expect(ready.matches).toHaveLength(3);
    expect(matchOf(ready, "final")).toMatchObject({
      draft,
      crew: ANY_CREW,
      entrantIds: ["team4", "team2"],
      frozen: null,
      result: null,
    });
    expect(materialize(ready)).toBe(ready);
    expect(codeOf(() => removeCEETournamentMatch(ready, "p"))).toBe("MATCH_NOT_FOUND");
    expect(
      ceeTournamentLineupOf(ready, matchOf(ready, "final")).map((seat) => seat.memberId)
    ).toEqual(["team4-1", "team2-1"]);
  });

  test("时间写反、已经过去、开放太久都拦下", () => {
    const at = (startAt: number, endAt: number) =>
      codeOf(() => place(bracket(), "m1", nodeContest("a-u1-0"), { startAt, endAt }));
    expect(at(NOW + HOUR, NOW + HOUR)).toBe("INVALID_TIME");
    expect(at(NOW - 2 * HOUR, NOW)).toBe("INVALID_TIME");
    expect(at(NOW, NOW + LIMITS.matchWindowMs + 1)).toBe("INVALID_TIME");
    expect(at(NOW - 2 * HOUR, NOW + 1)).toBeNull();
  });

  test("出场名单默认是全队，可以只派几个人；别队的人不行，一个人都没有就开不了", () => {
    const record = bracket(3);
    const some = place(record, "m1", nodeContest("a-u1-0", ["team1-2", "team4-1"]));
    expect(ceeTournamentLineupOf(some, matchOf(some, "m1"))).toEqual([
      { memberId: "team1-2", entrantId: "team1", label: "team1-2" },
      { memberId: "team4-1", entrantId: "team4", label: "team4-1" },
    ]);
    const all = node(record, "m1", "a-u1-0");
    expect(ceeTournamentLineupOf(all, matchOf(all, "m1"))).toHaveLength(6);
    expect(codeOf(() => place(record, "m1", nodeContest("a-u1-0", ["team2-1"])))).toBe(
      "MEMBER_NOT_FOUND"
    );
    const short = place(record, "m1", nodeContest("a-u1-0", ["team1-2"]));
    expect(ceeTournamentLineupProblem(short, matchOf(short, "m1"))).toContain("队伍4");
    expect(codeOf(() => freezeCEETournamentMatch(short, "m1"))).toBe("LINEUP_INCOMPLETE");
  });

  test("开打前可以整份重排，原来的场次随之让出；开打后只能延长", () => {
    let record = node(bracket(), "m1", "a-u1-0");
    record = rearrangeCEETournamentMatch(record, "m1", matchDraft(nodeContest("a-u1-1")), NOW);
    expect(matchOf(record, "m1").entrantIds).toEqual(["team2", "team3"]);
    record = freezeCEETournamentMatch(node(record, "m2", "a-u1-0"), "m1");
    const again = matchDraft(nodeContest("a-u1-1"));
    expect(codeOf(() => rearrangeCEETournamentMatch(record, "m1", again, NOW))).toBe(
      "MATCH_STARTED"
    );
    expect(codeOf(() => removeCEETournamentMatch(record, "m1"))).toBe("MATCH_STARTED");
    const { endAt } = matchOf(record, "m1").draft;
    expect(codeOf(() => extendCEETournamentMatch(record, "m1", endAt))).toBe("INVALID_TIME");
    const longer = extendCEETournamentMatch(record, "m1", endAt + HOUR);
    expect(matchOf(longer, "m1").draft.endAt).toBe(endAt + HOUR);
    const done = finish(record, "m2", "team1", "team4");
    expect(codeOf(() => extendCEETournamentMatch(done, "m2", endAt + HOUR))).toBe("MATCH_FINISHED");
  });

  test("两方对局可以单场改局数，三方以上固定一局，填了也不留下", () => {
    const single = stageOf("a", "single", [seedsOf(TEAMS)], { bestOf: 3 });
    const record = withStages(tournamentWithTeams(4), single);
    const plain = node(record, "m1", "a-u1-0");
    expect(ceeTournamentFormatOf(plain, matchOf(plain, "m1"))).toEqual({ bestOf: 3, cuts: [1] });
    const five = place(record, "m1", nodeContest("a-u1-0"), { bestOf: 5 });
    expect(ceeTournamentFormatOf(five, matchOf(five, "m1")).bestOf).toBe(5);
    const melee = stageOf("a", "single", [seedsOf(TEAMS)], { size: 4, bestOf: 3 });
    const mixed = withStages(tournamentWithTeams(4), melee);
    const heat = place(mixed, "m1", nodeContest("a-f1-0"), { bestOf: 5 });
    expect(matchOf(heat, "m1").draft.bestOf).toBeNull();
    expect(ceeTournamentFormatOf(heat, matchOf(heat, "m1")).bestOf).toBe(1);
  });

  test("混战里只坐了两方，淘汰赛沿用普通局数，瑞士轮和循环赛默认一局，均可单场改", () => {
    const entries = [seedsOf([...TEAMS, "team5"])];
    const common = { size: 3, bestOf: 3 } as const;
    const swiss = { ...common, deciderBestOf: 5 } as const;
    for (const [stage, nodeId, expected] of [
      [stageOf("a", "single", entries, common), "a-u1-1", 3],
      [stageOf("a", "double", entries, common), "a-u1-1", 3],
      [stageOf("a", "league", entries, { ...common, points: [3, 1, 0] }), "a-g1-1", 1],
      [stageOf("a", "swiss", entries, swiss), "a-r1-1", 1],
      [stageOf("a", "swiss", entries, { ...swiss, wins: 1, losses: 1 }), "a-r1-1", 1],
    ] as const) {
      const record = node(withStages(tournamentWithTeams(5), stage), "m1", nodeId);
      const match = matchOf(record, "m1");
      expect(match.entrantIds).toHaveLength(2);
      expect(ceeTournamentFormatOf(record, match)).toEqual({ bestOf: expected, cuts: [1] });
      const draft = { ...match.draft, bestOf: 7 as const };
      const changed = rearrangeCEETournamentMatch(record, "m1", draft, NOW);
      const started = freezeCEETournamentMatch(changed, "m1");
      expect(matchOf(started, "m1").frozen!.bestOf).toBe(7);
    }
  });
});

describe("裁判与导播", () => {
  test("只能从名单里指定；空名单等于都可以；打到一半能换，出了赛果就不能", () => {
    let record = changeCEETournamentMember(
      bracket(),
      {
        memberId: "team3-1",
        label: "team3-1",
        staff: ["referee"],
        player: "approved",
        teamId: "team3",
      },
      null
    );
    const crew = (refereeIds: string[] | null, directorIds: string[] | null = null) => ({
      ...ANY_CREW,
      refereeIds,
      directorIds,
    });
    expect(codeOf(() => place(record, "m1", nodeContest("a-u1-0"), {}, crew(["team1-1"])))).toBe(
      "MEMBER_NOT_FOUND"
    );
    // 在裁判名单上不等于在导播名单上。
    expect(
      codeOf(() => place(record, "m1", nodeContest("a-u1-0"), {}, crew(null, ["team3-1"])))
    ).toBe("MEMBER_NOT_FOUND");
    record = place(record, "m1", nodeContest("a-u1-0"), {}, crew([]));
    expect(matchOf(record, "m1").crew.refereeIds).toBeNull();
    record = freezeCEETournamentMatch(record, "m1");
    record = assignCEETournamentCrew(record, "m1", crew(["host", "team3-1"], ["host"]));
    expect(matchOf(record, "m1").crew).toMatchObject({
      refereeIds: ["host", "team3-1"],
      directorIds: ["host"],
    });
    const done = finishCEETournamentMatch(record, "m1", {
      ranking: [["team1"], ["team4"]],
      wins: [1, 0],
      games: [],
      endedAt: NOW,
    });
    expect(codeOf(() => assignCEETournamentCrew(done, "m1", ANY_CREW))).toBe("MATCH_FINISHED");
  });
});

describe("表演赛", () => {
  const sides = (...groups: string[][]) =>
    groups.map((memberIds, index) => ({ name: `第${index + 1}边`, memberIds }));
  const show = (record: CEETournamentRecord, ...groups: string[][]) =>
    place(record, "x1", { mode: "exhibition", stageId: "a", sides: sides(...groups) });

  test("选手与工作人员混编、几边都行；打出来的结果不进赛程", () => {
    const record = show(bracket(), ["team1-1", "host"], ["team2-1"], ["team3-1"]);
    const match = matchOf(record, "x1");
    expect(match.entrantIds).toEqual(["side1", "side2", "side3"]);
    expect(ceeTournamentEntrantsOf(record, match).map(({ name }) => name)).toEqual([
      "第1边",
      "第2边",
      "第3边",
    ]);
    expect(ceeTournamentFormatOf(record, match)).toEqual({ bestOf: 1, cuts: [1] });
    const done = finish(record, "x1", "side2", "side1", "side3");
    expect(matchOf(done, "x1").result!.ranking[0]).toEqual(["side2"]);
    const { run } = ceeTournamentScheduleOf(done).stages[0]!;
    expect(run.nodes.every((entry) => entry.matchId === null)).toBe(true);
  });

  test("一个人不能站两边，名单外的人不能上场，挂靠的阶段要还在", () => {
    expect(codeOf(() => show(bracket(), ["team1-1"], ["team1-1", "team2-1"]))).toBe(
      "INVALID_LINEUP"
    );
    expect(codeOf(() => show(bracket(), ["team1-1"], ["nobody"]))).toBe("MEMBER_NOT_FOUND");
    const contest = { mode: "exhibition", stageId: "zz", sides: sides(["host"], ["team1-1"]) };
    expect(
      codeOf(() => place(bracket(), "x1", contest as CEETournamentMatchDraft["contest"]))
    ).toBe("STAGE_NOT_FOUND");
  });
});

/** 被拒绝时说了什么、指到哪一场；没有拒绝为 null。 */
const refusal = (action: () => unknown) => {
  try {
    action();
    return null;
  } catch (error) {
    const { code, message, details } = error as AppError;
    return { code, message, details };
  }
};

describe("赛果与改判", () => {
  test("赛果带着胜者往下走，开打时的名字与名单定格", () => {
    let record = finish(node(bracket(), "m1", "a-u1-0"), "m1", "team4", "team1");
    expect(slotsOf(record, "a-u2-0")).toEqual(["team4", null]);
    const { frozen } = matchOf(record, "m1");
    record = {
      ...record,
      teams: record.teams.map((team) => ({ ...team, name: `新${team.name}` })),
    };
    expect(ceeTournamentEntrantsOf(record, matchOf(record, "m1"))).toEqual(frozen!.entrants);
  });

  test("改判会换掉下一场的人；下一场已经排好就要先删掉它", () => {
    let record = finish(node(bracket(), "m1", "a-u1-0"), "m1", "team1", "team4");
    record = finish(node(record, "m2", "a-u1-1"), "m2", "team2", "team3");
    const award = { ranking: [["team4"], ["team1"]], note: "设备故障", by: ["裁判1"] };
    const judged = awardCEETournamentMatch(record, "m1", award, null, NOW);
    expect(matchOf(judged, "m1").result).toMatchObject({
      reason: "awarded",
      note: "设备故障",
      wins: [0, 0],
    });
    expect(slotsOf(judged, "a-u2-0")).toEqual(["team4", "team2"]);
    const final = place(record, "m3", nodeContest("a-u2-0"), { title: "决赛" });
    expect(refusal(() => awardCEETournamentMatch(final, "m1", award, null, NOW))).toEqual({
      code: "TOURNAMENT_SCHEDULE_LOCKED",
      message: "「决赛」已经按现在的赛程排好了，先把它删掉再改判",
      details: { matchId: "m3" },
    });
    // 挡路的已经开打，删不掉，就不再让人去删。
    const begun = freezeCEETournamentMatch(final, "m3");
    expect(refusal(() => awardCEETournamentMatch(begun, "m1", award, null, NOW))).toEqual({
      code: "TOURNAMENT_SCHEDULE_LOCKED",
      message: "「决赛」已经按现在的赛程开打，这一场不能再改判",
      details: { matchId: "m3" },
    });
    // 名次没变的裁定不影响后面。
    const same = { ranking: [["team1"], ["team4"]], note: "补记说明", by: ["裁判1"] };
    expect(codeOf(() => awardCEETournamentMatch(final, "m1", same, null, NOW))).toBeNull();
    const cleared = removeCEETournamentMatch(final, "m3");
    expect(codeOf(() => awardCEETournamentMatch(cleared, "m1", award, null, NOW))).toBeNull();
  });

  test("赛果记着有没有正常打完过、什么时候打完的，改判几次都不变", () => {
    const award = (record: CEETournamentRecord, first: string, second: string, now: number) =>
      awardCEETournamentMatch(
        record,
        "m1",
        { ranking: [[first], [second]], note: "裁定", by: [`判${first}胜的人`] },
        null,
        now
      );
    const arranged = node(bracket(), "m1", "a-u1-0");
    const traceOf = (record: CEETournamentRecord) => {
      const { reason, completed, endedAt } = matchOf(record, "m1").result!;
      return { reason, completed, endedAt };
    };
    const played = finish(arranged, "m1", "team1", "team4");
    expect(traceOf(played)).toEqual({ reason: "played", completed: true, endedAt: NOW });
    const twice = award(award(played, "team4", "team1", NOW + 1), "team1", "team4", NOW + 2);
    expect(traceOf(twice)).toEqual({ reason: "awarded", completed: true, endedAt: NOW });
    const judged = award(award(arranged, "team4", "team1", NOW + 1), "team1", "team4", NOW + 2);
    expect(traceOf(judged)).toEqual({ reason: "awarded", completed: false, endedAt: NOW + 1 });
  });

  test("每一次裁定都留着：谁、什么时候、判成什么、为什么；正常打完的没有", () => {
    const played = finish(node(bracket(), "m1", "a-u1-0"), "m1", "team1", "team4");
    expect(matchOf(played, "m1").awards).toEqual([]);
    const first = { ranking: [["team4"], ["team1"]], note: "设备故障", by: ["裁判1", "裁判2"] };
    const second = { ranking: [["team1"], ["team4"]], note: " 申诉成立 ", by: ["主办方"] };
    let record = awardCEETournamentMatch(played, "m1", first, null, NOW + 1);
    record = awardCEETournamentMatch(record, "m1", second, null, NOW + 2);
    expect(matchOf(record, "m1").awards).toEqual([
      { ...first, at: NOW + 1 },
      { ...second, note: "申诉成立", at: NOW + 2 },
    ]);
  });

  test("后面有好几场挡着时，先说删不掉的那一场", () => {
    const double = stageOf("a", "double", [seedsOf(TEAMS)], { bestOf: 1, finalBestOf: 1 });
    let record = finish(
      node(withStages(tournamentWithTeams(4), double), "m1", "a-u1-0"),
      "m1",
      "team1",
      "team4"
    );
    record = finish(node(record, "m2", "a-u1-1"), "m2", "team2", "team3");
    record = place(record, "m3", nodeContest("a-u2-0"), { title: "胜者组决赛" });
    record = place(record, "m4", nodeContest("a-l1-0"), { title: "败者组" });
    const award = { ranking: [["team4"], ["team1"]], note: "设备故障", by: ["裁判1"] };
    const blockedBy = (current: CEETournamentRecord) =>
      refusal(() => awardCEETournamentMatch(current, "m1", award, null, NOW))?.message;
    expect(blockedBy(record)).toBe("「败者组」已经按现在的赛程排好了，先把它删掉再改判");
    expect(blockedBy(freezeCEETournamentMatch(record, "m3"))).toBe(
      "「胜者组决赛」已经按现在的赛程开打，这一场不能再改判"
    );
  });

  test("没开打就裁定的对局可以删，后面用到它的就不行", () => {
    let record = node(bracket(), "m1", "a-u1-0");
    record = awardCEETournamentMatch(
      record,
      "m1",
      { ranking: [["team1"], ["team4"]], note: "对手弃权", by: ["主办方"] },
      null,
      NOW
    );
    expect(slotsOf(removeCEETournamentMatch(record, "m1"), "a-u2-0")).toEqual([null, null]);
    record = finish(node(record, "m2", "a-u1-1"), "m2", "team2", "team3");
    record = node(record, "m3", "a-u2-0");
    expect(codeOf(() => removeCEETournamentMatch(record, "m1"))).toBe("TOURNAMENT_SCHEDULE_LOCKED");
  });

  test("裁定要排全各方，出线的界线上必须分出先后，其余可以并列", () => {
    const melee = stageOf("a", "single", [seedsOf(TEAMS)], { size: 4, keep: 2, until: 2 });
    const final = stageOf("b", "single", [ranksOf("a", 1, 2)]);
    const record = node(withStages(tournamentWithTeams(4), melee, final), "m1", "a-f1-0");
    const award = (...ranking: string[][]) =>
      codeOf(() =>
        awardCEETournamentMatch(record, "m1", { ranking, note: "裁定", by: ["主办方"] }, null, NOW)
      );
    expect(award(["team1"], ["team2"])).toBe("INVALID_AWARD");
    expect(award(["team1"], ["team2", "team3"], ["team4"])).toBe("INVALID_AWARD");
    expect(award(["team1"], ["team2"], ["team3", "team4"])).toBeNull();
  });
});

describe("大厅条目", () => {
  const split = () => {
    const a = stageOf("a", "single", [seedsOf(["team1", "team2"])], { bestOf: 1, finalBestOf: 1 });
    const b = stageOf("b", "single", [seedsOf(["team3", "team4"])], { bestOf: 1, finalBestOf: 1 });
    const record = node(withStages(tournamentWithTeams(4), a, b), "m1", "a-u1-0");
    return node(finish(record, "m1", "team1", "team2"), "m2", "b-u1-0");
  };
  test("各走各的两条赛程，全部打完才写前几名，队伍带上队员", () => {
    const one = split();
    expect(ceeTournamentCardOf(one, NOW)).toMatchObject({ phase: "running", tracks: [] });
    const { tracks } = ceeTournamentCardOf(finish(one, "m2", "team4", "team3"), NOW);
    const place = (rank: number, team: number) => ({
      rank,
      name: `队伍${team}`,
      members: [`team${team}-1`],
      points: null,
    });
    expect(tracks).toEqual([
      { title: "A", finishers: [place(1, 1), place(2, 2)] },
      { title: "B", finishers: [place(1, 4), place(2, 3)] },
    ]);
  });

  test("头名没决出或几方并列的那条不列；并列的一批过了第八名就整批不列", () => {
    const names = (record: CEETournamentRecord) =>
      ceeTournamentCardOf(record, NOW).tracks.map(({ finishers }) =>
        finishers.map(({ rank, name }) => `${rank} ${name}`)
      );
    // 到了结束时刻还有一条没打完：打完的那条照列，没决出的不列。
    const one = split();
    expect(
      ceeTournamentCardOf(one, one.info.endAt).tracks.map(({ finishers }) => finishers.length)
    ).toEqual([2]);
    const melee = stageOf("a", "single", [seedsOf(TEAMS)], { size: 4, keep: 1, until: 1 });
    const tied = (...ranking: string[][]) =>
      names(
        awardCEETournamentMatch(
          node(withStages(tournamentWithTeams(4), melee), "m1", "a-f1-0"),
          "m1",
          { ranking, note: "裁定", by: ["主办方"] },
          null,
          NOW
        )
      );
    expect(tied(["team1"], ["team2", "team3"], ["team4"])).toEqual([
      ["1 队伍1", "2 队伍2", "2 队伍3", "4 队伍4"],
    ]);

    const chronicle = (...ranks: number[]) => {
      const record = tournamentWithTeams(ranks.length);
      const { chronicle: base } = chronicleRecord({
        places: ranks.map((rank, index) => ({
          rank,
          entrantId: `team${index + 1}`,
          lineup: null,
          points: null,
          note: null,
        })),
      });
      return ceeTournamentCardOf({ ...record, chronicle: base }, NOW).tracks.map(({ finishers }) =>
        finishers.map(({ rank }) => rank)
      );
    };
    expect(chronicle(1, 2, 3, 4, 5, 6, 7, 8, 9)).toEqual([[1, 2, 3, 4, 5, 6, 7, 8]]);
    expect(chronicle(1, 2, 3, 4, 5, 6, 7, 8, 8)).toEqual([[1, 2, 3, 4, 5, 6, 7]]);
    expect(chronicle(1, 1, 3)).toEqual([]);
    expect(chronicle()).toEqual([]);
  });

  test("提前打完的按最后一场打完的时刻算，改判不变；没打完的按计划的时刻", () => {
    const one = split();
    expect(ceeTournamentCardOf(one, NOW).endAt).toBe(one.info.endAt);
    expect(ceeTournamentCardOf(one, one.info.endAt)).toMatchObject({
      phase: "finished",
      endAt: one.info.endAt,
    });
    const late = finishCEETournamentMatch(freezeCEETournamentMatch(one, "m2"), "m2", {
      ranking: [["team3"], ["team4"]],
      wins: [1, 0],
      games: [],
      endedAt: NOW + HOUR,
    });
    expect(ceeTournamentCardOf(late, NOW + HOUR).endAt).toBe(NOW + HOUR);
    const award = { ranking: [["team4"], ["team3"]], note: "申诉成立", by: ["主办方"] };
    const judged = awardCEETournamentMatch(late, "m2", award, null, NOW + 5 * HOUR);
    expect(ceeTournamentCardOf(judged, NOW + 5 * HOUR).endAt).toBe(NOW + HOUR);
  });
});
