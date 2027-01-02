import type {
  CEETournamentMatchEntry,
  CEETournamentMatchResult,
  CEETournamentMatchStats,
  CEETournamentMetric,
  CEETournamentRatingPart,
  CEETournamentScoreRow,
  CEETournamentStageView,
  CEETournamentStatLine,
  CEETournamentStats,
  CEETournamentStatsView,
  CEETournamentView,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_METRICS,
  CEE_TOURNAMENT_RATING_11_VERSION as VERSION_11,
  CEE_TOURNAMENT_RATING_11_WEIGHTS as WEIGHTS_11,
  CEE_TOURNAMENT_RATING_GOOD as GOOD,
  CEE_TOURNAMENT_RATING_POOR as POOR,
  CEE_TOURNAMENT_RATING_SMOOTHING as SMOOTHING,
  CEE_TOURNAMENT_RATING_WEIGHTS as WEIGHTS,
  ceeTournamentMetricOf,
  ceeTournamentQuestionFloor,
  isCEETournamentAverageMetric,
  rateCEETournament,
  scoreCEETournament11,
  sumCEETournamentStats,
  totalCEETournamentStats,
  unpackCEETournamentLines,
} from "@bakagame/shared/values";
import type { TournamentEntrants } from "./Entrants";
import { ranksOf } from "./Matchup";

// ==================== 选手与队伍的数据 ====================

/** Rating1.1 的四项指数，各以 1.00 为平均。 */
export type RatingIndices = ReturnType<typeof scoreCEETournament11>;
export type RatingIndex = Exclude<keyof RatingIndices, "rating">;
/** 榜上能看的各项：共享的各项，加上只有新版才有的四项指数。 */
export type StatMetric = CEETournamentMetric | RatingIndex;

/**
 * 四项指数与各自的比重，次序即界面上的次序。
 * `speedIndex` 与旧版统计 `speed` 是两回事：后者只看本方还剩几成机会，没猜中算 0。
 */
export const RATING_INDICES: readonly {
  index: RatingIndex;
  name: string;
  weight: number;
  hint: string;
}[] = [
  {
    index: "resultIndex",
    name: "得分",
    weight: WEIGHTS_11.result,
    hint: "自己拿到的分，猜中和猜到同系列都算，加时猜中也算",
  },
  {
    index: "progressIndex",
    name: "线索推进",
    weight: WEIGHTS_11.progress,
    hint: "每次猜测带来多少新线索，重复的不算；首手和后手分开比，兼顾每手效率和每题产出",
  },
  {
    index: "speedIndex",
    name: "命中效率",
    weight: WEIGHTS_11.speed,
    hint: "猜中时用掉的次数越少越高，主要看本队，也看自己；和用了几秒无关",
  },
  {
    index: "setupIndex",
    name: "团队协作",
    weight: WEIGHTS_11.setup,
    hint: "队友猜中前，有用的新线索里自己铺垫了几成；猜的范围和队友已知的明确范围配不配合",
  },
];
/** 比重写成百分之几，不带百分号；校准成带零头的也照实写。 */
export const weightText = (weight: number): string => String(Math.round(weight * 1_000) / 10);
const isIndex = (metric: StatMetric): metric is RatingIndex =>
  RATING_INDICES.some(({ index }) => index === metric);
export const STAT_METRICS: readonly StatMetric[] = [
  ...CEE_TOURNAMENT_METRICS,
  ...RATING_INDICES.map(({ index }) => index),
];

type Rated = Pick<CEETournamentStats, "rating11">;
/** 整张表都带新版数据才算 Rating1.1；空表与新旧混着的都按旧版展示。 */
export const usesRating11 = (rows: readonly Rated[]): boolean =>
  rows.length > 0 && rows.every(({ rating11 }) => rating11 !== undefined);
