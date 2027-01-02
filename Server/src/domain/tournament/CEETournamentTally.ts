// ==================== 赛事：选手数据 ====================
// 每结算一题就把这一题记下来，读的时候再算到人。它是对局状态的一部分，重放日志时跟着重算，结果与当时一致。
import { Type as t } from "@sinclair/typebox";
import type { CEEFeedback } from "../../shared/CEE";
import type { CEETournamentQuestion11 } from "./CEETournamentRating11";
import { mergeCEEFeedbackTags } from "../CEERules";
import { CEETournamentIdSchema, tournamentStrict as strict } from "../../shared/CEETournament";
import {
  blankCEETournamentStats,
  CEE_TOURNAMENT_RATING_WEIGHTS,
  rateCEETournament,
  type CEETournamentMatchStats,
  type CEETournamentRatingPart,
  type CEETournamentRatingParts,
  type CEETournamentRatingSum,
  type CEETournamentStats,
  type CEETournamentStatSheet,
} from "../../shared/CEETournamentStats";

/** 队友猜中时，自己推进过这么多才算助攻。 */
const ASSIST_PUSH = 40;
/** 没猜中也没同系列时，推进过半也算出了力。 */
const HELPED_PUSH = 50;
/** 没猜中的一次最多算这么近。 */
const NEAREST = 90;
/** 尺子以同阶段的场次为主，另垫这么多题此前所有场的平均：一个阶段刚开打时，不至于只跟自己这场比。 */
const YARDSTICK_PADDING = 60;
const PARTS = Object.keys(CEE_TOURNAMENT_RATING_WEIGHTS) as CEETournamentRatingPart[];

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
  /** 只在启用 Rating1.1 的赛事保留当时可见的反馈，不写入选手统计或推送。 */
  readonly rating11?: CEETournamentQuestion11;
  /** 第几局。 */
  readonly game: number;
  /** 本题在场上的席位，按参赛方归好。 */
  readonly seats: readonly { readonly seatId: string; readonly entrantId: string }[];
  readonly shots: readonly CEETournamentShot[];
  /** 猜中与猜到同系列各给本方几分。 */
  readonly points: { readonly exact: number; readonly franchise: number };
  readonly maxAttempts: number;
  readonly syncMode: boolean;
}
/**
 * 一场依次打过的题，作废的不在内。谁算在场要看整局出没出过手，所以只记题，读的时候才算到人。
 * 只往后添、不改旧题，复制对局状态时可以共用。
 */
export type CEETournamentTally = readonly CEETournamentShotSheet[];
/** 一个席位的累计，外加正连着猜中几题。 */
interface Entry {
  readonly stats: CEETournamentStats;
  run: number;
}
interface Ledger {
  questions: number;
  readonly entries: Map<string, Entry>;
}
const createLedger = (): Ledger => ({ questions: 0, entries: new Map() });
interface Settled {
  readonly whole: Ledger;
  readonly games: ReadonlyMap<number, Ledger>;
}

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
  const tags = mergeCEEFeedbackTags(feedback.tags);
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

/**
 * 各人让本方这一题的赢面多了几成。题前各方机会均等，题后看这一题的分各方拿了几成，谁都没拿到就不变；
 * 各方加起来总是零。多出来的先给拿分的人一半，另一半按各人的推进分；少掉的由在场的人平摊。
 */
function readSwings(
  { seats, points }: CEETournamentShotSheet,
  { pushes, solvers, hints }: ReturnType<typeof readShots>
): Map<string, number> {
  const sides = new Map<string, string[]>();
  for (const { seatId, entrantId } of seats)
    sides.set(entrantId, [...(sides.get(entrantId) ?? []), seatId]);
  const earned = (entrantId: string) =>
    solvers.has(entrantId) ? points.exact : hints.has(entrantId) ? points.franchise : 0;
  const pot = [...sides.keys()].reduce((sum, entrantId) => sum + earned(entrantId), 0);
  const swings = new Map<string, number>();
  for (const [entrantId, team] of sides) {
    const gain = pot > 0 ? earned(entrantId) / pot - 1 / sides.size : 0;
    const scorer = solvers.get(entrantId)?.seatId ?? hints.get(entrantId);
    const pushed = team.reduce((sum, seatId) => sum + (pushes.get(seatId) ?? 0), 0);
    for (const seatId of team) {
      const share = (Number(seatId === scorer) + (pushes.get(seatId) ?? 0) / pushed) / 2;
      swings.set(seatId, gain > 0 ? gain * share : gain / team.length);
    }
  }
  return swings;
}

