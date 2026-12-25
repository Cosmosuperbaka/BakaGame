// ==================== 赛事：选手数据 ====================
// 每结算一题就给在场的人各记一笔。它是对局状态的一部分，重放日志时跟着重算，结果与当时一致。
import { Type as t } from "@sinclair/typebox";
import type { CEEFeedback } from "../../shared/CEE";
import { CEETournamentIdSchema, tournamentStrict as strict } from "../../shared/CEETournament";
import {
  blankCEETournamentStats,
  ceeTournamentBaseline,
  rateCEETournament,
  type CEETournamentMatchStats,
  type CEETournamentRatingPart,
  type CEETournamentStats,
  type CEETournamentStatSheet,
} from "../../shared/CEETournamentStats";

/** 队友猜中时，自己推进过这么多才算助攻。 */
const ASSIST_PUSH = 40;
/** 没猜中也没同系列时，推进过半也算出了力。 */
const HELPED_PUSH = 50;
/** 没猜中的一次最多算这么近。 */
const NEAREST = 90;

/** 一题里的一次猜测，按发生次序。 */
export interface CEETournamentShot {
  readonly seatId: string;
  readonly entrantId: string;
  readonly correct: boolean;
  /** 与答案同系列，而且那个系列没有对本方锁住。 */
  readonly franchise: boolean;
  /** 离答案多近，见 `ceeTournamentCloseness`。 */
  readonly closeness: number;
  /** 本方本题用到第几次，超时扣掉的也算。 */
  readonly attempt: number;
  readonly elapsedMs: number;
  /** 同步作答的第几轮：同一轮里猜中的不分先后。 */
  readonly syncRound: number;
}
export interface CEETournamentShotSheet {
  /** 第几局。 */
  readonly game: number;
  /** 本题在场上的席位，按参赛方归好。 */
  readonly seats: readonly { readonly seatId: string; readonly entrantId: string }[];
  readonly shots: readonly CEETournamentShot[];
  readonly maxAttempts: number;
  readonly syncMode: boolean;
}
/** 一个席位的累计，外加正连着猜中几题。 */
interface Entry {
  readonly stats: CEETournamentStats;
  run: number;
}
interface Ledger {
  questions: number;
  readonly entries: Map<string, Entry>;
}
/** 整场记一份；每局另记一份，连中从那一局重新数。 */
export interface CEETournamentTally extends Ledger {
  readonly games: Map<number, Ledger>;
}
const createLedger = (): Ledger => ({ questions: 0, entries: new Map() });
export const createCEETournamentTally = (): CEETournamentTally => ({
  ...createLedger(),
  games: new Map(),
});

const NUMBERS = [
  "popularity",
  "rating",
  "appearancesCount",
  "earliestAppearance",
  "latestAppearance",
] as const;
/**
 * 一次猜测离答案多近，0 到 100：猜中为满，同系列与共同登场最要紧，性别、数值与标签补零头。
 * 只看当时记下的判定，与主办方给选手放行了哪些线索无关。
 */
export function ceeTournamentCloseness(
  { correct, feedback }: { readonly correct: boolean; readonly feedback: CEEFeedback },
  franchise: boolean
): number {
  if (correct) return 100;
  let near = franchise ? 30 : 0;
  if (feedback.sharedAppearances.length > 0) near += 20;
  if (feedback.gender.comparison === "yes") near += 5;
  for (const key of NUMBERS) {
    const { comparison } = feedback[key];
    if (comparison === "=") near += 4;
    else if (comparison === "+" || comparison === "-") near += 2;
  }
  const { tags } = feedback;
  if (tags.length > 0) near += (15 * tags.filter((tag) => tag.matched).length) / tags.length;
  return Math.min(NEAREST, Math.round(near));
}

/** 本题每一方由谁猜中、各人推进了多少、谁先猜到同系列。 */
function readShots({ shots }: CEETournamentShotSheet) {
  const best = new Map<string, number>();
  const pushes = new Map<string, number>();
  const solvers = new Map<string, CEETournamentShot>();
  const hints = new Map<string, string>();
  for (const shot of shots) {
    const { seatId, entrantId, closeness } = shot;
    const before = best.get(entrantId) ?? 0;
    if (closeness > before) {
      best.set(entrantId, closeness);
      pushes.set(seatId, (pushes.get(seatId) ?? 0) + closeness - before);
    }
    if (shot.correct) solvers.set(entrantId, shot);
    else if (shot.franchise && !hints.has(entrantId)) hints.set(entrantId, seatId);
  }
  return { pushes, solvers, hints };
}

