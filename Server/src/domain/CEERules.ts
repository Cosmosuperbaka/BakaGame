import type {
  CEECharacterView,
  CEEComparison,
  CEEFeedback,
  CEEFeedbackValue,
  CEESettings,
} from "../shared/CEE";
import { AppError } from "./Errors";

// TODO(CEE)：同步模式重新开放时移除此限制。只约束新开局，不能改写进行中对局和回放的冻结规则。
export const settingsForNewCEEGame = (settings: CEESettings): CEESettings =>
  settings.syncMode ? { ...settings, syncMode: false } : settings;

export function validateCEESettings(settings: CEESettings): void {
  if (settings.startYear > settings.endYear)
    throw new AppError("INVALID_SETTINGS", "起始年份不能晚于结束年份");
  if (settings.useIndex && settings.indexId === null)
    throw new AppError("INVALID_SETTINGS", "请先导入目录");
  if (settings.timeLimit !== 0 && settings.timeLimit < 15)
    throw new AppError("INVALID_SETTINGS", "每次时限至少十五秒，或关闭计时");
  if (
    settings.useHints.some((value) => value > settings.maxAttempts) ||
    settings.useImageHint > settings.maxAttempts
  ) {
    throw new AppError("INVALID_SETTINGS", "提示阈值不能超过猜测次数");
  }
}
function compareNumber(
  value: number,
  answer: number,
  equal: number,
  near: number,
  unknown = false
): CEEFeedbackValue {
  if (unknown && (value === -1 || answer === -1))
    return { value: value === -1 ? "?" : value, comparison: value === answer ? "=" : "?" };
  const diff = value - answer;
  const comparison: CEEComparison =
    Math.abs(diff) <= equal
      ? "="
      : diff > 0
        ? diff <= near
          ? "+"
          : "++"
        : diff >= -near
          ? "-"
          : "--";
  return { value, comparison };
}
/** 逐项比较也供回放分析使用，保证反推范围与实际箭头的边界一致。 */
export function compareCEENumericClue(
  field: "popularity" | "rating" | "appearancesCount" | "earliestAppearance" | "latestAppearance",
  value: number,
  answer: number
): CEEFeedbackValue {
  switch (field) {
    case "popularity":
      return compareNumber(value, answer, answer * 0.05, answer * 0.2);
    case "rating":
      return value === -1 || answer === -1
        ? { value, comparison: "?" }
        : compareNumber(value, answer, 0.3, 1);
    case "appearancesCount":
      return compareNumber(value, answer, 0, 2);
    case "earliestAppearance":
    case "latestAppearance":
      return compareNumber(value, answer, 0, 2, true);
  }
}
/** 各类先独立选满再合并。同名只占一个位置，任意已选来源命中就点亮。 */
export function mergeCEEFeedbackTags(tags: CEEFeedback["tags"]): CEEFeedback["tags"] {
  const byText = new Map<string, CEEFeedback["tags"][number]>();
  for (const tag of tags) {
    const first = byText.get(tag.text);
    if (!first) byText.set(tag.text, tag);
    else if (tag.matched && !first.matched) byText.set(tag.text, { ...first, matched: true });
  }
  return [...byText.values()];
}

