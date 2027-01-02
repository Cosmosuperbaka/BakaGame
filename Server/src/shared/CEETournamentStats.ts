// ==================== 赛事数据与 Rating ====================
// 每场对局按选手记一行，榜单、单场数据与预测结算都由这些行算出：服务端结算与客户端按阶段筛选用同一套算法。
// 不依赖 schema，可以进浏览器首屏包。

/**
 * Rating 的五项构成：猜中、摆动、效率、推进、参与。
 * 比重拿排位与多人房的真实对局检验过：在很宽的一片范围里都差不多准，取的是好记的整数。
 */
export const CEE_TOURNAMENT_RATING_WEIGHTS = {
  hits: 0.3,
  swing: 0.25,
  speed: 0.2,
  push: 0.15,
  helped: 0.1,
} as const;
export type CEETournamentRatingPart = keyof typeof CEE_TOURNAMENT_RATING_WEIGHTS;
export type CEETournamentRatingParts = Record<CEETournamentRatingPart, number>;
const PARTS = Object.keys(CEE_TOURNAMENT_RATING_WEIGHTS) as CEETournamentRatingPart[];

/** 使用冻结反馈分布的 Rating1.1。旧赛事没有这四列，仍按原五项计分。 */
export const CEE_TOURNAMENT_RATING_11_VERSION = "Rating1.1";
export const CEE_TOURNAMENT_RATING_11_WEIGHTS = {
  result: 0.45,
  progress: 0.3,
  speed: 0.1,
  setup: 0.15,
} as const;
export type CEETournamentWeights11 = Record<keyof typeof CEE_TOURNAMENT_RATING_11_WEIGHTS, number>;
export interface CEETournamentRating11 {
  /** 四项都是按场归一后未舍入的总量。汇总时按题数相加，只在最终展示补平均。 */
  resultUnits: number;
  progressUnits: number;
  speedUnits: number;
  setupUnits: number;
  /** 按题去重的团队协作观测次数。旧快照没有时不可当作观测为零。 */
  opportunities?: number;
  disciplineQuestions?: number;
  conflicts?: number;
}

/** 试算和正式统计共用的未舍入结果。整届或阶段的平滑只在汇总后做一次。 */
export function scoreCEETournament11(
  units: CEETournamentRating11,
  questions: number,
  padding: number,
  weights: CEETournamentWeights11 = CEE_TOURNAMENT_RATING_11_WEIGHTS
) {
  const index = (value: number) => (value + padding) / (questions + padding);
  const resultIndex = index(units.resultUnits);
  const progressIndex = index(units.progressUnits);
  const speedIndex = index(units.speedUnits);
  const setupIndex = index(units.setupUnits);
  return {
    resultIndex,
    progressIndex,
    speedIndex,
    setupIndex,
    rating:
      weights.result * resultIndex +
      weights.progress * progressIndex +
      weights.speed * speedIndex +
      weights.setup * setupIndex,
  };
}

/** 算赛事 Rating 时另补这么多题的平均表现：只打过一两题的人不会冲到榜首。 */
export const CEE_TOURNAMENT_RATING_SMOOTHING = 10;

/** 与 HLTV 同样的两道线：到了 GOOD 算打得好，到了 POOR 算没打好，中间是平均水平。 */
export const CEE_TOURNAMENT_RATING_GOOD = 1.05;
export const CEE_TOURNAMENT_RATING_POOR = 0.95;

