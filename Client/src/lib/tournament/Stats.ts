import type {
  CEETournamentMatchEntry,
  CEETournamentMatchStats,
  CEETournamentMetric,
  CEETournamentRatingPart,
  CEETournamentStageView,
  CEETournamentStatLine,
  CEETournamentStats,
  CEETournamentStatsView,
  CEETournamentView,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_RATING_SMOOTHING as SMOOTHING,
  CEE_TOURNAMENT_RATING_WEIGHTS as WEIGHTS,
  ceeTournamentBaseline,
  ceeTournamentMetricOf,
  ceeTournamentQuestionFloor,
  isCEETournamentAverageMetric,
  rateCEETournament,
  sumCEETournamentStats,
  totalCEETournamentStats,
  unpackCEETournamentLines,
} from "@bakagame/shared/values";
import type { TournamentEntrants } from "./Entrants";

// ==================== 选手与队伍的数据 ====================

/** 各项数据的叫法，预测里也这么写。 */
export const METRIC_TEXT: Record<CEETournamentMetric, string> = {
  rating: "Rating",
  hits: "猜中数",
  hitRate: "猜中率",
  push: "题均推进",
  helpRate: "参与率",
  firsts: "首中数",
  soles: "独中数",
  clutches: "残局猜中数",
  assists: "助攻数",
  streak: "最长连中",
};
/** 表头里的短写。 */
export const METRIC_SHORT: Record<CEETournamentMetric, string> = {
  rating: "Rating",
  hits: "猜中",
  hitRate: "猜中率",
  push: "题均推进",
  helpRate: "参与率",
  firsts: "首中",
  soles: "独中",
  clutches: "残局",
  assists: "助攻",
  streak: "连中",
};
export const METRIC_HINT: Record<CEETournamentMetric, string> = {
  rating: "综合表现，1.00 是平均水平",
  hits: "自己猜中了几题",
  hitRate: "参加的题里，自己猜中的占几成",
  push: "平均每题让本方离答案近了多少，满分 100",
  helpRate: "出了力的题占几成：猜中、猜到同系列、助攻，或推近一半以上",
  firsts: "各方里最先猜中的题数",
  soles: "别的方都没猜中、只有自己猜中的题数",
  clutches: "用本方最后一次机会猜中的题数",
  assists: "队友猜中，而自己也推近了不少的题数",
  streak: "一场里最长连着猜中几题",
};
export const PLAYER_METRICS: readonly CEETournamentMetric[] = [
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
];
/** 按队伍合起来还说得通的几项。 */
export const TEAM_METRICS: readonly CEETournamentMetric[] = [
  "rating",
  "hits",
  "hitRate",
  "push",
  "firsts",
  "soles",
  "clutches",
];

export const metricUnit = (metric: CEETournamentMetric): string =>
  metric === "hitRate" || metric === "helpRate" ? "%" : "";
export function metricValue(metric: CEETournamentMetric, value: number): string {
  if (metric === "rating") return value.toFixed(2);
  const unit = metricUnit(metric);
  return metric === "push" || unit ? `${value.toFixed(1)}${unit}` : String(value);
}

/** 与 HLTV 同样的两道线：到了这里算打得好，到了那里算没打好，中间是平均水平。 */
export const RATING_GOOD = 1.05;
export const RATING_POOR = 0.95;
export type RatingTone = "good" | "even" | "poor";
/** 按写出来的两位小数判断：写着同一个数的两个人，颜色一定相同。 */
export function ratingTone(rating: number): RatingTone {
  const shown = Number(metricValue("rating", rating));
  if (shown >= RATING_GOOD) return "good";
  return shown <= RATING_POOR ? "poor" : "even";
}

/** 榜上的一行：一名选手，或一支队伍。 */
export interface StatRow {
  id: string;
  name: string;
  /** 选手所在的队伍。 */
  note: string | null;
  /** 打了几场。 */
  matches: number;
  stats: CEETournamentStats;
  rating: number;
}
export const metricOf = ({ stats, rating }: StatRow, metric: CEETournamentMetric): number =>
  ceeTournamentMetricOf(stats, rating, metric);

