import { describe, expect, test } from "bun:test";
import {
  arrangeCEETournamentMatches,
  freezeCEETournamentMatch,
} from "../src/domain/tournament/CEETournamentArrangement";
import {
  ceeTournamentOwnerLabel,
  changeCEETournamentInfo,
  changeCEETournamentRules,
  changeCEETournamentStages,
} from "../src/domain/tournament/CEETournamentDirectory";
import { planCEETournamentDraw } from "../src/domain/tournament/CEETournamentDraws";
import { createCEETournamentPredictions } from "../src/domain/tournament/CEETournamentPredictions";
import {
  ceeTournamentRulesOf,
  ceeTournamentScheduleOf,
  type CEETournamentRecord,
} from "../src/domain/tournament/CEETournamentRecord";
import { changeCEETournamentTeams } from "../src/domain/tournament/CEETournamentRoster";
import { CEE_TOURNAMENT_LIMITS, type CEETournamentStage } from "../src/shared/CEETournament";
import {
  ANY_CREW,
  HOUR,
  TOURNAMENT_NOW as NOW,
  matchDraft,
  nodeContest,
  sequence,
  tournamentInfo,
  tournamentRecord,
  tournamentRules,
  tournamentWithTeams,
  withPlayers,
} from "./support/CEETournamentRecords";
import { codeOf } from "./support/CodeOf";
import { ranksOf, seedsOf, stageOf } from "./support/CEETournamentSimulator";

const TEAMS = ["team1", "team2", "team3", "team4"];
const saveStages = (record: CEETournamentRecord, stages: CEETournamentStage[]) =>
  changeCEETournamentStages(record, record.revision, stages);
const arrange = (record: CEETournamentRecord, ...nodeIds: string[]) =>
  arrangeCEETournamentMatches(
    record,
    nodeIds.map((nodeId) => ({ match: matchDraft(nodeContest(nodeId)), crew: ANY_CREW })),
    NOW,
    sequence("m")
  );

