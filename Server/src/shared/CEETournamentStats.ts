// ==================== 赛事数据与 Rating ====================
// 每场对局按选手记一行，榜单、单场数据与预测结算都由这些行算出：服务端结算与客户端按阶段筛选用同一套算法。
// 不依赖 schema，可以进浏览器首屏包。

/** Rating 的五项构成：猜中、推进、影响力、参与、效率。 */
export const CEE_TOURNAMENT_RATING_WEIGHTS = {
  hits: 0.35,
  push: 0.25,
  impact: 0.2,
  helped: 0.1,
  speed: 0.1,
} as const;
export type CEETournamentRatingPart = keyof typeof CEE_TOURNAMENT_RATING_WEIGHTS;
export type CEETournamentRatingParts = Record<CEETournamentRatingPart, number>;
const PARTS = Object.keys(CEE_TOURNAMENT_RATING_WEIGHTS) as CEETournamentRatingPart[];

/** 算赛事 Rating 时另补这么多题的平均表现：只打过一两题的人不会冲到榜首。 */
export const CEE_TOURNAMENT_RATING_SMOOTHING = 10;

/** 与 HLTV 同样的两道线：到了 GOOD 算打得好，到了 POOR 算没打好，中间是平均水平。 */
export const CEE_TOURNAMENT_RATING_GOOD = 1.05;
export const CEE_TOURNAMENT_RATING_POOR = 0.95;

/** 可以累加的各项数据，只算正常结算的题。 */
export interface CEETournamentStats {
  /** 他这一方参加的题数；作废的、加赛里没上场的不算。 */
  questions: number;
  guesses: number;
  hits: number;
  /** 本方没猜中，由他第一个猜到同系列的题数。 */
  franchise: number;
  /** 队友猜中，而他推进了不少的题数。 */
  assists: number;
  /** 各方里最先猜中。 */
  firsts: number;
  /** 只有本方猜中，由他猜出来。 */
  soles: number;
  /** 用本方最后一次机会猜中。 */
  clutches: number;
  /** 一场里最长连着猜中几题；累加时取最大。 */
  streak: number;
  /** 推进值：一题里本方离答案又近了多少，记在推进的人头上，全队一题最多 100。 */
  push: number;
  /** 出了力的题数：猜中、同系列、助攻，或推进过半。 */
  helped: number;
  /** 猜中的那些题一共用了几次机会、多少毫秒。 */
  hitAttempts: number;
  hitMs: number;
  /** 五项构成按题目难易折算后的合计：没几个人猜中的题分量重，人人都中的题分量轻。 */
  parts: CEETournamentRatingParts;
}
/** 一名选手在一场对局里的数据；整场一次都没猜过的人不列。 */
export interface CEETournamentStatLine extends CEETournamentStats {
  memberId: string;
  entrantId: string;
  /** 单场 Rating。打的过程中随时在变，赛果一出就定下来，之后别的对局不会再改动它。 */
  rating: number;
}
/** 一场或其中一局的数据。 */
export interface CEETournamentStatSheet {
  /** 正常结算的题数。 */
  questions: number;
  lines: CEETournamentStatLine[];
}
export interface CEETournamentGameStats extends CEETournamentStatSheet {
  /** 第几局，从 1 起。 */
  game: number;
}
export interface CEETournamentMatchStats extends CEETournamentStatSheet {
  matchId: string;
  /** 不止一局有数据时，每局再各列一份，Rating 与整场同一把尺子；其余为空。 */
  games: CEETournamentGameStats[];
}

/**
 * 推送里一行一个数组：成员、参赛方、Rating，再依次是各项数据与五项构成。
 * 大赛有上千行，每行都带着键名要多占两倍多的流量；用 `unpackCEETournamentLines` 还原。
 */
export type CEETournamentPackedLine = [memberId: string, entrantId: string, ...values: number[]];
export interface CEETournamentPackedTotals extends Omit<
  CEETournamentMatchStats,
  "lines" | "games"
> {
  lines: CEETournamentPackedLine[];
}
/** 单看一场时另带各局。 */
export interface CEETournamentPackedStats extends CEETournamentPackedTotals {
  games: (Omit<CEETournamentGameStats, "lines"> & { lines: CEETournamentPackedLine[] })[];
}
/** 「数据」页：打完的各场，次序同对局列表。表演赛不算进赛事数据，不在内。 */
export interface CEETournamentStatsView {
  tournamentId: string;
  matches: CEETournamentPackedTotals[];
}

export const blankCEETournamentStats = (): CEETournamentStats => ({
  questions: 0,
  guesses: 0,
  hits: 0,
  franchise: 0,
  assists: 0,
  firsts: 0,
  soles: 0,
  clutches: 0,
  streak: 0,
  push: 0,
  helped: 0,
  hitAttempts: 0,
  hitMs: 0,
  parts: { hits: 0, push: 0, helped: 0, impact: 0, speed: 0 },
});
export function sumCEETournamentStats(rows: readonly CEETournamentStats[]): CEETournamentStats {
  const total = blankCEETournamentStats();
  for (const row of rows) {
    for (const key of SUMMED) total[key] += row[key];
    total.streak = Math.max(total.streak, row.streak);
    for (const part of PARTS) total.parts[part] += row.parts[part];
  }
  return total;
}
const SUMMED = [
  "questions",
  "guesses",
  "hits",
  "franchise",
  "assists",
  "firsts",
  "soles",
  "clutches",
  "push",
  "helped",
  "hitAttempts",
  "hitMs",
] as const satisfies readonly (keyof CEETournamentStats)[];

