import { describe, expect, test } from "bun:test";
import {
  buildCEEFeedback,
  calculateCEEWinnerScore,
  calculateCEESetterScore,
  validateCEESettings,
} from "../src/domain/CEERules";
import { createDefaultCEESettings, type CEECharacterView } from "../src/shared/CEE";
import { judgeCEEGuess } from "../src/domain/CEERound";
import { withholdCEETournamentClues } from "../src/domain/tournament/CEETournamentClues";
import { ceeTournamentCloseness } from "../src/domain/tournament/CEETournamentTally";
const character = (id: number): CEECharacterView => ({
  id,
  name: `角色${id}`,
  nameCn: `角色${id}`,
  gender: "female",
  popularity: 100,
  summary: "",
  appearances: [{ id: 1, name: "作品", nameCn: "作品", year: 2020, rating: 8, ratingCount: 100 }],
  highestRating: 8,
  earliestAppearance: 2020,
  latestAppearance: 2020,
  subjectTags: ["校园", "奇幻"],
  characterTags: ["黑发"],
  voiceActors: ["声优甲"],
  metaTags: ["校园"],
  comparisonAppearances: [{ id: 1, name: "作品", nameCn: "作品" }],
  extraTags: [],
});
describe("CEE 玩法规则", () => {
  test("额外游戏关系计入作品命中但不改变可见作品数量与评分，外部标签只按同分区比较", () => {
    const answer = {
      ...character(1),
      comparisonAppearances: [
        { id: 10, name: "动画甲", nameCn: "动画甲" },
        { id: 284157, name: "原神", nameCn: "原神" },
      ],
      extraTags: [
        { section: "属性", tags: ["风"] },
        { section: "武器", tags: ["单手剑"] },
      ],
    };
    const guess = {
      ...character(2),
      appearances: [
        { id: 11, name: "动画乙", nameCn: "动画乙", year: 2021, rating: 7, ratingCount: 30 },
      ],
      comparisonAppearances: [
        { id: 11, name: "动画乙", nameCn: "动画乙" },
        { id: 284157, name: "原神", nameCn: "原神" },
      ],
      extraTags: [
        { section: "属性", tags: ["风", "水"] },
        { section: "武器", tags: ["弓"] },
        { section: "所属", tags: ["单手剑"] },
      ],
    };
    const feedback = buildCEEFeedback(guess, answer, createDefaultCEESettings());
    expect(feedback.sharedAppearances).toEqual([{ id: 284157, name: "原神", nameCn: "原神" }]);
    expect(feedback.appearancesCount).toEqual({ value: 1, comparison: "=" });
    expect(feedback.rating.value).toBe(8);
    expect(feedback.extraTags).toEqual([
      {
        section: "属性",
        tags: [
          { text: "风", matched: true },
          { text: "水", matched: false },
        ],
      },
      { section: "武器", tags: [{ text: "弓", matched: false }] },
      { section: "所属", tags: [{ text: "单手剑", matched: false }] },
    ]);
    expect(feedback.tags.some((tag) => tag.text === "风")).toBe(false);
  });

  test("数值反馈保留原版近似档和箭头所需方向", () => {
    const guess = { ...character(2), popularity: 120, highestRating: 9, earliestAppearance: 2017 };
    const feedback = buildCEEFeedback(guess, character(1), createDefaultCEESettings());
    expect(feedback.popularity.comparison).toBe("+");
    expect(feedback.rating.comparison).toBe("+");
    expect(feedback.earliestAppearance.comparison).toBe("--");
    expect(feedback.sharedAppearances.map((value) => value.id)).toEqual([1]);
  });
  test("共同标签先取交集再补足，声优不受标签数量截断", () => {
    const settings = { ...createDefaultCEESettings(), subjectTagNum: 1, characterTagNum: 0 };
    const feedback = buildCEEFeedback(
      { ...character(2), subjectTags: ["推理", "校园"] },
      character(1),
      settings
    );
    expect(feedback.tags).toEqual([
      { text: "校园", matched: true, hidden: false, kind: "subject" },
      { text: "声优甲", matched: true, hidden: false, kind: "voice" },
    ]);
  });
  test("同名标签按各类名额入选后合并命中，声优维持原顺序", () => {
    const guess = {
      ...character(2),
      subjectTags: ["中二病", "科幻"],
      characterTags: ["红发", "中二病", "眼镜"],
      voiceActors: ["声优乙", "声优甲", "科幻"],
    };
    const answer = { ...character(1), characterTags: ["中二病"], voiceActors: ["声优甲", "科幻"] };
    const settings = { ...createDefaultCEESettings(), subjectTagNum: 2, characterTagNum: 1 };
    const feedback = buildCEEFeedback(guess, answer, settings);
    expect(feedback.tags.map(({ text, matched }) => [text, matched])).toEqual([
      ["中二病", true],
      ["科幻", true],
      ["声优乙", false],
      ["声优甲", true],
    ]);
    const separate = judgeCEEGuess(guess, answer, settings, "byKind");
    const project = (clues: Parameters<typeof withholdCEETournamentClues>[1]) =>
      withholdCEETournamentClues(separate.feedback, clues).tags;
    expect(project(["characterTags"])).toEqual([
      { text: "中二病", matched: true, hidden: false, kind: "character" },
    ]);
    expect(project(["subjectTags"]).map((tag) => tag.matched)).toEqual([false, false]);
    expect(project(["subjectTags", "characterTags", "voiceActors"])).toEqual(feedback.tags);
    expect(project([])).toEqual([]);
    expect(ceeTournamentCloseness(separate, false)).toBe(
      ceeTournamentCloseness({ correct: false, feedback }, false)
    );
    expect(project(["subjectTags"]).map((tag) => tag.matched)).toEqual([false, false]);
    expect(
      buildCEEFeedback(guess, answer, { ...settings, characterTagNum: 0 }).tags[0]?.matched
    ).toBe(false);
  });
  test("未知年份双方相同而未知评分始终未知", () => {
    const unknown = { ...character(1), highestRating: -1, earliestAppearance: -1 };
    const feedback = buildCEEFeedback(unknown, unknown, createDefaultCEESettings());
    expect(feedback.earliestAppearance).toEqual({ value: "?", comparison: "=" });
    expect(feedback.rating).toEqual({ value: -1, comparison: "?" });
  });
  test("每位胜者独立计奖，并列只共享基础分", () => {
    expect(calculateCEEWinnerScore(1, 10, 3)).toEqual({
      base: 3,
      firstGuess: 12,
      quickGuess: 0,
      score: 15,
    });
    expect(calculateCEEWinnerScore(3, 10, 3)).toEqual({
      base: 3,
      firstGuess: 0,
      quickGuess: 2,
      score: 5,
    });
    expect(calculateCEEWinnerScore(5, 10, 2).score).toBe(3);
    expect(calculateCEEWinnerScore(6, 10, 2).score).toBe(2);
  });
  test("无人猜中与大赢家的出题奖惩", () => {
    const settings = {
      nonstop: true,
      totalPlayers: 5,
      winnerCount: 0,
      firstWinnerAttempts: 0,
      maxAttempts: 10,
      bigWinnerScore: 0,
    };
    expect(calculateCEESetterScore(settings)).toEqual({ score: -6, reason: "无人猜中" });
    expect(calculateCEESetterScore({ ...settings, bigWinnerScore: 17 })).toEqual({
      score: -8,
      reason: "纯在送分",
    });
  });
  test("拒绝倒置年份与无法解锁的提示", () => {
    expect(() => validateCEESettings({ ...createDefaultCEESettings(), startYear: 2100 })).toThrow(
      "起始年份不能晚于结束年份"
    );
    expect(() => validateCEESettings({ ...createDefaultCEESettings(), useHints: [11] })).toThrow(
      "提示阈值不能超过猜测次数"
    );
  });
});
