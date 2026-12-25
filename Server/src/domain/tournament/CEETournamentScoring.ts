// ==================== 赛事：一局的胜负与整场的局分 ====================
// 纯规则：每题结算一次，进出都是不可变值；两方对决与混战共用一套。
// 题目怎么答、结果怎么落盘都不归这里管。
import type {
  CEETournamentBestOf,
  CEETournamentGameScore,
  CEETournamentScoring,
} from "../../shared/CEETournament";

/** 一题里一方最好的一次命中；猜中答案覆盖同系列，两者不叠加。 */
export type CEETournamentHit = "miss" | "franchise" | "exact";
/** 从高到低分批的名次，同一批并列。 */
export type CEETournamentRanking = readonly (readonly string[])[];

export interface CEETournamentGameRules {
  readonly scoring: CEETournamentScoring;
  /** 要分出先后的名次线：线上打平要加时或加赛，其余的并列就让它并列。 */
  readonly cuts: readonly number[];
}
export interface CEETournamentScore {
  readonly entrantId: string;
  readonly score: number;
  /** 猜中答案的题数。 */
  readonly hits: number;
}
export interface CEETournamentGame {
  /** overtime：常规时间打完了，名次线上还有人打平。 */
  readonly phase: "regulation" | "overtime" | "finished";
  readonly scores: readonly CEETournamentScore[];
  /** 已结算的题数与用掉的答题时间，加时里不再累计。 */
  readonly questions: number;
  readonly usedMs: number;
  /** 下一题要上场的；混战加赛时只有打平的几方。 */
  readonly contenders: readonly string[];
  /** 加时里猜中的题数，回合制为赢下的回合数；没参加的不在内。 */
  readonly extra: ReadonlyMap<string, number>;
  /** 常规时间打完后的名次，同一批还没分出先后；没打完为 null。 */
  readonly ranking: CEETournamentRanking | null;
}

const MR3_ROUNDS_TO_WIN = 4;
const MR3_TIED_AT = 3;

/** 每一局开局先有几分；没列出的从零开始。 */
export type CEETournamentHeadStarts = ReadonlyMap<string, number>;
export const ceeTournamentHeadStartsOf = (
  entrants: ReadonlyArray<{ readonly id: string; readonly headStart?: number }>
): CEETournamentHeadStarts =>
  new Map(entrants.flatMap(({ id, headStart }) => (headStart ? [[id, headStart] as const] : [])));

export const createCEETournamentGame = (
  entrantIds: readonly string[],
  headStarts: CEETournamentHeadStarts = new Map()
): CEETournamentGame => ({
  phase: "regulation",
  scores: entrantIds.map((entrantId) => ({
    entrantId,
    score: headStarts.get(entrantId) ?? 0,
    hits: 0,
  })),
  questions: 0,
  usedMs: 0,
  contenders: entrantIds,
  extra: new Map(),
  ranking: null,
});

const isDuel = (game: CEETournamentGame) => game.scores.length === 2;

/** 按得分分批。混战同分先比猜中的题数；两方对决同分就是打平，直接加时。 */
function rankScores(scores: readonly CEETournamentScore[], duel: boolean): string[][] {
  const compare = (left: CEETournamentScore, right: CEETournamentScore) =>
    right.score - left.score || (duel ? 0 : right.hits - left.hits);
  const sorted = [...scores].sort(compare);
  const batches: string[][] = [];
  sorted.forEach((entry, index) => {
    if (index > 0 && compare(sorted[index - 1]!, entry) === 0)
      batches.at(-1)!.push(entry.entrantId);
    else batches.push([entry.entrantId]);
  });
  return batches;
}

/** 被名次线从中间切开的那几批：线上打平，还要接着分先后。 */
function tiedAcross(ranking: CEETournamentRanking, cuts: readonly number[]): string[] {
  let taken = 0;
  return ranking.flatMap((batch) => {
    const above = taken;
    taken += batch.length;
    return cuts.some((line) => line > above && line < taken) ? batch : [];
  });
}

function close(
  game: CEETournamentGame,
  ranking: CEETournamentRanking,
  cuts: readonly number[]
): CEETournamentGame {
  const contenders = tiedAcross(ranking, cuts);
  return { ...game, ranking, contenders, phase: contenders.length > 0 ? "overtime" : "finished" };
}

// ---------- 常规时间 ----------

/**
 * 赛点制在这一题之后结束时的名次；还要接着打为 null。
 * 要再猜中一题才算赢时：两方都到赛点先进加时，优先于任何胜负；混战里到了赛点的人中
 * 只有一个猜中才取胜，同时猜中就都加分继续。本题刚到赛点不能当场赢，猜到同系列也不能赢。
 */
