import { describe, expect, test } from "bun:test";
import {
  assessCEETournamentDiscipline11 as assess,
  canUseCEETournamentClue11 as canUse,
} from "../src/domain/tournament/CEETournamentDiscipline11";
import type { CEETournamentQuestion11 } from "../src/domain/tournament/CEETournamentRating11";
import type { CEETournamentFeedback11 } from "../src/domain/tournament/CEETournamentProgress11";

type Guess = CEETournamentQuestion11["guesses"][number];
const unknown = { comparison: "?", value: "?" } as const;
function feedback(data: Partial<CEETournamentFeedback11>): CEETournamentFeedback11 {
  return {
    gender: unknown,
    popularity: unknown,
    rating: unknown,
    appearancesCount: unknown,
    earliestAppearance: unknown,
    latestAppearance: unknown,
    tags: [],
    extraTags: [],
    sharedAppearances: [],
    ...data,
  };
}
const male = feedback({ gender: { value: "male", comparison: "yes" } });
const female = feedback({ gender: { value: "female", comparison: "no" } });
const lead: Guess = {
  playerId: "a",
  entrantId: "red",
  characterId: 1,
  correct: false,
  banned: false,
  createdAt: 10_000,
  syncRound: 1,
  franchise: false,
  feedback: male,
};
const follow: Guess = {
  ...lead,
  playerId: "b",
  characterId: 2,
  createdAt: 15_000,
  syncRound: 2,
  feedback: female,
};
const question = (...guesses: Guess[]): CEETournamentQuestion11 => ({
  number: 1,
  game: 1,
  guesses,
  outcomes: [],
  syncMode: false,
});
const check = (first: Partial<Guess>, second: Partial<Guess>, progress = 0) =>
  assess(question({ ...lead, ...first }, { ...follow, ...second }), 1, progress);

describe("团队协作只看本方当时明确可用的线索", () => {
  test("近同时提交不追责，逐手核对较早的队友反馈", () => {
    expect(check({}, { createdAt: 14_999 }).opportunity).toBe(false);
    expect(check({}, {})).toEqual({ opportunity: true, conflict: true, evidence: ["gender"] });
    const q = question(lead, { ...lead, createdAt: 14_800, feedback: female }, follow);
    expect(assess(q, 2, 0).conflict).toBe(true);
    expect(assess(q, 0, 0).opportunity).toBe(false);
  });
  test("排除本人、对手、禁猜、隐藏线索、未记录时间和未知值", () => {
    for (const other of [
      { playerId: "b" },
      { entrantId: "blue" },
      { banned: true },
      { feedback: null },
      { feedback: feedback({}) },
      { createdAt: undefined },
      { correct: true },
    ])
      expect(check(other, {}).opportunity).toBe(false);
    for (const other of [
      { correct: true },
      { banned: true },
      { createdAt: undefined },
      { feedback: null },
      { feedback: feedback({ gender: { value: "?", comparison: "no" } }) },
    ])
      expect(check({}, other).opportunity).toBe(false);
  });
  test("试探若有新增信息或有效系列贡献就不记冲突", () => {
    expect(check({}, {}, 0.00001).conflict).toBe(false);
    expect(check({}, { franchise: true }).conflict).toBe(false);
    expect(check({}, { feedback: male }).conflict).toBe(false);
    expect(check({ feedback: female }, { feedback: male }).conflict).toBe(false);
  });
  test("年份合并去重，宽范围、贴边、单项人气偏差都不记", () => {
    const year = (value: number, comparison: "=" | "-" | "--" | "++" = "=") =>
      feedback({
        earliestAppearance: { value, comparison },
        latestAppearance: { value, comparison },
      });
    const flags = (a: CEETournamentFeedback11, b: CEETournamentFeedback11) =>
      check({ feedback: a }, { feedback: b });
    expect(flags(year(2001), year(2025, "++")).evidence).toEqual(["year"]);
    expect(flags(year(2001, "--"), year(1995, "--")).opportunity).toBe(false);
    expect(flags(year(2001, "-"), year(2004, "++")).conflict).toBe(false);
    expect(flags(year(2001, "-"), year(1995, "--")).conflict).toBe(true);
    const pop = feedback({ popularity: { value: 100, comparison: "=" } });
    const off = feedback({ popularity: { value: 800, comparison: "++" } });
    expect(flags(pop, off).opportunity).toBe(false);
    expect(
      flags(
        { ...pop, appearancesCount: { value: 2, comparison: "=" } },
        { ...off, appearancesCount: { value: 10, comparison: "++" } }
      ).conflict
    ).toBe(true);
  });
  test("同步需跨轮，铺垫容许命中者早先的贡献作分母，旧试算不追溯冲突", () => {
    const q = { ...question(lead, follow), syncMode: true };
    expect(canUse(q, lead, { ...follow, syncRound: 1 }, "discipline")).toBe(false);
    expect(canUse(q, lead, { ...follow, syncRound: 1 }, "setup")).toBe(false);
    expect(canUse(q, lead, { ...follow, createdAt: 11_499 }, "setup")).toBe(false);
    expect(canUse(q, lead, { ...follow, createdAt: 11_500, playerId: "a" }, "setup")).toBe(true);
    const prev = { ...lead, createdAt: undefined },
      next = { ...follow, createdAt: undefined };
    expect(canUse(q, prev, next, "setup")).toBe(true);
    expect(canUse(q, prev, next, "discipline")).toBe(false);
  });
});