export function buildCEEFeedback(
  guess: CEECharacterView,
  answer: CEECharacterView,
  settings: CEESettings,
  tagMode: "merged" | "byKind" = "merged"
): CEEFeedback {
  const answerIds = new Set(
    answer.comparisonAppearances.filter((item) => item.id > 0).map((item) => item.id)
  );
  const byId = guess.comparisonAppearances.filter((item) => item.id > 0 && answerIds.has(item.id));
  const answerNames = new Set(answer.appearances.map((item) => item.name));
  const sharedAppearances = byId.length
    ? byId
    : guess.appearances.filter((item) => answerNames.has(item.name));
  const tags: CEEFeedback["tags"] = [];
  const appendTags = (
    values: string[],
    answers: string[],
    limit: number,
    kind: "subject" | "character"
  ) => {
    const answerSet = new Set(answers);
    const matched = values.filter((value) => answerSet.has(value)).slice(0, limit);
    const selected = [...matched, ...values.filter((value) => !answerSet.has(value))].slice(
      0,
      limit
    );
    for (const text of selected)
      tags.push({ text, matched: answerSet.has(text), hidden: false, kind });
  };
  appendTags(guess.subjectTags, answer.subjectTags, settings.subjectTagNum, "subject");
  appendTags(guess.characterTags, answer.characterTags, settings.characterTagNum, "character");
  const answerVoices = new Set(answer.voiceActors);
  for (const text of guess.voiceActors)
    tags.push({ text, matched: answerVoices.has(text), hidden: false, kind: "voice" });
  return {
    gender: { value: guess.gender, comparison: guess.gender === answer.gender ? "yes" : "no" },
    popularity: compareCEENumericClue("popularity", guess.popularity, answer.popularity),
    rating: compareCEENumericClue("rating", guess.highestRating, answer.highestRating),
    appearancesCount: compareCEENumericClue(
      "appearancesCount",
      guess.appearances.length,
      answer.appearances.length
    ),
    earliestAppearance: compareCEENumericClue(
      "earliestAppearance",
      guess.earliestAppearance,
      answer.earliestAppearance
    ),
    latestAppearance: compareCEENumericClue(
      "latestAppearance",
      guess.latestAppearance,
      answer.latestAppearance
    ),
    sharedAppearances,
    tags: tagMode === "byKind" ? tags : mergeCEEFeedbackTags(tags),
    extraTags: guess.extraTags.map(({ section, tags }) => {
      const matched = new Set(answer.extraTags.find((item) => item.section === section)?.tags);
      return { section, tags: tags.map((text) => ({ text, matched: matched.has(text) })) };
    }),
  };
}
export function calculateCEEWinnerScore(
  attempts: number,
  maxAttempts: number,
  base: number,
  personalFavorite = false
) {
  const firstGuess = attempts === 1 || personalFavorite ? 12 : 0;
  const quickGuess = firstGuess
    ? 0
    : attempts >= 2 && attempts <= 3
      ? 2
      : attempts >= 4 && attempts <= Math.ceil(maxAttempts / 2)
        ? 1
        : 0;
  return { base, firstGuess, quickGuess, score: base + firstGuess + quickGuess };
}
export function calculateCEESetterScore(options: {
  nonstop: boolean;
  totalPlayers: number;
  winnerCount: number;
  firstWinnerAttempts: number;
  maxAttempts: number;
  bigWinnerScore: number;
}): { score: number; reason: string } {
  const { nonstop, totalPlayers, winnerCount, firstWinnerAttempts, maxAttempts, bigWinnerScore } =
    options;
  if (bigWinnerScore)
    return { score: -Math.max(1, Math.floor(bigWinnerScore / 2)), reason: "纯在送分" };
  if (nonstop) {
    const multiplier = Math.max(1, Math.ceil(totalPlayers / 2));
    if (!winnerCount) return { score: -2 * multiplier, reason: "无人猜中" };
    const rate = winnerCount / Math.max(1, totalPlayers);
    return {
      score: (rate <= 0.25 || rate >= 0.75 ? 1 : 2) * multiplier,
      reason: rate <= 0.25 ? "难度偏高" : rate >= 0.75 ? "难度偏低" : "难度适中",
    };
  }
  if (!winnerCount) return { score: -1, reason: "没人猜中" };
  if (firstWinnerAttempts <= 3) return { score: -1, reason: "太简单了" };
  return firstWinnerAttempts > maxAttempts / 2
    ? { score: 1, reason: "难度适中" }
    : { score: 0, reason: "" };
}
export function createCEEHints(summary: string, count: number, random: () => number): string[] {
  const sentences = summary
    .replaceAll("[mask]", "")
    .replaceAll("[/mask]", "")
    .split(/[。、，。！？ "\n]/u)
    .map((value) => value.trim())
    .filter(Boolean);
  const result: string[] = [];
  while (sentences.length && result.length < count)
    result.push(`……${sentences.splice(Math.floor(random() * sentences.length), 1)[0]}……`);
  return result;
}