describe("赛事信息与规则", () => {
  test("建赛的人自动在名单上，带裁判与导播身份", () => {
    expect(tournamentRecord().members).toMatchObject([
      { id: "host", accountId: "owner", staff: ["referee", "director"], player: "none" },
    ]);
  });

  test("创建者的名字用账号昵称：去掉看不见的字符、太长的截短，什么都不剩才写「主办方」", () => {
    const { labelLength } = CEE_TOURNAMENT_LIMITS;
    expect(ceeTournamentOwnerLabel(" Ｃosmo\u200b  超级\u2800 ")).toBe("Cosmo 超级");
    expect(ceeTournamentOwnerLabel("长".repeat(60))).toBe("长".repeat(labelLength));
    // 不把一个表情切成两半。
    expect(ceeTournamentOwnerLabel(`${"a".repeat(labelLength - 1)}🎄`)).toBe(
      "a".repeat(labelLength - 1)
    );
    for (const blank of [null, "", " \u200b\u2800 "])
      expect(ceeTournamentOwnerLabel(blank)).toBe("主办方");
  });

  test("标题统一写法，看不见的字符与颠倒的时间都拦下；不收报名时没有截止时间", () => {
    const save = (changes: Parameters<typeof tournamentInfo>[0]) =>
      changeCEETournamentInfo(tournamentRecord(), 1, tournamentInfo(changes)).info;
    expect(save({ title: "  夏季赛（决赛）　2026 ", notice: "一\r\n二\n" })).toMatchObject({
      title: "夏季赛（决赛） 2026",
      notice: "一\n二",
    });
    expect(codeOf(() => save({ title: "夏\u2800季赛" }))).toBe("INVALID_NAME");
    expect(codeOf(() => save({ endAt: NOW }))).toBe("INVALID_TIME");
    const until = NOW + 500 * HOUR;
    const registration = { mode: "open", until, approval: true } as const;
    expect(codeOf(() => save({ registration }))).toBe("INVALID_TIME");
    expect(
      save({ registration: { ...registration, mode: "closed" } }).registration.until
    ).toBeNull();
  });

  test("规整之后才变长的文字按变长后的算：超过上限的当场拒绝，不等写库时才发现", () => {
    // 有的字符统一写法后会变成两个；人名与队名里，方框里的「株式会社」还会拆成四个字。
    const doubled = (length: number) => "\u0958".repeat(length / 2 + 1);
    const boxed = (length: number) => "\u337f".repeat(length / 4 + 1);
    const LIMITS = CEE_TOURNAMENT_LIMITS;
    const record = tournamentWithTeams(2);
    const predict = (title: string, option: string) =>
      createCEETournamentPredictions(
        record,
        [{ kind: "custom", title, options: [option, "不会"], closeAt: NOW + HOUR }],
        NOW,
        sequence("p")
      );
    const show = (name: string, title: string) =>
      arrangeCEETournamentMatches(
        record,
        [
          {
            match: matchDraft(
              {
                mode: "exhibition",
                stageId: null,
                sides: [
                  { name, memberIds: ["team1-1"] },
                  { name: "乙", memberIds: ["team2-1"] },
                ],
              },
              { title }
            ),
            crew: ANY_CREW,
          },
        ],
        NOW,
        sequence("m")
      );
    const attempts: Record<string, () => unknown> = {
      赛事标题: () => tournamentRecord({ title: doubled(LIMITS.titleLength) }),
      阶段名: () =>
        saveStages(record, [
          { ...stageOf("a", "single", []), name: doubled(LIMITS.stageNameLength) },
        ]),
      队名: () =>
        changeCEETournamentTeams(
          record,
          record.revision,
          [{ id: null, name: boxed(LIMITS.teamNameLength) }],
          sequence("t")
        ),
      选手名: () => withPlayers(tournamentRecord(), [boxed(LIMITS.labelLength)]),
      表演赛队名: () => show(boxed(LIMITS.teamNameLength), "表演赛"),
      对局标题: () => show("甲", doubled(LIMITS.titleLength)),
      预测标题: () => predict(doubled(LIMITS.predictionTitleLength), "会"),
      预测选项: () => predict("会不会加时", doubled(LIMITS.predictionOptionLength)),
    };
    for (const [what, attempt] of Object.entries(attempts))
      expect([what, codeOf(attempt)]).toEqual([what, "INVALID_NAME"]);
    // 正好卡在上限的照收。
    expect(tournamentRecord({ title: "长".repeat(LIMITS.titleLength) }).info.title).toHaveLength(
      LIMITS.titleLength
    );
  });

  test("版本对不上的整表改动拒绝；会泄露作答的房间开关一律固定下来", () => {
    const record = tournamentRecord();
    expect(codeOf(() => changeCEETournamentRules(record, 9, record.rules))).toBe(
      "TOURNAMENT_CHANGED"
    );
    const settings = { ...record.rules.settings, globalPick: true, tagBan: true, useHints: [3] };
    const saved = changeCEETournamentRules(record, 1, { ...record.rules, settings });
    expect(saved.revision).toBe(2);
    expect(saved.rules.settings).toMatchObject({
      nonstopMode: true,
      globalPick: false,
      tagBan: false,
      useHints: [],
    });
    expect(codeOf(() => tournamentRules({ scoring: { franchisePoints: 5 } }))).toBe(
      "INVALID_SETTINGS"
    );
  });

  test("规则按「单场、阶段、赛事」逐段取，开打后就不再跟着变", () => {
    const flow = { ...tournamentRules().flow, autoStart: true };
    const { scoring } = tournamentRules({ scoring: { exactPoints: 9 } });
    let record = saveStages(tournamentWithTeams(2), [
      stageOf("a", "single", [seedsOf(TEAMS.slice(0, 2))], {}, { rules: { flow } }),
    ]);
    record = arrangeCEETournamentMatches(
      record,
      [{ match: matchDraft(nodeContest("a-u1-0"), { rules: { scoring } }), crew: ANY_CREW }],
      NOW,
      () => "m1"
    );
    const rulesOf = (current: CEETournamentRecord) =>
      ceeTournamentRulesOf(current, current.matches[0]!);
    expect(rulesOf(record)).toEqual({ ...record.rules, flow, scoring });
    const change = (current: CEETournamentRecord) =>
      changeCEETournamentRules(current, current.revision, { ...record.rules, clues: ["gender"] });
    expect(rulesOf(change(record)).clues).toEqual(["gender"]);
    const frozen = freezeCEETournamentMatch(record, "m1");
    expect(rulesOf(change(frozen)).clues).toEqual(record.rules.clues);
  });
});

