import type { CEETournamentMatchResult } from "@bakagame/shared";

// ==================== 安排与裁定一场对局 ====================

export const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export interface MatchWindow {
  startAt: number;
  endAt: number;
}
/** 主办方没说就先留这么久。 */
export const DEFAULT_LENGTH_MS = 3 * HOUR_MS;

/** 下一个整点；赛事还没开始的从开始那一刻起。 */
export function nextStart(now: number, tournamentStartAt: number): number {
  const hour = new Date(now);
  hour.setMinutes(60, 0, 0);
  return Math.max(hour.getTime(), tournamentStartAt);
}

/** 改开打时间时结束时间跟着挪，留的时长不变。 */
export const moveStart = ({ startAt, endAt }: MatchWindow, next: number): MatchWindow => ({
  startAt: next,
  endAt: next + Math.max(endAt - startAt, MINUTE_MS),
});

export function windowProblem({ startAt, endAt }: MatchWindow, now: number): string | null {
  if (startAt >= endAt) return "结束时间要晚于开打时间";
  if (endAt <= now) return "结束时间已经过了";
  return null;
}

/** 一批对局依次开打：每场隔 `everyMinutes`，各留 `lastMinutes`；间隔为 0 就是同时开打。 */
export const batchWindows = (
  count: number,
  {
    startAt,
    everyMinutes,
    lastMinutes,
  }: {
    startAt: number;
    everyMinutes: number;
    lastMinutes: number;
  }
): MatchWindow[] =>
  Array.from({ length: count }, (_, index) => {
    const at = startAt + index * everyMinutes * MINUTE_MS;
    return { startAt: at, endAt: at + lastMinutes * MINUTE_MS };
  });

// ---------- 裁定 ----------

/** 正在填的裁定：各方从高到低的次序、哪几方与前一名并列、原因。一对一还没选谁赢时没有次序。 */
export interface AwardDraft {
  order: string[] | null;
  tied: ReadonlySet<string>;
  note: string;
}

/** 一对一不替人先选好谁赢；改判的从现在的结果改起。 */
export const awardDraft = (
  entrantIds: readonly string[],
  before: Pick<CEETournamentMatchResult, "ranking" | "note"> | null
): AwardDraft => ({
  order: before?.ranking.flat() ?? (entrantIds.length === 2 ? null : [...entrantIds]),
  tied: new Set(before?.ranking.flatMap((batch) => batch.slice(1))),
  note: before?.note ?? "",
});

export function awardProblem({ order, note }: AwardDraft): string | null {
  if (!order) return "先选谁赢";
  return note.trim() ? null : "写一下原因";
}

/** 排好的次序换成从高到低的几批；`tied` 里的与排在前面的那一方并列，名次线上的不算。 */
export function rankingOf(
  order: readonly string[],
  tied: ReadonlySet<string>,
  cuts: readonly number[]
): string[][] {
  const ranking: string[][] = [];
  for (const [index, id] of order.entries()) {
    if (index > 0 && tied.has(id) && !cuts.includes(index)) ranking.at(-1)!.push(id);
    else ranking.push([id]);
  }
  return ranking;
}