/** 打完的一场，连同它在赛程里的位置；只有整场的合计。 */
export interface StatMatch extends Omit<CEETournamentMatchStats, "games"> {
  match: CEETournamentMatchEntry;
  stage: CEETournamentStageView | null;
}
/** 把推来的数据接上赛程；刚删掉的对局跳过。 */
export function statMatches(
  { matches, stages }: Pick<CEETournamentView, "matches" | "stages">,
  stats: CEETournamentStatsView
): StatMatch[] {
  const entries = new Map(matches.map((match) => [match.id, match]));
  const stageOf = new Map(stages.flatMap((stage) => stage.nodes.map(({ id }) => [id, stage])));
  return stats.matches.flatMap((packed) => {
    const match = entries.get(packed.matchId);
    if (!match) return [];
    const stage = (match.nodeId !== null && stageOf.get(match.nodeId)) || null;
    return [{ ...packed, lines: unpackCEETournamentLines(packed.lines), match, stage }];
  });
}

const NOBODY = "已离开";

/** 选手榜，按 Rating 从高到低。 */
export function playerRows(
  matches: readonly Pick<CEETournamentMatchStats, "lines">[],
  entrants: TournamentEntrants,
  { players, teams }: Pick<CEETournamentView, "players" | "teams">
): StatRow[] {
  const teamNames = new Map(teams.map(({ id, name }) => [id, name]));
  const teamOf = new Map(players.map(({ id, teamId }) => [id, teamId]));
  return totalCEETournamentStats(matches).map(({ memberId, ...total }) => ({
    ...total,
    id: memberId,
    name: entrants.get(memberId)?.name ?? NOBODY,
    note: teamNames.get(teamOf.get(memberId) ?? "") ?? null,
  }));
}

/** 一方在一场里的合计：各人的加在一起，题数只算一遍。 */
const sideStats = (lines: readonly CEETournamentStatLine[]): CEETournamentStats => ({
  ...sumCEETournamentStats(lines),
  questions: Math.max(...lines.map(({ questions }) => questions)),
});

/** 队伍榜：只有组队打的对局才有。Rating 同样以 1.00 为各队的平均。 */
export function teamRows(
  matches: readonly Pick<CEETournamentMatchStats, "lines">[],
  { teams }: Pick<CEETournamentView, "teams">
): StatRow[] {
  const names = new Map(teams.map(({ id, name }) => [id, name]));
  const sides = matches.flatMap(({ lines }) =>
    [...new Set(lines.map(({ entrantId }) => entrantId))]
      .filter((id) => names.has(id))
      .map((id) => ({ id, stats: sideStats(lines.filter((line) => line.entrantId === id)) }))
  );
  const baseline = ceeTournamentBaseline(sides.map(({ stats }) => stats));
  return [...new Set(sides.map(({ id }) => id))]
    .map((id): StatRow => {
      const own = sides.filter((side) => side.id === id);
      const stats = sumCEETournamentStats(own.map((side) => side.stats));
      const rating = rateCEETournament(stats, baseline, SMOOTHING);
      return { id, name: names.get(id)!, note: null, matches: own.length, stats, rating };
    })
    .sort((left, right) => right.rating - left.rating);
}

/** 一场里谁在前：先比 Rating，再比猜中几题、题均推进，都是表里写着的数。 */
const lineOrder = (left: CEETournamentStatLine, right: CEETournamentStatLine): number =>
  right.rating - left.rating ||
  right.hits - left.hits ||
  ceeTournamentMetricOf(right, right.rating, "push") -
    ceeTournamentMetricOf(left, left.rating, "push");

/** 一场里表现最好的那一个；比到最后仍不分高下的，没有最佳。 */
export function bestLine({
  lines,
}: Pick<CEETournamentMatchStats, "lines">): CEETournamentStatLine | null {
  const [best, next] = lines.toSorted(lineOrder);
  return best && (!next || lineOrder(best, next)) ? best : null;
}

/** 一场或其中一局里各人的数据，打得好的在前。 */
export function matchRows(
  lines: readonly CEETournamentStatLine[],
  nameOf: (memberId: string) => string | undefined,
  sideOf: (entrantId: string) => string | undefined
): StatRow[] {
  return lines.toSorted(lineOrder).map(({ memberId, entrantId, rating, ...stats }) => {
    const name = nameOf(memberId) ?? NOBODY;
    const side = sideOf(entrantId) ?? NOBODY;
    return { id: memberId, name, note: side === name ? null : side, matches: 1, stats, rating };
  });
}

export interface Ranked {
  row: StatRow;
  /** 题数到不了门槛的没有名次。 */
  rank: number | null;
  value: number;
}
/** 按一项排名次至少要打几题；按次数算的不设门槛，为 0。 */
export const rankFloor = (rows: readonly StatRow[], metric: CEETournamentMetric): number =>
  isCEETournamentAverageMetric(metric) ? ceeTournamentQuestionFloor(rows) : 0;
