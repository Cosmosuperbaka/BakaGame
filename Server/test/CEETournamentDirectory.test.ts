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
  lockCEETournament,
} from "../src/domain/tournament/CEETournamentDirectory";
import {
  drawCEETournamentNow,
  planCEETournamentDraw,
} from "../src/domain/tournament/CEETournamentDraws";
import { createCEETournamentPredictions } from "../src/domain/tournament/CEETournamentPredictions";
import {
  ceeTournamentRulesOf,
  ceeTournamentScheduleOf,
  isCEETournamentLocked,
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
  withStages,
} from "./support/CEETournamentRecords";
import { codeOf } from "./support/CodeOf";
import { ranksOf, seededRandom, seedsOf, stageOf } from "./support/CEETournamentSimulator";

const TEAMS = ["team1", "team2", "team3", "team4"];
const saveStages = (record: CEETournamentRecord, stages: CEETournamentStage[]) =>
  changeCEETournamentStages(record, record.revision, stages);
const lock = (record: CEETournamentRecord, locked: boolean) =>
  lockCEETournament(record, record.revision, locked, NOW);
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
    expect(
      changeCEETournamentRules(record, 1, {
        ...record.rules,
        settings: { ...settings, nonstopMode: false, syncMode: true },
      }).rules.settings
    ).toMatchObject({ nonstopMode: false, syncMode: false });
    expect(codeOf(() => tournamentRules({ scoring: { franchisePoints: 5 } }))).toBe(
      "INVALID_SETTINGS"
    );
  });

  test("规则按「单场、阶段、赛事」逐段取，开打后就不再跟着变", () => {
    const flow = { ...tournamentRules().flow, autoStart: true };
    const { scoring } = tournamentRules({ scoring: { exactPoints: 9 } });
    let record = withStages(
      tournamentWithTeams(2),
      stageOf("a", "single", [seedsOf(TEAMS.slice(0, 2))], {}, { rules: { flow } })
    );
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
  const first = stageOf("a", "swiss", [seedsOf(TEAMS)], { wins: 1, losses: 1 });
  const second = stageOf("b", "single", [ranksOf("a", 1, 2)]);
  const LIVE = { reveal: "auto", at: NOW + HOUR } as const;
  const R1 = { stageId: "a", round: "r1" };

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

  test("锁定之前随便增删改，锁定之后只能改名字、规则与排列的先后", () => {
    const changes: Record<string, CEETournamentStage[]> = {
      配对方式: [{ ...first, pairing: "draw" }, second],
      打法: [first, stageOf("b", "double", [ranksOf("a", 1, 2)])],
      名额来源: [first, { ...second, entries: [ranksOf("a", 3, 4)] }],
      开局带分: [first, { ...second, entries: [{ ...ranksOf("a", 1, 2), headStart: 10 }] }],
      种子人数: [{ ...first, entries: [{ kind: "seeds", count: 5, entrantIds: TEAMS }] }, second],
      删阶段: [first],
      加阶段: [first, second, stageOf("c", "single", [ranksOf("a", 3, 4)])],
    };
    const open = saveStages(tournamentWithTeams(4), [first, second]);
    const locked = lock(open, true);
    expect(isCEETournamentLocked(open)).toBe(false);
    expect(isCEETournamentLocked(locked)).toBe(true);
    for (const [what, stages] of Object.entries(changes)) {
      expect([what, codeOf(() => saveStages(open, stages))]).toEqual([what, null]);
      expect([what, codeOf(() => saveStages(locked, stages))]).toEqual([
        what,
        "TOURNAMENT_SCHEDULE_LOCKED",
      ]);
      expect([what, codeOf(() => saveStages(lock(locked, false), stages))]).toEqual([what, null]);
    }
    const flow = { ...tournamentRules().flow, autoStart: true };
    const renamed = saveStages(locked, [second, { ...first, name: "小组赛", rules: { flow } }]);
    expect(renamed.stages[1]).toMatchObject({ id: "a", name: "小组赛", rules: { flow } });
    // 拿着旧版本来改的，先说别处改过了，不说锁定。
    const stale = () => changeCEETournamentStages(locked, 1, [first]);
    expect(codeOf(stale)).toBe("TOURNAMENT_CHANGED");
  });

  test("锁定之后，还没抽签也没排对局的阶段可以接着填种子；用上了的连同上游都不行", () => {
    const seeds = (...entrantIds: string[]) =>
      ({ kind: "seeds", count: 2, entrantIds }) as const satisfies CEETournamentStage["entries"][0];
    const later = (...entrantIds: string[]) =>
      stageOf("c", "single", [ranksOf("b", 1), seeds(...entrantIds)]);
    const record = withStages(tournamentWithTeams(6), first, second, later());
    const filled = saveStages(record, [first, second, later("team5", "team6")]);
    expect(filled.stages[2]!.entries[1]).toMatchObject({ entrantIds: ["team5", "team6"] });
    const swap = { ...first, entries: [seedsOf([...TEAMS].reverse())] };
    expect(saveStages(filled, [swap, second, later()]).stages[0]!.entries).toEqual(swap.entries);
    const arranged = arrange(filled, "a-r1-0");
    expect(codeOf(() => saveStages(arranged, [swap, second, later()]))).toBe(
      "TOURNAMENT_SCHEDULE_LOCKED"
    );
    expect(saveStages(arranged, [first, second, later()]).stages[2]!.entries[1]).toEqual(seeds());
  });

  test("没锁定不能抽签、约直播与安排对局；解锁取消约好的签，用上之后就不能再解锁", () => {
    const drawn = { ...first, pairing: "draw" } as const;
    const open = saveStages(tournamentWithTeams(4), [drawn, second]);
    const early = [
      () => drawCEETournamentNow(open, R1, NOW, seededRandom(1)),
      () => planCEETournamentDraw(open, R1, LIVE, NOW),
      () => arrange(saveStages(tournamentWithTeams(4), [first]), "a-r1-0"),
    ];
    expect(early.map(codeOf)).toEqual(early.map(() => "TOURNAMENT_UNLOCKED"));
    expect(codeOf(() => lock(tournamentWithTeams(4), true))).toBe("INVALID_STAGES");
    const locked = lock(open, true);
    expect(lock(locked, true)).toBe(locked);
    const planned = planCEETournamentDraw(locked, R1, LIVE, NOW);
    expect(lock(planned, false)).toMatchObject({ draws: [], revision: planned.revision + 1 });
    expect(isCEETournamentLocked(lock(planned, false))).toBe(false);
    const used = [
      drawCEETournamentNow(locked, R1, NOW, seededRandom(1)),
      arrange(withStages(tournamentWithTeams(4), first), "a-r1-0"),
    ];
    for (const record of used)
      expect(codeOf(() => lock(record, false))).toBe("TOURNAMENT_SCHEDULE_LOCKED");
  });

  test("以前就抽过签、排过对局的赛事没有记锁定时刻，照样当作锁定", () => {
    const { lockedAt: _lockedAt, ...record } = arrange(
      withStages(tournamentWithTeams(4), first, second),
      "a-r1-0"
    );
    expect(isCEETournamentLocked(record)).toBe(true);
    expect(codeOf(() => saveStages(record, [first]))).toBe("TOURNAMENT_SCHEDULE_LOCKED");
    expect(arrange(record, "a-r1-1").matches).toHaveLength(2);
  });

  test("删掉的阶段上挂的表演赛改挂到赛事上；表演赛不用等锁定", () => {
    let record = saveStages(tournamentWithTeams(4), [first]);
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
    const removed = saveStages(record, []);
    expect(removed.matches[0]!.draft.contest).toMatchObject({ mode: "exhibition", stageId: null });
    expect(ceeTournamentScheduleOf(removed).stages).toEqual([]);
  });
});
