import { describe, expect, test } from "bun:test";
import { compareCEENumericClue } from "../src/domain/CEERules";
import { CEE_TOURNAMENT_RATING_SMOOTHING } from "../src/shared/CEETournamentStats";
import {
  CEETournamentKnowledge11,
  type CEETournamentReference11,
  type CEETournamentFeedback11,
} from "../src/domain/tournament/CEETournamentProgress11";
import {
  calculateCEETournamentRating11,
  readCEETournamentRating11Match,
  type CEETournamentReplay11,
} from "../src/domain/tournament/CEETournamentRating11";

const reference: CEETournamentReference11 = {
  gender: [
    ["female", 2],
    ["male", 1],
    ["?", 1],
  ],
  popularity: [
    [0, 1],
    [20, 1],
    [100, 1],
    [101, 1],
  ],
  rating: [
    [5, 1],
    [7.5, 2],
    [8, 1],
  ],
  appearancesCount: [
    [1, 1],
    [2, 1],
    [4, 1],
    [8, 1],
  ],
  years: [
    [[2010, 2018], 1],
    [[2010, 2019], 1],
    [[2016, 2020], 1],
    [[2022, 2024], 1],
  ],
};
const unknown = { value: "?", comparison: "?" } as const;
const clues = (data: Partial<CEETournamentFeedback11> = {}): CEETournamentFeedback11 => ({
  gender: unknown,
  popularity: unknown,
  rating: unknown,
  appearancesCount: unknown,
  earliestAppearance: unknown,
  latestAppearance: unknown,
  tags: [],
  sharedAppearances: [],
  extraTags: [],
  ...data,
});
const male = clues({ gender: { value: "male", comparison: "yes" } });
const title = clues({ sharedAppearances: [{ id: 10 }] });

describe("赛后试算的线索推进", () => {
  test("人气以答案为基准判近远，评分与年份沿用各自的未知值", () => {
    const popularity = (n: number) => compareCEENumericClue("popularity", n, 100).comparison;
    expect([79, 80, 95, 105, 106, 120, 121].map(popularity)).toEqual([
      "--",
      "-",
      "=",
      "=",
      "+",
      "+",
      "++",
    ]);
    expect(compareCEENumericClue("rating", -1, -1)).toEqual({ value: -1, comparison: "?" });
    expect(compareCEENumericClue("latestAppearance", -1, -1)).toEqual({
      value: "?",
      comparison: "=",
    });
    expect(compareCEENumericClue("earliestAppearance", 2017, 2019).comparison).toBe("-");
    expect(compareCEENumericClue("appearancesCount", 5, 2).comparison).toBe("++");
  });
  test("重叠证据只认增量，先收窄再确定与一次确定的总量相同", () => {
    const k = new CEETournamentKnowledge11(reference);
    const first = clues({ latestAppearance: { value: 2018, comparison: "-" } });
    const second = clues({ latestAppearance: { value: 2019, comparison: "=" } });
    const p = k.observe(first);
    expect(p.progress).toBeGreaterThan(0);
    expect(k.observe(first).progress).toBe(0);
    const q = k.observe(second);
    expect(q.progress).toBeGreaterThan(0);
    expect(p.progress + q.progress).toBeCloseTo(
      new CEETournamentKnowledge11(reference).observe(second).progress
    );
    expect(
      k.observe(clues({ earliestAppearance: { value: 2010, comparison: "=" } })).progress
    ).toBe(0);
  });
  test("相反方向的排除也有用，未知、隐藏、重复和已能推断的内容不重复给分", () => {
    const k = new CEETournamentKnowledge11(reference);
    const tag = { kind: "subject", text: "线索", hidden: false, matched: true } as const;
    expect(
      k.observe(
        clues({
          tags: [
            { ...tag, hidden: true },
            { ...tag, matched: false },
          ],
          rating: { value: -1, comparison: "?" },
        })
      ).progress
    ).toBe(0);
    const a = k.observe(
      clues({
        gender: { value: "female", comparison: "no" },
        tags: [tag, { ...tag, kind: "character" }],
      })
    );
    expect(a.parts.gender).toBeGreaterThan(0);
    expect(a.parts.tags).toBeCloseTo(0.8);
    expect(k.observe(male).parts.gender).toBeGreaterThan(0);
    expect(k.observe(clues({ extraTags: [{ section: "补充", tags: [tag] }] })).progress).toBe(0);
    expect(k.observe(title).progress).toBeGreaterThan(0);
    expect(k.observe(clues({ sharedAppearances: [{ id: 20 }] })).progress).toBe(0);
  });
  test("参考库没有这个取值时贡献有上限，后续不在空分布上重复记分", () => {
    const k = new CEETournamentKnowledge11(reference);
    const point = k.observe(clues({ popularity: { value: 500, comparison: "=" } }));
    expect(point.parts.popularity).toBeCloseTo(5);
    expect(k.observe(clues({ popularity: { value: 20, comparison: "=" } })).progress).toBe(0);
    expect(() => new CEETournamentKnowledge11({ ...reference, years: [] })).toThrow("参考分布");
    expect(() => new CEETournamentKnowledge11({ ...reference, popularity: [[10, -1]] })).toThrow(
      "正整数"
    );
  });
});