const COLUMNS = [...SUMMED, "streak"] as const;
const packLines = (lines: readonly CEETournamentStatLine[]): CEETournamentPackedLine[] =>
  lines.map(({ memberId, entrantId, rating, parts, ...line }) => [
    memberId,
    entrantId,
    rating,
    ...COLUMNS.map((key) => line[key]),
    ...PARTS.map((part) => parts[part]),
  ]);
export const packCEETournamentTotals = ({
  matchId,
  questions,
  lines,
}: CEETournamentMatchStats): CEETournamentPackedTotals => ({
  matchId,
  questions,
  lines: packLines(lines),
});
export const packCEETournamentStats = (
  stats: CEETournamentMatchStats
): CEETournamentPackedStats => ({
  ...packCEETournamentTotals(stats),
  games: stats.games.map(({ lines, ...game }) => ({ ...game, lines: packLines(lines) })),
});
export const unpackCEETournamentLines = (
  lines: readonly CEETournamentPackedLine[]
): CEETournamentStatLine[] =>
  lines.map(([memberId, entrantId, rating, ...values]) => {
    const line: CEETournamentStatLine = {
      ...blankCEETournamentStats(),
      memberId,
      entrantId,
      rating: rating!,
    };
    COLUMNS.forEach((key, index) => (line[key] = values[index]!));
    PARTS.forEach((part, index) => (line.parts[part] = values[COLUMNS.length + index]!));
    return line;
  });

/** 平均每题的五项表现，也就是 Rating 1.00 的那把尺子；一题都没打过时全为 0。 */
export function ceeTournamentBaseline(
  rows: readonly CEETournamentStats[]
): CEETournamentRatingParts {
  const { questions, parts } = sumCEETournamentStats(rows);
  return Object.fromEntries(
    PARTS.map((part) => [part, questions > 0 ? parts[part] / questions : 0])
  ) as CEETournamentRatingParts;
}

/**
 * Rating：五项各除以平均再加权，1.00 即平均水平。`smoothing` 是另补几题的平均表现。
 * 大家都是 0 的一项分不出高下，按平均算。
 */
export function rateCEETournament(
  { questions, parts }: Pick<CEETournamentStats, "questions" | "parts">,
  baseline: CEETournamentRatingParts,
  smoothing = 0
): number {
  const counted = questions + smoothing;
  if (counted === 0) return 0;
  let rating = 0;
  for (const part of PARTS) {
    const average = baseline[part];
    const own = (parts[part] + smoothing * average) / counted;
    rating += CEE_TOURNAMENT_RATING_WEIGHTS[part] * (average > 0 ? own / average : 1);
  }
  return Math.round(rating * 100) / 100;
}

/** 榜上能排序、也能拿来开预测的各项。 */
export const CEE_TOURNAMENT_METRICS = [
  "rating",
  "hits",
  "hitRate",
  "push",
  "helpRate",
  "firsts",
  "soles",
  "clutches",
  "assists",
  "streak",
] as const;
export type CEETournamentMetric = (typeof CEE_TOURNAMENT_METRICS)[number];

/** 按平均算的几项：打得越少越容易偏高或偏低，要够题数才排名次。 */
export const isCEETournamentAverageMetric = (metric: CEETournamentMetric): boolean =>
  metric === "rating" || metric === "hitRate" || metric === "push" || metric === "helpRate";
/** 按平均算的榜要打满几题才排名次：打得最多的人的四分之一，至少 3 题；大家都没打到时按最多的算。 */
export function ceeTournamentQuestionFloor(
  totals: readonly { readonly stats: Pick<CEETournamentStats, "questions"> }[]
): number {
  const most = Math.max(0, ...totals.map(({ stats }) => stats.questions));
  return Math.min(most, Math.max(3, Math.ceil(most / 4)));
}

const share = (part: number, questions: number) => (questions > 0 ? part / questions : 0);
/** 一项的取值：比率是 0 到 100 的百分数，推进是每题平均，都保留一位小数；其余是次数。 */
export function ceeTournamentMetricOf(
  stats: CEETournamentStats,
  rating: number,
  metric: CEETournamentMetric
): number {
  const tenths = (value: number) => Math.round(value * 10) / 10;
  switch (metric) {
    case "rating":
      return rating;
    case "hitRate":
      return tenths(share(stats.hits, stats.questions) * 100);
    case "helpRate":
      return tenths(share(stats.helped, stats.questions) * 100);
    case "push":
      return tenths(share(stats.push, stats.questions));
    default:
      return stats[metric];
  }
}

/** 一名选手在若干场里的合计。 */
export interface CEETournamentPlayerTotal {
  memberId: string;
  /** 打了几场。 */
  matches: number;
  stats: CEETournamentStats;
  rating: number;
}
/** 选手榜：把各场按人合起来，从高到低排。没打完的对局也算在内。 */
export function totalCEETournamentStats(
  matches: readonly Pick<CEETournamentMatchStats, "lines">[]
): CEETournamentPlayerTotal[] {
  const rows = new Map<string, CEETournamentStatLine[]>();
  for (const line of matches.flatMap(({ lines }) => lines))
    rows.set(line.memberId, [...(rows.get(line.memberId) ?? []), line]);
  const baseline = ceeTournamentBaseline([...rows.values()].flat());
  return [...rows]
    .map(([memberId, lines]) => {
      const stats = sumCEETournamentStats(lines);
      const rating = rateCEETournament(stats, baseline, CEE_TOURNAMENT_RATING_SMOOTHING);
      return { memberId, matches: lines.length, stats, rating };
    })
    .sort((left, right) => right.rating - left.rating || right.stats.hits - left.stats.hits);
}