/** 只留四位小数：再细没有意义，存盘与推送里却会多出一长串尾数。 */
const tidy = (value: number) => Math.round(value * 1e4) / 1e4;

/** 每次有人作答都要推送，同一份账会读很多遍：算过的记着，添了新题才重算。 */
const settledOf = new WeakMap<CEETournamentTally, Settled>();
/**
 * 算出整场一份、每局一份，连中在每局里重新数。席位是定名单时的全队，替补与没来的人都在里面：
 * 整局一次都没猜过的不算在场，否则带替补的队按人数放大后虚高，跌的那份还会记到看不见的人头上。
 */
function settleLedgers(tally: CEETournamentTally): Settled {
  const known = settledOf.get(tally);
  if (known) return known;
  const present = new Map<number, Set<string>>();
  for (const { game, shots } of tally) {
    const seatIds = present.get(game) ?? new Set();
    present.set(game, seatIds);
    for (const { seatId } of shots) seatIds.add(seatId);
  }
  const whole = createLedger();
  const games = new Map<number, Ledger>();
  for (const sheet of tally) {
    const game = games.get(sheet.game) ?? createLedger();
    games.set(sheet.game, game);
    const seats = sheet.seats.filter(({ seatId }) => present.get(sheet.game)!.has(seatId));
    for (const ledger of [whole, game]) recordQuestion(ledger, { ...sheet, seats });
  }
  const settled = { whole, games };
  settledOf.set(tally, settled);
  return settled;
}
function recordQuestion(ledger: Ledger, sheet: CEETournamentShotSheet): void {
  const { seats, shots, maxAttempts, syncMode } = sheet;
  const read = readShots(sheet);
  const { pushes, solvers, hints } = read;
  const swings = readSwings(sheet, read);
  const sides = new Set(seats.map(({ entrantId }) => entrantId)).size;
  /**
   * 越少人猜中的题越难，分量越重。差距不能再大：两方对打时，对手越强两边都猜中的题就越多，
   * 折得太狠等于在罚遇到强敌的人。
   */
  const weight = 1.25 - solvers.size / sides / 2;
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
    const swing = swings.get(seatId)!;
    const speed = own ? (maxAttempts - own.attempt + 1) / maxAttempts : 0;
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
    stats.swing = tidy(stats.swing + swing);
    stats.speed = tidy(stats.speed + speed);
    stats.hitAttempts += own?.attempt ?? 0;
    stats.hitMs += own?.elapsedMs ?? 0;
    entry.run = own ? entry.run + 1 : 0;
    stats.streak = Math.max(stats.streak, entry.run);
    // 一方几个人合答一题，各人分到的自然少；按人数放大，组队的才和单打的比得了。
    const mates = seats.filter((seat) => seat.entrantId === entrantId).length;
    const load = weight * mates;
    const parts: CEETournamentRatingParts = {
      hits: load * Number(own !== null),
      // 平均正好是 1，最差不低于 0。
      swing: 1 + 2 * mates * swing,
      speed: load * speed,
      push: (load * push) / 100,
      helped: load * helped,
    };
    for (const part of PARTS) stats.parts[part] = tidy(stats.parts[part] + parts[part]);
  }
}

/** 从账上读出来的一场数据，另带这一场所有人没和平均比过的合计：后面各场的 Rating 拿它当尺子。 */
export interface CEETournamentTalliedStats extends CEETournamentMatchStats {
  yardstick: CEETournamentRatingSum;
}