type Question = CEETournamentReplay11["questions"][number];
type Guess = Question["guesses"][number];
const players = ["甲", "乙", "丙", "备"].map((memberId) => ({
  memberId,
  name: memberId,
  entrantId: memberId === "丙" ? "蓝" : "红",
}));
const guess = (
  id: string,
  characterId: number,
  feedback: CEETournamentFeedback11 | null,
  extra: Partial<Guess> = {}
): Guess => ({
  playerId: id,
  characterId,
  entrantId: id === "丙" ? "蓝" : "红",
  feedback,
  banned: false,
  correct: false,
  franchise: false,
  ...extra,
});
const first = (): Question => ({
  number: 1,
  game: 1,
  guesses: [
    guess("甲", 1, male),
    guess("丙", 1, male),
    guess("乙", 2, male),
    guess("甲", 3, title, { franchise: true }),
    guess("乙", 4, title, { correct: true }),
  ],
  outcomes: [
    { entrantId: "红", kind: "exact", gain: 3, attempt: 4 },
    { entrantId: "蓝", kind: "miss", gain: 0, attempt: null },
  ],
});
const match = (...questions: Question[]): CEETournamentReplay11 => ({
  id: "第一场",
  maxAttempts: 5,
  players,
  questions,
});
const run = (...questions: Question[]) =>
  calculateCEETournamentRating11([match(...questions)], reference).matches[0];