/** 界面上怎么称呼 Rating：新版带上版本。 */
export const ratingName = (modern: boolean): string => (modern ? VERSION_11 : METRIC_TEXT.rating);
/** 四项指数。赛事合计要与总榜补同样几题平均，单场不补；旧版数据没有。 */
export const ratingIndices = (
  { questions, rating11 }: Pick<CEETournamentStats, "questions" | "rating11">,
  smoothing: number
): RatingIndices | null =>
  rating11 && questions + smoothing > 0
    ? scoreCEETournament11(rating11, questions, smoothing)
    : null;

export interface TeamworkCounts {
  /** 队友猜中、猜中前本队已有可用线索的题数；自己不一定出了力，不是助攻数。 */
  opportunities: number;
  /** 来得及参考队友明确线索的题数。 */
  comparable: number;
  /** 其中范围明显冲突、又没带来新线索或同系列的题数。 */
  conflicts: number;
}
/** 团队协作的观测题数；队伍的是队员合计，单位是人题。旧快照没记的为 null，不能当成零。 */
export function teamworkCounts({ rating11 }: Rated): TeamworkCounts | null {
  if (!rating11) return null;
  const { opportunities, disciplineQuestions: comparable, conflicts } = rating11;
  return opportunities === undefined || comparable === undefined || conflicts === undefined
    ? null
    : { opportunities, comparable, conflicts };
}

/** 各项数据的叫法，预测里也这么写。 */
export const METRIC_TEXT: Record<StatMetric, string> = {
  resultIndex: "得分指数",
  progressIndex: "线索推进指数",
  speedIndex: "命中效率指数",
  setupIndex: "团队协作指数",
  rating: "Rating",
  hitRate: "猜中率",
  swing: "题均摆动",
  speed: "效率",
  push: "题均推进",
  helpRate: "参与率",
  hits: "猜中数",
  firsts: "首中数",
  soles: "独中数",
  clutches: "残局猜中数",
  assists: "助攻数",
  streak: "最长连中",
};
/** 表头里的短写。 */
export const METRIC_SHORT: Record<StatMetric, string> = {
  resultIndex: "得分",
  progressIndex: "线索",
  speedIndex: "效率",
  setupIndex: "协作",
  rating: "Rating",
  hitRate: "猜中率",
  swing: "摆动",
  speed: "效率",
  push: "推进",
  helpRate: "参与率",
  hits: "猜中",
  firsts: "首中",
  soles: "独中",
  clutches: "残局",
  assists: "助攻",
  streak: "连中",
};
export const METRIC_HINT: Record<StatMetric, string> = {
  ...(Object.fromEntries(RATING_INDICES.map(({ index, hint }) => [index, hint])) as Record<
    RatingIndex,
    string
  >),
  rating: "综合表现，1.00 是平均水平",
  hitRate: "参加的题里，自己猜中的占几成",
  swing: "平均每题让本方的赢面多了几成；别人没中自己中了就涨，反过来就跌",
  speed: "猜中时本方还剩几成机会，没猜中算 0；本方用的次数越少越高",
  push: "平均每题让本方离答案近了多少，满分 100",
  helpRate: "出了力的题占几成：猜中、猜到同系列、助攻，或推近一半以上",
  hits: "自己猜中了几题",
  firsts: "各方里最先猜中的题数",
  soles: "别的方都没猜中、只有自己猜中的题数",
  clutches: "用本方最后一次机会猜中的题数",
  assists: "队友猜中，而自己也推近了不少的题数",
  streak: "一场里最长连着猜中几题",
};
/** 榜分两张：平均每题打得怎样，一共做到了几次。两张都从 Rating 起头。 */
export type MetricBoard = "average" | "count";
export type MetricBoards = Record<MetricBoard, readonly StatMetric[]>;
export const PLAYER_METRICS: MetricBoards = {
  average: ["rating", "hitRate", "swing", "speed", "push", "helpRate"],
  count: ["rating", "hits", "firsts", "soles", "clutches", "assists", "streak"],
};
/** 按队伍合起来还说得通的几项。 */
export const TEAM_METRICS: MetricBoards = {
  average: ["rating", "hitRate", "swing", "speed", "push"],
  count: ["rating", "hits", "firsts", "soles", "clutches"],
};
/** 新版的两张榜：旧五项里的摆动、效率、推进与参与不再解释 Rating，换成四项指数。 */
export const PLAYER_METRICS_11: MetricBoards = {
  average: ["rating", "resultIndex", "progressIndex", "speedIndex", "setupIndex", "hitRate"],
  count: PLAYER_METRICS.count,
};
/** 团队协作主要看铺垫在队友之间怎么分，按队伍合起来比不出高下，不列；范围冲突的合计写在队名下。 */
export const TEAM_METRICS_11: MetricBoards = {
  average: ["rating", "resultIndex", "progressIndex", "speedIndex", "hitRate"],
  count: TEAM_METRICS.count,
};