/**
 * 按一项从高到低排；一样多的并列，次序仍照 Rating。
 * 题数太少的平均数不作准：到不了门槛的排在最后，不给名次。
 */
export function rankRows(rows: readonly StatRow[], metric: CEETournamentMetric): Ranked[] {
  const floor = rankFloor(rows, metric);
  const sorted = rows
    .map((row) => ({ row, value: metricOf(row, metric) }))
    .sort((left, right) => right.value - left.value || right.row.rating - left.row.rating);
  const placed = sorted.filter(({ row }) => row.stats.questions >= floor);
  const spare = sorted.filter(({ row }) => row.stats.questions < floor);
  return [
    ...placed.map((entry) => ({
      ...entry,
      rank: placed.findIndex(({ value }) => value === entry.value) + 1,
    })),
    ...spare.map((entry) => ({ ...entry, rank: null })),
  ];
}

/** 各项最突出的几个人，`tied` 是并列第一的有几个；没有名次的人不列，还没有人有的一项也不列。 */
export const statLeaders = (
  rows: readonly StatRow[],
  metrics: readonly CEETournamentMetric[],
  count: number
) =>
  metrics.flatMap((metric) => {
    const placed = rankRows(rows, metric).filter(({ rank, value }) => rank !== null && value > 0);
    const tied = placed.filter(({ rank }) => rank === 1).length;
    return tied ? [{ metric, tied, top: placed.slice(0, count) }] : [];
  });

export const RATING_PARTS: Record<CEETournamentRatingPart, { name: string; hint: string }> = {
  hits: { name: "猜中", hint: "自己猜中的题" },
  push: { name: "推进", hint: "每次猜测让本方离答案近了多少，没猜中也算" },
  impact: { name: "影响力", hint: "最先猜中、只有自己猜中，或用最后一次机会猜中" },
  helped: { name: "参与", hint: "出了力的题：猜中、猜到同系列、助攻，或推近一半以上" },
  speed: { name: "效率", hint: "猜中时用掉的机会越少越高" },
};
/** 五项各是平均的几倍，乘上比重加起来正好是 Rating。 */
export function ratingParts(
  { stats }: Pick<StatRow, "stats">,
  rows: readonly Pick<StatRow, "stats">[]
): { part: CEETournamentRatingPart; weight: number; ratio: number }[] {
  const baseline = ceeTournamentBaseline(rows.map((row) => row.stats));
  return (Object.keys(WEIGHTS) as CEETournamentRatingPart[]).map((part) => {
    const average = baseline[part];
    const own = (stats.parts[part] + SMOOTHING * average) / (stats.questions + SMOOTHING);
    return { part, weight: WEIGHTS[part], ratio: average > 0 ? own / average : 1 };
  });
}

/** 一名选手打过的各场，最近的在前。 */
export const playerMatches = (
  memberId: string,
  matches: readonly StatMatch[]
): { match: StatMatch; line: CEETournamentStatLine }[] =>
  matches
    .flatMap((match) => {
      const line = match.lines.find((entry) => entry.memberId === memberId);
      return line ? [{ match, line }] : [];
    })
    .sort((left, right) => right.match.match.startAt - left.match.match.startAt);

/** 一场里值得一提的几样，没有的不写。 */
export const highlights = ({ firsts, soles, clutches, assists }: CEETournamentStats) =>
  [
    { name: METRIC_SHORT.firsts, value: firsts },
    { name: METRIC_SHORT.soles, value: soles },
    { name: METRIC_SHORT.clutches, value: clutches },
    { name: METRIC_SHORT.assists, value: assists },
  ].filter(({ value }) => value > 0);
/** 凭什么是这一场的最佳：猜中几题，再添最拿得出手的一样；一题都没猜中的写推进了多少。 */
export const bestReasons = (stats: CEETournamentStats): { name: string; value: string }[] =>
  stats.hits
    ? [
        { name: METRIC_SHORT.hits, value: `${stats.hits}/${stats.questions}` },
        ...highlights(stats)
          .slice(0, 1)
          .map(({ name, value }) => ({ name, value: String(value) })),
      ]
    : [
        {
          name: METRIC_SHORT.push,
          value: metricValue("push", ceeTournamentMetricOf(stats, 0, "push")),
        },
      ];