describe("赛制图", () => {
  const groups = [
    stageOf("a", "swiss", [seedsOf(TEAMS)], { wins: 1, losses: 1 }),
    stageOf("b", "single", [ranksOf("a", 1, 2)]),
  ];

  test("推算出问题的赛制图、种子里不存在的参赛方都不能存", () => {
    const record = tournamentWithTeams(4);
    expect(codeOf(() => saveStages(record, [stageOf("b", "single", [ranksOf("a", 1, 2)])]))).toBe(
      "INVALID_STAGES"
    );
    expect(
      codeOf(() => saveStages(record, [stageOf("a", "single", [seedsOf(["team1", "x"])])]))
    ).toBe("ENTRANT_NOT_FOUND");
    // 队伍不能排进单人赛，选手可以。
    const solo = (ids: string[]) => [stageOf("a", "single", [seedsOf(ids)], {}, { unit: "solo" })];
    expect(codeOf(() => saveStages(record, solo(["team1", "team2"])))).toBe("ENTRANT_NOT_FOUND");
    const mixed = withPlayers(record, ["ann", "bob"]);
    expect(
      saveStages(mixed, [...solo(["ann", "bob"]), stageOf("t", "single", [seedsOf(TEAMS)])]).stages
    ).toHaveLength(2);
  });

  test("排过对局的阶段连同上游都上锁，只能改名字和规则；其余阶段照样能改", () => {
    const record = saveStages(tournamentWithTeams(4), groups);
    const arranged = arrange(record, "a-r1-0");
    const [first, second] = groups as [CEETournamentStage, CEETournamentStage];
    const flow = { ...tournamentRules().flow, autoStart: true };
    expect(
      saveStages(arranged, [{ ...first, name: "小组赛", rules: { flow } }, second]).stages[0]
    ).toMatchObject({ name: "小组赛", rules: { flow } });
    expect(codeOf(() => saveStages(arranged, [{ ...first, pairing: "draw" }, second]))).toBe(
      "TOURNAMENT_SCHEDULE_LOCKED"
    );
    expect(codeOf(() => saveStages(arranged, []))).toBe("TOURNAMENT_SCHEDULE_LOCKED");
    const final = stageOf("b", "double", [ranksOf("a", 1, 2)]);
    expect(saveStages(arranged, [first, final]).stages[1]!.format.kind).toBe("double");
    // 同级的新阶段随时能加。
    expect(
      saveStages(arranged, [first, second, stageOf("c", "single", [ranksOf("a", 3, 4)])]).stages
    ).toHaveLength(3);
  });

  test("改了打法的阶段，约好的抽签作废；删掉的阶段上挂的表演赛改挂到赛事上", () => {
    const drawn = { pairing: "draw" } as const;
    const stage = stageOf("a", "swiss", [seedsOf(TEAMS)], {}, drawn);
    const live = { reveal: "auto", at: NOW + HOUR } as const;
    let record = saveStages(tournamentWithTeams(4), [stage]);
    record = planCEETournamentDraw(record, { stageId: "a", round: "r1" }, live, NOW);
    const sides = [
      { name: "红", memberIds: ["team1-1"] },
      { name: "蓝", memberIds: ["host"] },
    ];
    const contest = { mode: "exhibition", stageId: "a", sides } as const;
    record = arrangeCEETournamentMatches(
      record,
      [{ match: matchDraft({ ...contest, sides }), crew: ANY_CREW }],
      NOW,
      () => "m1"
    );
    expect(saveStages(record, [{ ...stage, name: "改名" }]).draws).toHaveLength(1);
    const removed = saveStages(record, []);
    expect(removed.draws).toEqual([]);
    expect(removed.matches[0]!.draft.contest).toMatchObject({ mode: "exhibition", stageId: null });
    expect(ceeTournamentScheduleOf(removed).stages).toEqual([]);
  });
});