const PERCENTS: readonly StatMetric[] = ["hitRate", "swing", "speed", "helpRate"];
export const metricUnit = (metric: StatMetric): string => (PERCENTS.includes(metric) ? "%" : "");
export function metricValue(metric: StatMetric, value: number): string {
  if (metric === "rating" || isIndex(metric)) return value.toFixed(2);
  const unit = metricUnit(metric);
  if (metric === "swing") {
    const sign = value > 0 ? "+" : value < 0 ? "−" : "";
    return `${sign}${Math.abs(value).toFixed(1)}${unit}`;
  }
  return metric === "push" || unit ? `${value.toFixed(1)}${unit}` : String(value);
}

export type MetricTone = "good" | "even" | "poor";
/** 哪几项带好坏的颜色：Rating 按两道线分，摆动按正负分，其余没有好坏之分。 */
export function metricTone(metric: StatMetric, value: number): MetricTone | null {
  if (metric === "swing") return value > 0 ? "good" : value < 0 ? "poor" : "even";
  if (metric !== "rating") return null;
  // 按写出来的两位小数判断：写着同一个数的两个人，颜色一定相同。
  const shown = Number(metricValue("rating", value));
  if (shown >= GOOD) return "good";
  return shown <= POOR ? "poor" : "even";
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
  /** 新版的四项指数，和 `rating` 补过同样几题平均；旧版为 null。 */
  indices: RatingIndices | null;
}
/** 与写出来的两位小数一致：写着同一个数的算并列。 */
const hundredths = (value: number) => Math.round(value * 100) / 100;
/** 四项指数只在新版的榜上列，取的时候一定有。 */
export const metricOf = (
  { stats, rating, indices }: Pick<StatRow, "stats" | "rating" | "indices">,
  metric: StatMetric
): number =>
  isIndex(metric) ? hundredths(indices![metric]) : ceeTournamentMetricOf(stats, rating, metric);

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

/** 选手榜，按 Rating 从高到低。始终认实际参赛者，不被赛后接替改写历史。 */
export function playerRows(
  matches: readonly Pick<CEETournamentMatchStats, "lines">[],
  entrants: TournamentEntrants,
  {
    players,
    teams,
    substitutions,
    matches: entries = [],
  }: Pick<CEETournamentView, "players" | "teams"> &
    Partial<Pick<CEETournamentView, "substitutions" | "matches">>
): StatRow[] {
  const teamNames = new Map(teams.map(({ id, name }) => [id, name]));
  const teamOf = new Map(players.map(({ id, teamId }) => [id, teamId]));
  const subNote = new Map<string, string>();
  for (const sub of substitutions ?? []) {
    if (!subNote.has(sub.memberId)) {
      const teamName = teamNames.get(teamOf.get(sub.originalId) ?? "");
      subNote.set(sub.memberId, teamName ? `替补 · ${teamName}` : `替补 · 代 ${sub.originalLabel}`);
    }
  }
  for (const entry of entries) {
    for (const sub of entry.substitutions ?? []) {
      if (!subNote.has(sub.memberId)) {
        const teamName = teamNames.get(teamOf.get(sub.originalId) ?? "");
        subNote.set(
          sub.memberId,
          teamName ? `替补 · ${teamName}` : `替补 · 代 ${sub.originalLabel}`
        );
      }
    }
  }
  return totalCEETournamentStats(matches).map(({ memberId, ...total }) => ({
    ...total,
    indices: ratingIndices(total.stats, SMOOTHING),
    id: memberId,
    name: entrants.get(memberId)?.name ?? NOBODY,
    note: teamNames.get(teamOf.get(memberId) ?? "") ?? subNote.get(memberId) ?? null,
  }));
}