function rankAtMatchPoint(
  before: CEETournamentGame,
  after: CEETournamentGame,
  { target, clinch }: Extract<CEETournamentScoring["win"], { mode: "matchPoint" }>,
  hits: ReadonlyMap<string, CEETournamentHit>
): string[][] | null {
  const duel = isDuel(after);
  const reached = after.scores.filter((entry) => entry.score >= target);
  if (!clinch) return reached.length > 0 ? rankScores(after.scores, duel) : null;
  if (duel && reached.length === 2) return [reached.map((entry) => entry.entrantId)];
  const winners = before.scores.filter(
    (entry) => entry.score >= target && hits.get(entry.entrantId) === "exact"
  );
  if (winners.length !== 1) return null;
  const [{ entrantId: winner }] = winners as [CEETournamentScore];
  const rest = after.scores.filter((entry) => entry.entrantId !== winner);
  return [[winner], ...rankScores(rest, duel)];
}

function settleRegulation(
  game: CEETournamentGame,
  { scoring, cuts }: CEETournamentGameRules,
  hits: ReadonlyMap<string, CEETournamentHit>,
  spentMs: number
): CEETournamentGame {
  const points = { miss: 0, franchise: scoring.franchisePoints, exact: scoring.exactPoints };
  const after: CEETournamentGame = {
    ...game,
    questions: game.questions + 1,
    usedMs: game.usedMs + spentMs,
    scores: game.scores.map((entry) => {
      const hit = hits.get(entry.entrantId) ?? "miss";
      return {
        ...entry,
        score: entry.score + points[hit],
        hits: entry.hits + Number(hit === "exact"),
      };
    }),
  };
  const { win } = scoring;
  const standing = () => rankScores(after.scores, isDuel(after));
  const ranking =
    win.mode === "matchPoint"
      ? rankAtMatchPoint(game, after, win, hits)
      : win.mode === "clock"
        ? after.usedMs >= win.minutes * 60_000 && standing()
        : after.questions >= win.count && standing();
  if (!ranking) return after;
  const closed = close(after, ranking, cuts);
  return { ...closed, extra: new Map(closed.contenders.map((entrantId) => [entrantId, 0])) };
}

// ---------- 加时与加赛 ----------

/**
 * 两方加时。race：先猜中够数且严格领先者胜，同时够数又打平就继续；
 * mr3：只有一方猜中才算一回合，先赢四回合者胜，三比三另起一段，累计照样往上加。
 */
function settleDuelOvertime(
  game: CEETournamentGame,
  overtime: CEETournamentScoring["overtime"],
  hits: ReadonlyMap<string, CEETournamentHit>
): CEETournamentGame {
  const ids = game.scores.map((entry) => entry.entrantId);
  const exact = ids.filter((entrantId) => hits.get(entrantId) === "exact");
  if (overtime.mode === "mr3" && exact.length !== 1) return game;
  const extra = new Map(
    ids.map((entrantId) => [
      entrantId,
      game.extra.get(entrantId)! + Number(exact.includes(entrantId)),
    ])
  );
  const least = Math.min(...extra.values());
  // 每打满一段三比三就清一次，从累计里扣掉的正是这几段。
  const settled = Math.floor(least / MR3_TIED_AT) * MR3_TIED_AT;
  const winner = ids.find((entrantId) => {
    const own = extra.get(entrantId)!;
    return overtime.mode === "race"
      ? own >= overtime.target && own > least
      : own - settled === MR3_ROUNDS_TO_WIN;
  });
  if (winner === undefined) return { ...game, extra };
  const loser = ids.find((entrantId) => entrantId !== winner)!;
  return { ...game, extra, phase: "finished", contenders: [], ranking: [[winner], [loser]] };
}

/** 混战加赛：打平的几方一题一题地分，猜中的排到没猜中的前面，直到名次线上不再打平。 */
function settlePlayoff(
  game: CEETournamentGame,
  cuts: readonly number[],
  hits: ReadonlyMap<string, CEETournamentHit>
): CEETournamentGame {
  const isExact = (entrantId: string) =>
    game.contenders.includes(entrantId) && hits.get(entrantId) === "exact";
  const extra = new Map(
    [...game.extra].map(([entrantId, count]) => [entrantId, count + Number(isExact(entrantId))])
  );
  const ranking = game.ranking!.flatMap((batch) =>
    [batch.filter(isExact), batch.filter((entrantId) => !isExact(entrantId))].filter(
      (part) => part.length > 0
    )
  );
  return close({ ...game, extra }, ranking, cuts);
}

