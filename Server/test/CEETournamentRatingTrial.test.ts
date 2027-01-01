import { describe, expect, test } from "bun:test";
import { compareCEENumericClue } from "../src/domain/CEERules";
import { CEE_TOURNAMENT_RATING_SMOOTHING } from "../src/shared/CEETournamentStats";
import {
  CEETrialKnowledge,
  type CEETrialReference,
  type TrialFeedback,
} from "../scripts/CEETournamentProgressTrial";
import { trialCEETournamentRating, type TrialMatch } from "../scripts/CEETournamentRatingTrial";

const reference: CEETrialReference = {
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
const clues = (data: Partial<TrialFeedback> = {}): TrialFeedback => ({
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
    const k = new CEETrialKnowledge(reference);
    const first = clues({ latestAppearance: { value: 2018, comparison: "-" } });
    const second = clues({ latestAppearance: { value: 2019, comparison: "=" } });
    const p = k.observe(first);
    expect(p.progress).toBeGreaterThan(0);
    expect(k.observe(first).progress).toBe(0);
    const q = k.observe(second);
    expect(q.progress).toBeGreaterThan(0);
    expect(p.progress + q.progress).toBeCloseTo(
      new CEETrialKnowledge(reference).observe(second).progress
    );
    expect(
      k.observe(clues({ earliestAppearance: { value: 2010, comparison: "=" } })).progress
    ).toBe(0);
  });
  test("相反方向的排除也有用，未知、隐藏、重复和已能推断的内容不重复给分", () => {
    const k = new CEETrialKnowledge(reference);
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
    const k = new CEETrialKnowledge(reference);
    const point = k.observe(clues({ popularity: { value: 500, comparison: "=" } }));
    expect(point.parts.popularity).toBeCloseTo(5);
    expect(k.observe(clues({ popularity: { value: 20, comparison: "=" } })).progress).toBe(0);
    expect(() => new CEETrialKnowledge({ ...reference, years: [] })).toThrow("参考分布");
    expect(() => new CEETrialKnowledge({ ...reference, popularity: [[10, -1]] })).toThrow("正整数");
  });
});

type Question = TrialMatch["questions"][number];
type Guess = Question["guesses"][number];
const players = ["甲", "乙", "丙", "备"].map((memberId) => ({
  memberId,
  name: memberId,
  entrantId: memberId === "丙" ? "蓝" : "红",
}));
const guess = (
  id: string,
  characterId: number,
  feedback: TrialFeedback | null,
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
const match = (...questions: Question[]): TrialMatch => ({
  id: "第一场",
  maxAttempts: 5,
  players,
  questions,
});
const run = (...questions: Question[]) =>
  trialCEETournamentRating([match(...questions)], reference).matches[0];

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
      efficiency: 0.4,
      setupShare: null,
    });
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
    expect(lines[1]).toMatchObject({ points: 3, hits: 1, progress: 0, efficiency: 0.8 });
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
    const { players: total, matches } = trialCEETournamentRating([match(q), other], reference);
    expect(matches[0]).toEqual(run(q));
    for (const [i, row] of total.entries()) {
      const n = CEE_TOURNAMENT_RATING_SMOOTHING;
      const sum = matches.reduce((s, m) => s + m.lines[i].rating * m.lines[i].questions, 0);
      expect(row.rating).toBeCloseTo((sum + n) / (3 + n));
      expect(row.questions).toBe(3);
    }
    const score = trialCEETournamentRating([match(q)], reference, 1).matches[0];
    const info = trialCEETournamentRating([match(q)], reference, 0).matches[0];
    expect(score.traces).toEqual(info.traces);
    expect(score.lines[1]?.rating).toBeGreaterThan(info.lines[1]!.rating);
    expect(score.lines[0]?.rating).toBeLessThan(info.lines[0]!.rating);
  });
  test("拒绝隐去得分归属、重复记账、缺结算和本方已答完的坏回放", () => {
    const q = first();
    expect(() => run({ ...q, phase: "guessing" })).toThrow("结算完整");
    expect(() => run({ ...q, guesses: q.guesses.slice(0, -1) })).toThrow("缺少得分归属");
    expect(() => run({ ...q, guesses: [...q.guesses, guess("甲", 5, male)] })).toThrow("已猜中");
    expect(() => trialCEETournamentRating([match(q), match(q)], reference)).toThrow("比赛编号重复");
    expect(() => trialCEETournamentRating([match(q)], reference, NaN)).toThrow("权重");
  });
});
