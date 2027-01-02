import type { CEETournamentAnswerPopularity } from "@bakagame/shared";

// ==================== 题目角色的人气区间 ====================
// 只管系统抽题。整段不写是沿用上一级，两头都是 null 才是明确不限，两者不能混用。

/** 明确不限：阶段或单场用它取消上一级的区间。 */
export const UNLIMITED_POPULARITY: CEETournamentAnswerPopularity = { min: null, max: null };

export const isUnlimitedPopularity = (range: CEETournamentAnswerPopularity | undefined): boolean =>
  !range || (range.min === null && range.max === null);

const MALFORMED = -1;
/**
 * 把一格里的文字读成数，留空是 null。读不懂的换成一个过不了校验的数：
 * 当成留空就悄悄变成不限了，NaN 与无穷大存进草稿也会变成 null。
 */
export function parsePopularity(text: string): number | null {
  const typed = text.normalize("NFKC").trim();
  if (!typed) return null;
  return /^\d+$/.test(typed) ? Math.min(Number(typed), Number.MAX_VALUE) : MALFORMED;
}

/** 这一头填得对不对；留空也对。 */
export const validPopularity = (value: number | null): boolean =>
  value === null || (Number.isSafeInteger(value) && value >= 0);

/** 区间填错在哪里；没有问题为 null。 */
export function popularityProblem(range: CEETournamentAnswerPopularity | undefined): string | null {
  if (!range) return null;
  const { min, max } = range;
  if (!validPopularity(min) || !validPopularity(max)) {
    return [min, max].some((value) => value !== null && value > Number.MAX_SAFE_INTEGER)
      ? "人气的数字太大了"
      : "人气只能填 0 或正整数，不限就留空";
  }
  return min !== null && max !== null && min > max ? "最低人气不能高于最高人气" : null;
}

/** 区间的说法；不限为 null。 */
export function popularityText(range: CEETournamentAnswerPopularity | undefined): string | null {
  if (!range) return null;
  const { min, max } = range;
  if (min === null) return max === null ? null : `角色人气不高于 ${max}`;
  if (max === null) return `角色人气不低于 ${min}`;
  return min === max ? `角色人气正好 ${min}` : `角色人气 ${min}–${max}`;
}