type SideMatch = Pick<CEETournamentMatchStats, "lines" | "questions">;
/** 一方在一场里的合计：各人的加在一起；题数是这一场的，队员可能各打了其中几局。 */
const sideStats = ({ lines, questions }: SideMatch): CEETournamentStats => ({
  ...sumCEETournamentStats(lines),
  questions,
});

/** 队伍榜：只有组队打的对局才有。Rating 是队员们的平均。 */
export function teamRows(
  matches: readonly SideMatch[],
  { teams }: Pick<CEETournamentView, "teams">
): StatRow[] {
  const names = new Map(teams.map(({ id, name }) => [id, name]));
  const sides = matches.flatMap(({ lines, questions }) =>
    [...new Set(lines.map(({ entrantId }) => entrantId))]
      .filter((id) => names.has(id))
      .map((id) => ({ id, questions, lines: lines.filter((line) => line.entrantId === id) }))
  );
  return [...new Set(sides.map(({ id }) => id))]
    .map((id): StatRow => {
      const own = sides.filter((side) => side.id === id);
      const stats = sumCEETournamentStats(own.map(sideStats));
      const members = sumCEETournamentStats(own.flatMap((side) => side.lines));
      const rating = rateCEETournament(members, SMOOTHING);
      // 四项总量按人次记，和 Rating 一样除以队员的题数，不除以整场的。
      const indices = ratingIndices(members, SMOOTHING);
      return { id, name: names.get(id)!, note: null, matches: own.length, stats, rating, indices };
    })
    .sort((left, right) => right.rating - left.rating);
}

/** 一场里推进了多少，写成表里的那个数：新版是线索推进指数，旧版是题均推进。 */
function linePush(stats: CEETournamentStats): { metric: StatMetric; value: number } {
  const indices = ratingIndices(stats, 0);
  const metric = indices ? "progressIndex" : "push";
  return { metric, value: metricOf({ stats, rating: 0, indices }, metric) };
}
/** 一场里谁在前：先比 Rating，再比猜中几题、推进了多少，都是表里写着的数。 */
const lineOrder = (left: CEETournamentStatLine, right: CEETournamentStatLine): number =>
  right.rating - left.rating ||
  right.hits - left.hits ||
  linePush(right).value - linePush(left).value;

/** 一场里表现最好的那一个；比到最后仍不分高下的，没有最佳。 */
export function bestLine({
  lines,
}: Pick<CEETournamentMatchStats, "lines">): CEETournamentStatLine | null {
  const [best, next] = lines.toSorted(lineOrder);
  return best && (!next || lineOrder(best, next)) ? best : null;
}

export interface MatchStatTeam {
  id: string;
  name: string;
  rank: number | undefined;
}

/** 队伍顺序跟随本场正式名次或实时记分板。同名次保留席位顺序，不由个人 Rating 决定。 */
export function matchStatTeams(
  sides: readonly { id: string; name: string }[],
  result: Pick<CEETournamentMatchResult, "ranking"> | null,
  scores: readonly Pick<CEETournamentScoreRow, "entrantId" | "rank">[] = []
): MatchStatTeam[] {
  const ranks = result
    ? ranksOf(result.ranking)
    : new Map(scores.map(({ entrantId, rank }) => [entrantId, rank]));
  return sides
    .map(({ id, name }) => ({ id, name, rank: ranks.get(id) }))
    .sort((left, right) => (left.rank ?? Infinity) - (right.rank ?? Infinity));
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
    const note = side === name ? null : side;
    const indices = ratingIndices(stats, 0);
    return { id: memberId, name, note, matches: 1, stats, rating, indices };
  });
}