/** 结算一题。`spentMs` 是这一题的答题时间，暂停的不算；没上场的不必出现在 `hits` 里。 */
export function settleCEETournamentGame(
  game: CEETournamentGame,
  rules: CEETournamentGameRules,
  hits: ReadonlyMap<string, CEETournamentHit>,
  spentMs: number
): CEETournamentGame {
  if (game.phase === "regulation") return settleRegulation(game, rules, hits, spentMs);
  return isDuel(game)
    ? settleDuelOvertime(game, rules.scoring.overtime, hits)
    : settlePlayoff(game, rules.cuts, hits);
}

// ---------- 查询 ----------

/** 此刻的名次。加时里先比加时的得分。 */
export function rankCEETournamentGame(game: CEETournamentGame): string[][] {
  if (!game.ranking) return rankScores(game.scores, isDuel(game));
  return game.ranking.flatMap((batch) => {
    const extraOf = (entrantId: string) => game.extra.get(entrantId) ?? 0;
    const levels = [...new Set(batch.map(extraOf))].sort((left, right) => right - left);
    return levels.map((level) => batch.filter((entrantId) => extraOf(entrantId) === level));
  });
}

/** 只差一题：下一题只有自己猜中就拿下本局。总计时与固定题数没有赛点，混战加赛人人都差一题，也不标。 */
export function isCEETournamentMatchPoint(
  game: CEETournamentGame,
  rules: CEETournamentGameRules,
  entrantId: string
): boolean {
  const counts =
    game.phase === "regulation"
      ? rules.scoring.win.mode === "matchPoint"
      : game.phase === "overtime" && isDuel(game);
  if (!counts) return false;
  const next = settleCEETournamentGame(game, rules, new Map([[entrantId, "exact"]]), 0);
  const [first] = next.ranking ?? [];
  return first?.length === 1 && first[0] === entrantId;
}

// ---------- 整场 ----------

export interface CEETournamentSeries {
  /** 只对两方对决起作用；混战固定一局。 */
  readonly bestOf: CEETournamentBestOf;
  /** 第几局，从 1 起。 */
  readonly number: number;
  readonly game: CEETournamentGame;
  /** 各方赢下的局数，次序同参赛方。 */
  readonly wins: readonly number[];
  /** 打完的各局比分。 */
  readonly games: readonly CEETournamentGameScore[];
  /** 整场的名次；没分出来为 null。本局打完而这里仍为空，就是在等开下一局。 */
  readonly ranking: CEETournamentRanking | null;
  readonly headStarts: CEETournamentHeadStarts;
}

export const createCEETournamentSeries = (
  entrantIds: readonly string[],
  bestOf: CEETournamentBestOf,
  headStarts: CEETournamentHeadStarts = new Map()
): CEETournamentSeries => ({
  bestOf: entrantIds.length === 2 ? bestOf : 1,
  number: 1,
  game: createCEETournamentGame(entrantIds, headStarts),
  wins: entrantIds.map(() => 0),
  games: [],
  ranking: null,
  headStarts,
});

/** 一局此刻的比分。 */
export const ceeTournamentScoreOf = ({
  scores,
  extra,
}: CEETournamentGame): CEETournamentGameScore => ({
  scores: scores.map((entry) => entry.score),
  extra: extra.size > 0 ? scores.map((entry) => extra.get(entry.entrantId) ?? null) : null,
});

export function settleCEETournamentSeries(
  series: CEETournamentSeries,
  rules: CEETournamentGameRules,
  hits: ReadonlyMap<string, CEETournamentHit>,
  spentMs: number
): CEETournamentSeries {
  const game = settleCEETournamentGame(series.game, rules, hits, spentMs);
  if (game.phase !== "finished") return { ...series, game };
  const [first] = game.ranking!;
  const ids = game.scores.map((entry) => entry.entrantId);
  // 并列第一时谁都没有赢下这一局。
  const winner = first!.length === 1 ? ids.indexOf(first![0]!) : -1;
  const wins = series.wins.map((count, index) => count + Number(index === winner));
  const decided = series.bestOf === 1 || Math.max(...wins) >= (series.bestOf + 1) / 2;
  return {
    ...series,
    game,
    wins,
    games: [...series.games, ceeTournamentScoreOf(game)],
    ranking: decided ? game.ranking : null,
  };
}

/** 打到此刻的局分与各局比分，没打完的这一局也算在内：中途裁定赛果时照它记。 */
export const playedCEETournamentSeries = ({ wins, games, game }: CEETournamentSeries) => ({
  wins: [...wins],
  games:
    game.questions > 0 && game.phase !== "finished"
      ? [...games, ceeTournamentScoreOf(game)]
      : [...games],
});

/** 开下一局：重新计分，局分留着。 */
export const nextCEETournamentGame = (series: CEETournamentSeries): CEETournamentSeries => ({
  ...series,
  number: series.number + 1,
  game: createCEETournamentGame(
    series.game.scores.map((entry) => entry.entrantId),
    series.headStarts
  ),
});