/** 记一题。作废的题不记。 */
export function tallyCEETournamentQuestion(
  tally: CEETournamentTally,
  sheet: CEETournamentShotSheet
): void {
  const game = tally.games.get(sheet.game) ?? createLedger();
  tally.games.set(sheet.game, game);
  for (const ledger of [tally, game]) recordQuestion(ledger, sheet);
}
function recordQuestion(ledger: Ledger, sheet: CEETournamentShotSheet): void {
  const { seats, shots, maxAttempts, syncMode } = sheet;
  const { pushes, solvers, hints } = readShots(sheet);
  const sides = new Set(seats.map(({ entrantId }) => entrantId)).size;
  /** 越少人猜中的题越难，分量越重。 */
  const weight = Math.min(1.5, Math.max(0.5, 1.5 - solvers.size / sides));
  const [earliest] = solvers.values();
  const isFirst = (shot: CEETournamentShot) =>
    syncMode ? shot.syncRound === earliest!.syncRound : shot === earliest;
  ledger.questions += 1;
  for (const { seatId, entrantId } of seats) {
    const entry = ledger.entries.get(seatId) ?? { stats: blankCEETournamentStats(), run: 0 };
    ledger.entries.set(seatId, entry);
    const { stats } = entry;
    const solver = solvers.get(entrantId);
    const own = solver?.seatId === seatId ? solver : null;
    const push = pushes.get(seatId) ?? 0;
    const first = Number(own !== null && isFirst(own));
    const sole = Number(own !== null && solvers.size === 1);
    const clutch = Number(own !== null && maxAttempts > 1 && own.attempt === maxAttempts);
    const franchise = Number(!solver && hints.get(entrantId) === seatId);
    const assist = Number(solver !== undefined && !own && push >= ASSIST_PUSH);
    const helped = Number(own !== null || franchise + assist > 0 || push >= HELPED_PUSH);
    stats.questions += 1;
    stats.guesses += shots.filter((shot) => shot.seatId === seatId).length;
    stats.hits += Number(own !== null);
    stats.franchise += franchise;
    stats.assists += assist;
    stats.firsts += first;
    stats.soles += sole;
    stats.clutches += clutch;
    stats.push += push;
    stats.helped += helped;
    stats.hitAttempts += own?.attempt ?? 0;
    stats.hitMs += own?.elapsedMs ?? 0;
    entry.run = own ? entry.run + 1 : 0;
    stats.streak = Math.max(stats.streak, entry.run);
    const parts: Record<CEETournamentRatingPart, number> = {
      hits: Number(own !== null),
      push: push / 100,
      helped,
      impact: first + sole + clutch / 2,
      speed: own ? (maxAttempts - own.attempt + 1) / maxAttempts : 0,
    };
    // 只留四位小数：再细没有意义，存盘与推送里却会多出一长串尾数。
    for (const part of Object.keys(parts) as CEETournamentRatingPart[])
      stats.parts[part] = Math.round((stats.parts[part] + weight * parts[part]) * 1e4) / 1e4;
  }
}

/**
 * 一场对局此刻的数据。一次都没猜过的人不列：替补名单上的人不该拿到一行零分。
 * `others` 是赛事里此前打完的各场，与这一场合起来当 Rating 的尺子；表演赛只跟自己比，传空。
 */
export function readCEETournamentTally(
  matchId: string,
  tally: CEETournamentTally,
  entrantOf: (seatId: string) => string,
  others: readonly CEETournamentMatchStats[]
): CEETournamentMatchStats {
  const playedIn = ({ entries }: Ledger) =>
    [...entries].flatMap(([seatId, { stats }]) => (stats.guesses > 0 ? { seatId, stats } : []));
  const baseline = ceeTournamentBaseline([
    ...others.flatMap(({ lines }) => lines),
    ...playedIn(tally).map(({ stats }) => stats),
  ]);
  const read = (ledger: Ledger): CEETournamentStatSheet => ({
    questions: ledger.questions,
    lines: playedIn(ledger).map(({ seatId, stats }) => ({
      ...stats,
      memberId: seatId,
      entrantId: entrantOf(seatId),
      rating: rateCEETournament(stats, baseline),
    })),
  });
  const games = [...tally.games].map(([game, ledger]) => ({ game, ...read(ledger) }));
  return { matchId, ...read(tally), games: games.length > 1 ? games : [] };
}

// ---------- 存盘格式 ----------

const count = t.Integer({ minimum: 0 });
const amount = t.Number({ minimum: 0 });
const sheet = {
  questions: count,
  lines: t.Array(
    t.Object(
      {
        memberId: CEETournamentIdSchema,
        entrantId: CEETournamentIdSchema,
        rating: amount,
        questions: count,
        guesses: count,
        hits: count,
        franchise: count,
        assists: count,
        firsts: count,
        soles: count,
        clutches: count,
        streak: count,
        push: count,
        helped: count,
        hitAttempts: count,
        hitMs: count,
        parts: t.Object(
          { hits: amount, push: amount, helped: amount, impact: amount, speed: amount },
          strict
        ),
      },
      strict
    )
  ),
};
export const CEETournamentMatchStatsSchema = t.Object(
  {
    matchId: CEETournamentIdSchema,
    ...sheet,
    games: t.Array(t.Object({ game: t.Integer({ minimum: 1 }), ...sheet }, strict)),
  },
  strict
);