export interface Ranked {
  row: StatRow;
  /** 题数到不了门槛的没有名次。 */
  rank: number | null;
  value: number;
}
/** 按一项排名次至少要打几题；按次数算的不设门槛，为 0。 */
export const rankFloor = (rows: readonly StatRow[], metric: StatMetric): number =>
  isIndex(metric) || isCEETournamentAverageMetric(metric) ? ceeTournamentQuestionFloor(rows) : 0;
/**
 * 按一项从高到低排；一样多的并列，次序仍照 Rating。
 * 题数太少的平均数不作准：到不了门槛的排在最后，不给名次。
 */
export function rankRows(rows: readonly StatRow[], metric: StatMetric): Ranked[] {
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

/**
 * 各项最突出的几个人，`tied` 是并列第一的有几个；没有名次的人不列，还没有人有的一项也不列。
 * 指数人人一样的也不列：个人赛没有队友，团队协作全按平均算，没有谁领跑。
 */
export const statLeaders = (
  rows: readonly StatRow[],
  metrics: readonly StatMetric[],
  count: number
) =>
  metrics.flatMap((metric) => {
    const placed = rankRows(rows, metric).filter(({ rank, value }) => rank !== null && value > 0);
    const tied = placed.filter(({ rank }) => rank === 1).length;
    const level = isIndex(metric) && tied > 1 && tied === placed.length;
    return tied && !level ? [{ metric, tied, top: placed.slice(0, count) }] : [];
  });

/** 旧版的五项各对应榜上的哪一项数据。 */
export const RATING_PARTS: Record<
  CEETournamentRatingPart,
  { name: string; hint: string; metric: CEETournamentMetric }
> = {
  hits: { name: "猜中", hint: "自己猜中了多少题", metric: "hitRate" },
  swing: { name: "摆动", hint: "别人没中自己中了就涨，别人中了自己没中就跌", metric: "swing" },
  speed: { name: "效率", hint: "猜中时用掉的机会越少越高", metric: "speed" },
  push: { name: "推进", hint: "每次猜测让本方离答案近了多少", metric: "push" },
  helped: { name: "参与", hint: "猜中、猜到同系列、助攻，或推近一半以上", metric: "helpRate" },
};
/** 交过手的人平均有多强，按一起打的题数算；没有对手的为空。Rating 不按对手折算，所以另写出来。 */
export function rivalRating(
  memberId: string,
  matches: readonly Pick<CEETournamentMatchStats, "lines">[],
  rows: readonly Pick<StatRow, "id" | "rating">[]
): number | null {
  const ratings = new Map(rows.map(({ id, rating }) => [id, rating]));
  let total = 0;
  let questions = 0;
  for (const { lines } of matches) {
    const own = lines.find((line) => line.memberId === memberId);
    const rivals = own ? lines.filter(({ entrantId }) => entrantId !== own.entrantId) : [];
    if (!own || !rivals.length) continue;
    const sum = rivals.reduce((all, rival) => all + (ratings.get(rival.memberId) ?? 1), 0);
    total += (sum / rivals.length) * own.questions;
    questions += own.questions;
  }
  return questions > 0 ? total / questions : null;
}
/** 旧版的五项各是平均的几倍，乘上比重加起来正好是总榜上的 Rating。 */
export const ratingParts = ({
  stats,
}: Pick<StatRow, "stats">): {
  part: CEETournamentRatingPart;
  weight: number;
  ratio: number;
}[] =>
  (Object.keys(WEIGHTS) as CEETournamentRatingPart[]).map((part) => ({
    part,
    weight: WEIGHTS[part],
    ratio: (stats.parts[part] + SMOOTHING) / (stats.questions + SMOOTHING),
  }));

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
export function bestReasons(stats: CEETournamentStats): { name: string; value: string }[] {
  if (!stats.hits) {
    const { metric, value } = linePush(stats);
    return [{ name: METRIC_SHORT[metric], value: metricValue(metric, value) }];
  }
  return [
    { name: METRIC_SHORT.hits, value: `${stats.hits}/${stats.questions}` },
    ...highlights(stats)
      .slice(0, 1)
      .map(({ name, value }) => ({ name, value: String(value) })),
  ];
}