describe("离线选手贡献", () => {
  test("每队每题独立，猜中只认得分，不补满推进，也不追加同系列分", () => {
    const q = first();
    const { lines, traces } = run(q, { ...q, number: 2 });
    expect(lines.map((l) => l.memberId)).toEqual(["甲", "乙", "丙"]);
    expect(traces[0].hands).toEqual(traces[1].hands);
    const p = traces[0].hands.map((h) => h.progress);
    expect(p[0]).toBeGreaterThan(0);
    expect(p[0]).toBe(p[1]);
    expect(p[2]).toBe(0);
    expect(p[3]).toBeGreaterThan(0);
    expect(p[4]).toBe(0);
    expect(lines[0]).toMatchObject({
      points: 0,
      series: 2,
      setupShare: 1,
      opportunities: 2,
      efficiency: null,
    });
    expect(lines[1]).toMatchObject({
      hits: 2,
      progress: 0,
      points: 6,
      setupShare: null,
    });
    // 全队第 4 手命中、本人第 2 手，二人分享本题 5 个机会。
    expect(lines[1].efficiency).toBeCloseTo(0.7 * 0.4 + 0.3 * 0.6, 12);
    expect(lines[2]?.progress).toBeCloseTo(2 * p[1]);
    expect(lines.reduce((s, l) => s + l.rating, 0)).toBeCloseTo(3);
  });
  test("锁定系列不给线索，但猜中仍计；作废与本局未上场的席位都排除", () => {
    const q = first();
    q.guesses = [
      guess("甲", 1, male, { banned: true, franchise: true }),
      guess("乙", 2, null, { banned: true, correct: true }),
    ];
    q.outcomes = [{ entrantId: "红", kind: "exact", gain: 3, attempt: 2 }];
    const { lines, traces } = run({ ...first(), phase: "voided" }, q);
    expect(traces).toHaveLength(1);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      progress: 0,
      progressIndex: 1,
      series: 0,
      probes: 0,
      setupShare: null,
    });
    expect(lines[1]).toMatchObject({ points: 3, hits: 1, progress: 0 });
    expect(lines[1].efficiency).toBeCloseTo(0.7 * 0.8 + 0.3, 12);
  });
  test("没猜中才将系列分归给第一个有效定位者，重复角色不给第二次推进", () => {
    const q = first();
    q.guesses = [
      guess("甲", 1, male, { franchise: true }),
      guess("乙", 1, title, { franchise: true }),
    ];
    q.outcomes = [{ entrantId: "红", kind: "franchise", gain: 1, attempt: null }];
    const { lines } = run(q);
    expect(lines[0]).toMatchObject({ points: 1, hits: 0, series: 1 });
    expect(lines[1]).toMatchObject({ points: 0, progress: 0, series: 0 });
  });
  test("加时猜中与实际加分分开，局间换人按局计算，只有在场的题才进入分母", () => {
    const extra: Question = {
      game: 2,
      number: 2,
      guesses: [guess("备", 21, null, { correct: true }), guess("丙", 22, null)],
      outcomes: [
        { entrantId: "红", kind: "exact", gain: 0, attempt: 1 },
        { entrantId: "蓝", kind: "miss", gain: 0, attempt: null },
      ],
    };
    const { lines } = run(first(), extra);
    expect(lines.map((l) => l.questions)).toEqual([1, 1, 2, 1]);
    expect(lines[3]).toMatchObject({ points: 0, hits: 1, efficiency: 1 });
    expect(lines[3]?.resultIndex).toBeGreaterThan(0);
    expect(lines.reduce((sum, l) => sum + l.questions * l.rating, 0)).toBeCloseTo(5);
  });
  test("全场无分无信息为中性，先后手完全相同的反馈在队内只给一次", () => {
    const q = first();
    q.guesses = [guess("甲", 1, clues()), guess("乙", 2, clues()), guess("丙", 3, null)];
    q.outcomes = q.outcomes.map((o) => ({ ...o, kind: "miss", gain: 0, attempt: null }));
    expect(run(q).lines.every((l) => l.rating === 1 && l.efficiency === null)).toBe(true);
  });
  test("总榜只对单场未舍入结果按题数补一次平均，权重变化不改事实或旧场", () => {
    const q = first();
    const other = { ...match(q, { ...q, number: 2 }), id: "第二场" };
    const { players: total, matches } = calculateCEETournamentRating11(
      [match(q), other],
      reference
    );
    expect(matches[0]).toEqual(run(q));
    for (const [i, row] of total.entries()) {
      const n = CEE_TOURNAMENT_RATING_SMOOTHING;
      const sum = matches.reduce((s, m) => s + m.lines[i].rating * m.lines[i].questions, 0);
      expect(row.rating).toBeCloseTo((sum + n) / (3 + n));
      expect(row.questions).toBe(3);
    }
    const score = calculateCEETournamentRating11([match(q)], reference, 1).matches[0];
    const info = calculateCEETournamentRating11([match(q)], reference, 0).matches[0];
    expect(score.traces).toEqual(info.traces);
    expect(score.lines[1]?.rating).toBeGreaterThan(info.lines[1]!.rating);
    expect(score.lines[0]?.rating).toBeLessThan(info.lines[0]!.rating);
  });
  test("拒绝隐去得分归属、重复记账、缺结算和本方已答完的坏回放", () => {
    const q = first();
    expect(() => run({ ...q, phase: "guessing" })).toThrow("结算完整");
    expect(() => run({ ...q, guesses: q.guesses.slice(0, -1) })).toThrow("缺少得分归属");
    expect(() => run({ ...q, guesses: [...q.guesses, guess("甲", 5, male)] })).toThrow("已猜中");
    expect(() => calculateCEETournamentRating11([match(q), match(q)], reference)).toThrow(
      "比赛编号重复"
    );
    expect(() => calculateCEETournamentRating11([match(q)], reference, NaN)).toThrow("权重");
  });
});