/** 赛事里此前打完的各场：同一阶段的，和别的阶段的。 */
export interface CEETournamentEarlier {
  readonly same: readonly Pick<CEETournamentTalliedStats, "yardstick">[];
  readonly rest: readonly Pick<CEETournamentTalliedStats, "yardstick">[];
}

const eachPart = (valueOf: (part: CEETournamentRatingPart) => number) =>
  Object.fromEntries(PARTS.map((part) => [part, valueOf(part)])) as CEETournamentRatingParts;
const totalOf = (sums: readonly CEETournamentRatingSum[]): CEETournamentRatingSum => ({
  questions: sums.reduce((sum, { questions }) => sum + questions, 0),
  parts: eachPart((part) => tidy(sums.reduce((sum, { parts }) => sum + parts[part], 0))),
});
/**
 * 平均每题的五项表现，也就是 Rating 1.00 的那把尺子。各阶段的规则不同、难易也不同，
 * 只跟同阶段的比，难的阶段才不会人人偏低。
 */
function averageOf(
  own: CEETournamentRatingSum,
  { same, rest }: CEETournamentEarlier
): CEETournamentRatingParts {
  const stage = totalOf([own, ...same.map(({ yardstick }) => yardstick)]);
  const all = totalOf([stage, ...rest.map(({ yardstick }) => yardstick)]);
  if (all.questions === 0) return eachPart(() => 0);
  return eachPart(
    (part) =>
      (stage.parts[part] + (YARDSTICK_PADDING * all.parts[part]) / all.questions) /
      (stage.questions + YARDSTICK_PADDING)
  );
}
/** 五项各除以平均：抵得上平均水平的几题。大家都是 0 的一项分不出高下，按平均算。 */
const gauge = (
  { questions, parts }: CEETournamentRatingSum,
  average: CEETournamentRatingParts
): CEETournamentRatingParts =>
  eachPart((part) => (average[part] > 0 ? tidy(parts[part] / average[part]) : questions));

/**
 * 一场对局此刻的数据，只列出过手的人；只打了其中几局的，题数也只算那几局。
 * `earlier` 与这一场合起来当 Rating 的尺子；表演赛只跟自己比，两样都传空。
 */
export function readCEETournamentTally(
  matchId: string,
  tally: CEETournamentTally,
  entrantOf: (seatId: string) => string,
  earlier: CEETournamentEarlier
): CEETournamentTalliedStats {
  const { whole, games } = settleLedgers(tally);
  const yardstick = totalOf([...whole.entries.values()].map(({ stats }) => stats));
  const average = averageOf(yardstick, earlier);
  const read = ({ questions, entries }: Ledger): CEETournamentStatSheet => ({
    questions,
    lines: [...entries].map(([seatId, { stats }]) => {
      const parts = gauge(stats, average);
      return {
        ...stats,
        parts,
        memberId: seatId,
        entrantId: entrantOf(seatId),
        rating: rateCEETournament({ questions: stats.questions, parts }),
      };
    }),
  });
  const rounds = [...games].map(([game, ledger]) => ({ game, ...read(ledger) }));
  return { matchId, ...read(whole), games: rounds.length > 1 ? rounds : [], yardstick };
}

// ---------- 存盘格式 ----------

const count = t.Integer({ minimum: 0 });
const amount = t.Number({ minimum: 0 });
const parts = t.Object(
  { hits: amount, swing: amount, speed: amount, push: amount, helped: amount },
  strict
);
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
        swing: t.Number(),
        speed: amount,
        hitAttempts: count,
        hitMs: count,
        parts,
      },
      strict
    )
  ),
};
export const CEETournamentTalliedStatsSchema = t.Object(
  {
    matchId: CEETournamentIdSchema,
    ...sheet,
    games: t.Array(t.Object({ game: t.Integer({ minimum: 1 }), ...sheet }, strict)),
    yardstick: t.Object({ questions: count, parts }, strict),
  },
  strict
);