/** 可以累加的各项数据，只算正常结算的题。 */
export interface CEETournamentStats {
  /** 他出过手的那几局里，本方参加的题数；作废的、加赛里没上场的不算。 */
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
  /** 摆动：每题让本方的赢面多了几成，逐题相加；别的方拿了分而本方没拿到时是负的。 */
  swing: number;
  /** 效率：猜中时本方的机会还剩几成，没猜中为 0，逐题相加。 */
  speed: number;
  /** 猜中的那些题一共用了几次机会、多少毫秒。 */
  hitAttempts: number;
  hitMs: number;
  /** 五项构成：这些题里做到的，各抵得上平均水平的几题。 */
  parts: CEETournamentRatingParts;
  rating11?: CEETournamentRating11;
}
/** 按题数累计的各项贡献，新版另有自己的四项总量。 */
export type CEETournamentRatingSum = Pick<CEETournamentStats, "questions" | "parts" | "rating11">;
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
 * 推送里一行一个数组：成员、参赛方、Rating、各项数据与原五项构成，启用新版时再附四项未舍入总量。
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
  swing: 0,
  speed: 0,
  hitAttempts: 0,
  hitMs: 0,
  parts: { hits: 0, swing: 0, speed: 0, push: 0, helped: 0 },
});
export function sumCEETournamentStats(rows: readonly CEETournamentStats[]): CEETournamentStats {
  const total = blankCEETournamentStats();
  if (rows.some((row) => Boolean(row.rating11) !== Boolean(rows[0]?.rating11)))
    throw new Error("同一份榜单不能混用两版 Rating");
  const hasObservations = rows.every(
    ({ rating11 }) =>
      rating11?.opportunities !== undefined &&
      rating11.disciplineQuestions !== undefined &&
      rating11.conflicts !== undefined
  );
  for (const row of rows) {
    for (const key of SUMMED) total[key] += row[key];
    if (row.rating11) {
      const sum = (total.rating11 ??= {
        resultUnits: 0,
        progressUnits: 0,
        speedUnits: 0,
        setupUnits: 0,
      });
      sum.resultUnits += row.rating11.resultUnits;
      sum.progressUnits += row.rating11.progressUnits;
      sum.speedUnits += row.rating11.speedUnits;
      sum.setupUnits += row.rating11.setupUnits;
      if (hasObservations) {
        sum.opportunities = (sum.opportunities ?? 0) + row.rating11.opportunities!;
        sum.disciplineQuestions =
          (sum.disciplineQuestions ?? 0) + row.rating11.disciplineQuestions!;
        sum.conflicts = (sum.conflicts ?? 0) + row.rating11.conflicts!;
      }
    }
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
  "swing",
  "speed",
  "hitAttempts",
  "hitMs",
] as const satisfies readonly (keyof CEETournamentStats)[];

const COLUMNS = [...SUMMED, "streak"] as const;
export const packCEETournamentLines = (
  lines: readonly CEETournamentStatLine[]
): CEETournamentPackedLine[] =>
  lines.map(({ memberId, entrantId, rating, parts, ...line }) => [
    memberId,
    entrantId,
    rating,
    ...COLUMNS.map((key) => line[key]),
    ...PARTS.map((part) => parts[part]),
    ...(line.rating11
      ? [
          line.rating11.resultUnits,
          line.rating11.progressUnits,
          line.rating11.speedUnits,
          line.rating11.setupUnits,
          ...(line.rating11.opportunities !== undefined &&
          line.rating11.disciplineQuestions !== undefined &&
          line.rating11.conflicts !== undefined
            ? [
                line.rating11.opportunities,
                line.rating11.disciplineQuestions,
                line.rating11.conflicts,
              ]
            : []),
        ]
      : []),
  ]);
export const packCEETournamentTotals = ({
  matchId,
  questions,
  lines,
}: CEETournamentMatchStats): CEETournamentPackedTotals => ({
  matchId,
  questions,
  lines: packCEETournamentLines(lines),
});
export const packCEETournamentStats = (
  stats: CEETournamentMatchStats
): CEETournamentPackedStats => ({
  ...packCEETournamentTotals(stats),
  games: stats.games.map(({ lines, ...game }) => ({
    ...game,
    lines: packCEETournamentLines(lines),
  })),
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
    const offset = COLUMNS.length + PARTS.length;
    if (values.length === offset + 4 || values.length === offset + 7)
      line.rating11 = {
        resultUnits: values[offset]!,
        progressUnits: values[offset + 1]!,
        speedUnits: values[offset + 2]!,
        setupUnits: values[offset + 3]!,
        ...(values.length === offset + 7 && {
          opportunities: values[offset + 4]!,
          disciplineQuestions: values[offset + 5]!,
          conflicts: values[offset + 6]!,
        }),
      };
    return line;
  });

/**
 * Rating：各版按对应的贡献总量计算，1.00 即平均水平。
 * 几场合在一起算，得到的正是各场 Rating 按题数的平均。`smoothing` 是另补几题的平均表现。
 */
export function rateCEETournament(
  { questions, parts, rating11 }: CEETournamentRatingSum,
  smoothing = 0
): number {
  const counted = questions + smoothing;
  if (counted === 0) return 0;
  if (rating11) {
    const { rating } = scoreCEETournament11(rating11, questions, smoothing);
    return Math.round(rating * 100) / 100;
  }
  const worth = PARTS.reduce(
    (sum, part) => sum + CEE_TOURNAMENT_RATING_WEIGHTS[part] * (parts[part] + smoothing),
    0
  );
  return Math.round((worth / counted) * 100) / 100;
}

/** 榜上能排序的各项：先是按平均算的，再是按次数算的。 */
export const CEE_TOURNAMENT_METRICS = [
  "rating",
  "hitRate",
  "swing",
  "speed",
  "push",
  "helpRate",
  "hits",
  "firsts",
  "soles",
  "clutches",
  "assists",
  "streak",
] as const;
export type CEETournamentMetric = (typeof CEE_TOURNAMENT_METRICS)[number];
/** 能拿来开预测的各项。摆动有正有负，猜高低的界线写不清楚，不开。 */
export const CEE_TOURNAMENT_BET_METRICS = CEE_TOURNAMENT_METRICS.filter(
  (metric) => metric !== "swing"
);
export type CEETournamentBetMetric = (typeof CEE_TOURNAMENT_BET_METRICS)[number];

/** 按平均算的几项：打得越少越容易偏高或偏低，要够题数才排名次。 */
const AVERAGES: readonly CEETournamentMetric[] = [
  "rating",
  "hitRate",
  "swing",
  "speed",
  "push",
  "helpRate",
];
export const isCEETournamentAverageMetric = (metric: CEETournamentMetric): boolean =>
  AVERAGES.includes(metric);
/** 按平均算的榜要打满几题才排名次：打得最多的人的四分之一，至少 3 题；大家都没打到时按最多的算。 */
export function ceeTournamentQuestionFloor(
  totals: readonly { readonly stats: Pick<CEETournamentStats, "questions"> }[]
): number {
  const most = Math.max(0, ...totals.map(({ stats }) => stats.questions));
  return Math.min(most, Math.max(3, Math.ceil(most / 4)));
}

const share = (part: number, questions: number) => (questions > 0 ? part / questions : 0);
/** 一项的取值：比率、摆动与效率是百分数，推进是每题平均，都保留一位小数；其余是次数。 */
export function ceeTournamentMetricOf(
  stats: CEETournamentStats,
  rating: number,
  metric: CEETournamentMetric
): number {
  // 末尾的 || 0 把 -0 变回 0：摆动会算出很小的负数。
  const tenths = (value: number) => Math.round(value * 10) / 10 || 0;
  switch (metric) {
    case "rating":
      return rating;
    case "hitRate":
      return tenths(share(stats.hits, stats.questions) * 100);
    case "helpRate":
      return tenths(share(stats.helped, stats.questions) * 100);
    case "swing":
    case "speed":
      return tenths(share(stats[metric], stats.questions) * 100);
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
  return [...rows]
    .map(([memberId, lines]) => {
      const stats = sumCEETournamentStats(lines);
      const rating = rateCEETournament(stats, CEE_TOURNAMENT_RATING_SMOOTHING);
      return { memberId, matches: lines.length, stats, rating };
    })
    .sort((left, right) => right.rating - left.rating || right.stats.hits - left.stats.hits);
}