describe("Rating1.1 正式模型", () => {
  test("全局无出手的队员和队伍不列，队友首手命中没有助攻机会", () => {
    const q = first();
    q.guesses = [guess("甲", 1, null, { correct: true })];
    q.outcomes = [
      { entrantId: "红", kind: "exact", gain: 3, attempt: 1 },
      { entrantId: "蓝", kind: "idle", gain: 0, attempt: null },
    ];
    const second = { ...q, number: 2, guesses: [guess("乙", 2, null, { correct: true })] };
    const { lines } = readCEETournamentRating11Match(match(q, second));
    expect(lines.map((line) => line.memberId)).toEqual(["甲", "乙"]);
    for (const line of lines)
      expect(line).toMatchObject({
        guesses: 1,
        questions: 2,
        hits: 1,
        opportunities: 0,
        setupIndex: 1,
        speedIndex: 1,
      });
    expect(
      readCEETournamentRating11Match(
        match({
          ...q,
          guesses: [],
          outcomes: [
            { entrantId: "红", kind: "idle", gain: 0, attempt: null },
            { entrantId: "蓝", kind: "idle", gain: 0, attempt: null },
          ],
        })
      ).lines
    ).toEqual([]);
  });

  test("同样是全队第 4 手命中，区分本人和队友消耗的次数，旧试算不变", () => {
    const a = first();
    const b = first();
    b.guesses[2] = guess("甲", 2, male);
    const one = run(a).lines[1];
    const two = run(b).lines[1];
    expect(two.points).toBe(one.points);
    expect(two.efficiency).toBeGreaterThan(one.efficiency!);
    for (const q of [a, b]) {
      const result = calculateCEETournamentRating11([match(q)], reference, 0.75);
      expect(result.matches[0].lines[1].efficiency).toBe(0.4);
    }
  });

  test("首手与后手按各自的信息量定标，单题助攻不因首手天然占优", () => {
    const q = first();
    q.guesses = [
      guess("甲", 1, male),
      guess("乙", 2, title),
      guess("备", 3, null, { correct: true }),
    ];
    q.outcomes = [{ entrantId: "红", kind: "exact", attempt: 3, gain: 3 }];
    const [a, b, solver] = run(q).lines;
    expect(a.progress).not.toEqual(b.progress);
    expect(a.setupShare).toBeCloseTo(0.5);
    expect(b.setupShare).toBeCloseTo(0.5);
    expect(solver.setupShare).toBeNull();
    q.guesses.splice(2, 0, guess("甲", 4, male));
    q.outcomes = [{ entrantId: "红", kind: "exact", attempt: 4, gain: 3 }];
    expect(run(q).lines[0].setupShare).toBeCloseTo(a.setupShare!);
  });

  test("首手命中快于末手机会，偶然一次的效率波动有限，同样命中少用机会不会降分", () => {
    const solve = (attempt: number) => {
      const q = first();
      q.guesses = [
        guess("甲", 1, null, { correct: true }),
        guess("丙", 2, null, { correct: true }),
      ];
      q.outcomes = [
        { entrantId: "红", kind: "exact", gain: 3, attempt },
        { entrantId: "蓝", kind: "exact", gain: 3, attempt: 3 },
      ];
      return readCEETournamentRating11Match(match(q)).lines;
    };
    const rows = [1, 2, 3, 4, 5].map(solve);
    for (const [i, [a, b]] of rows.entries()) {
      expect(a.speedIndex + b.speedIndex).toBeCloseTo(2, 10);
      expect(Math.abs(a.speedIndex - 1)).toBeLessThan(0.25);
      expect(a.setupIndex).toBe(1);
      if (i) expect(rows[i - 1][0].rating).toBeGreaterThan(a.rating);
    }
    expect(rows[0][0].speedIndex).toBeGreaterThan(1);
    expect(rows[2][0].speedIndex).toBe(1);
    expect(rows[4][0].speedIndex).toBeLessThan(1);
  });

  test("异步相邻输入和同步同轮不算队友命中的铺垫，旧版对照不依赖时序", () => {
    function timed(delay: number, round?: number) {
      const q = first();
      q.syncMode = round !== undefined;
      q.guesses = [
        guess("甲", 1, male, { createdAt: 500, syncRound: 1 }),
        guess("乙", 2, title, { createdAt: 500 + delay, syncRound: round ?? 1, correct: true }),
      ];
      q.outcomes = [{ entrantId: "红", kind: "exact", gain: 3, attempt: 2 }];
      return match(q);
    }
    const line = (replay: CEETournamentReplay11) => readCEETournamentRating11Match(replay).lines[0];
    expect(line(timed(1_499))).toMatchObject({ setup: 0, opportunities: 0, setupIndex: 1 });
    expect(line(timed(1_500))).toMatchObject({ setup: 1, opportunities: 1 });
    expect(line(timed(5_000, 1))).toMatchObject({ setup: 0, opportunities: 0 });
    expect(line(timed(20, 2))).toMatchObject({ setup: 0, opportunities: 0 });
    expect(line(timed(1_500, 2))).toMatchObject({ setup: 1, opportunities: 1 });
    expect(line(timed(50)).progress).toBeGreaterThan(0);
    const trial = calculateCEETournamentRating11([timed(50)], reference, 0.75);
    expect(trial.matches[0].lines[0]).toMatchObject({ setup: 1, opportunities: 1 });
  });

  test("无新增线索的范围冲突按人题封顶，同题继续猜不能稀释，逐手判据仅留在离线明细", () => {
    const q = first();
    const outside = clues({ gender: { value: "female", comparison: "no" } });
    q.guesses = [
      guess("甲", 1, male, { createdAt: 1_000 }),
      guess("乙", 2, outside, { createdAt: 6_000 }),
      guess("乙", 3, outside, { createdAt: 6_100 }),
      guess("乙", 4, male, { createdAt: 6_200 }),
      guess("备", 5, male, { createdAt: 7_000 }),
    ];
    q.syncMode = false;
    q.outcomes = [{ entrantId: "红", kind: "miss", gain: 0, attempt: null }];
    const replay = match(q);
    const { lines, traces } = readCEETournamentRating11Match(replay);
    const [firstProbe, repeated, consistent] = lines;
    expect(firstProbe).toMatchObject({ disciplineQuestions: 0, conflicts: 0, setupIndex: 1 });
    expect(repeated).toMatchObject({ disciplineQuestions: 1, conflicts: 1, opportunities: 0 });
    expect(consistent).toMatchObject({ disciplineQuestions: 1, conflicts: 0 });
    expect(repeated.setupIndex).toBeLessThan(1);
    expect(repeated.setupIndex).toBeGreaterThan(1 - 0.25 / 7);
    expect(repeated.setupIndex + consistent.setupIndex).toBeCloseTo(2, 10);
    expect(traces[0].hands.filter((h) => h.conflict).map((h) => h.evidence)).toEqual([
      ["gender"],
      ["gender"],
    ]);
    expect(lines.every((line) => !("evidence" in line))).toBe(true);
    const baseline = calculateCEETournamentRating11([replay], undefined, 0.75);
    expect(baseline.matches[0].traces[0].hands[1]).not.toHaveProperty("evidence");
    expect(baseline.matches[0].lines[1].conflicts).toBe(0);
  });

  test("双项试算保留原得分，正式版只收窄指数，不改个人赛果", () => {
    const replay = match(first());
    const formal = calculateCEETournamentRating11([replay], reference).matches[0].lines;
    const baseline = calculateCEETournamentRating11([replay], reference, 0.75).matches[0].lines;
    for (const [i, line] of formal.entries()) {
      const old = baseline[i];
      expect(line.resultIndex).toBeCloseTo(1 + 0.5 * (old.resultIndex - 1), 12);
      expect(line.points).toBe(old.points);
      expect(line.hits).toBe(old.hits);
      expect(old.rating).toBe(0.75 * old.resultIndex + 0.25 * old.progressIndex);
    }
  });

  test("BO3 分局按整场折算，换人后个人的分局贡献之和还原整场", () => {
    const second = first();
    second.guesses = [
      guess("备", 3, title),
      guess("乙", 1, male, { correct: true }),
      guess("丙", 1, title),
    ];
    second.outcomes = [{ entrantId: "红", kind: "exact", gain: 3, attempt: 2 }, second.outcomes[1]];
    const third = first();
    third.guesses = [guess("甲", 1, title), guess("丙", 2, male, { correct: true })];
    third.outcomes = [
      { entrantId: "红", kind: "miss", gain: 0, attempt: null },
      { entrantId: "蓝", kind: "exact", gain: 3, attempt: 1 },
    ];
    const replay = match(
      first(),
      { ...second, game: 2, number: 2 },
      { ...third, game: 3, number: 3 }
    );
    const { lines, games } = readCEETournamentRating11Match(replay);
    expect(lines).toEqual(calculateCEETournamentRating11([replay]).matches[0].lines);
    expect(games.map((g) => g.game)).toEqual([1, 2, 3]);
    expect(games[1].lines.map((l) => l.memberId)).toEqual(["乙", "丙", "备"]);
    for (const section of games.flatMap((game) => game.lines)) {
      if (!section.hits) expect(section.speedIndex).toBe(1);
      if (!section.opportunities) expect(section.setupIndex).toBe(1);
    }
    for (const units of ["speedUnits", "setupUnits", "progressUnits", "resultUnits"] as const) {
      expect(lines.reduce((sum, item) => sum + item[units], 0)).toBeCloseTo(
        lines.reduce((sum, item) => sum + item.questions, 0),
        10
      );
    }
    for (const row of lines) {
      const entries = games.flatMap((game) =>
        game.lines.filter((l) => l.memberId === row.memberId)
      );
      for (const key of [
        "questions",
        "resultUnits",
        "progressUnits",
        "speedUnits",
        "setupUnits",
      ] as const)
        expect(entries.reduce((total, section) => total + section[key], 0)).toBeCloseTo(
          row[key],
          10
        );
    }
  });
});
