import type { CEETournamentGuess, CEETournamentOutcome } from "../../shared/CEETournamentViews";
import {
  CEE_TOURNAMENT_RATING_11_WEIGHTS,
  CEE_TOURNAMENT_RATING_SMOOTHING,
  scoreCEETournament11,
  type CEETournamentWeights11,
} from "../../shared/CEETournamentStats";
import {
  CEETournamentKnowledge11,
  type CEETournamentReference11,
  type CEETournamentFeedback11,
} from "./CEETournamentProgress11";

import {
  assessCEETournamentDiscipline11,
  canUseCEETournamentClue11,
} from "./CEETournamentDiscipline11";
import { ceeTournamentReference11 as reference11 } from "./CEETournamentReference11";

type Player = { memberId: string; name: string; entrantId: string };
type Guess = Pick<
  CEETournamentGuess,
  "playerId" | "entrantId" | "correct" | "banned" | "franchise"
> & {
  characterId: number;
  /** 服务器收下这一手的时刻和同步轮次。早期离线快照没有时不能据此推断先后因果。 */
  createdAt?: number;
  syncRound?: number;
  feedback: CEETournamentFeedback11 | null;
};
export type CEETournamentQuestion11 = {
  number: number;
  game: number;
  syncMode?: boolean;
  phase?: "settled" | "voided" | "guessing";
  guesses: Guess[];
  outcomes: readonly CEETournamentOutcome[];
};
export interface CEETournamentReplay11 {
  id: string;
  maxAttempts: number;
  players: Player[];
  questions: readonly CEETournamentQuestion11[];
}

const totals = () => ({
  questions: 0,
  guesses: 0,
  probes: 0,
  hits: 0,
  speed: 0,
  points: 0,
  progress: 0,
  openings: 0,
  openingProgress: 0,
  series: 0,
  setup: 0,
  opportunities: 0,
  disciplineQuestions: 0,
  conflicts: 0,
  teamExposure: 0,
  resultUnits: 0,
  progressUnits: 0,
  speedUnits: 0,
  setupUnits: 0,
});
type Totals = ReturnType<typeof totals>;
type Trace = {
  order: number;
  playerId: string;
  characterId: number;
  progress: number;
  parts?: ReturnType<CEETournamentKnowledge11["observe"]>["parts"];
  opportunity?: boolean;
  conflict?: boolean;
  evidence?: string[];
};

function readTeam(
  question: CEETournamentQuestion11,
  entrantId: string,
  active: ReadonlySet<string>,
  reference: CEETournamentReference11,
  calibration: boolean
) {
  const knowledge = new CEETournamentKnowledge11(reference);
  const seen = new Set<number>();
  const traces: Trace[] = [];
  let solver: string | undefined;
  let series: string | undefined;
  for (const [index, guess] of question.guesses.entries()) {
    if (guess.entrantId !== entrantId) continue;
    const { playerId, characterId, correct, banned, feedback } = guess;
    if (!active.has(playerId) || solver) throw new Error("回放有不在场或本方已猜中后的作答");
    const trace: Trace = { order: index + 1, playerId, characterId, progress: 0 };
    traces.push(trace);
    if (correct) solver = playerId;
    else if (!banned) {
      if (guess.franchise) series ??= playerId;
      if (feedback && !seen.has(characterId)) {
        seen.add(characterId);
        Object.assign(trace, knowledge.observe(feedback));
      }
    }
    if (calibration)
      Object.assign(trace, assessCEETournamentDiscipline11(question, index, trace.progress));
  }
  const hit = solver && question.guesses[traces.at(-1)!.order - 1];
  const support =
    calibration && hit
      ? traces.filter((t) =>
          canUseCEETournamentClue11(question, question.guesses[t.order - 1], hit, "setup")
        )
      : traces;
  return { solver, series, traces, support, opening: traces.find((t) => t.parts) };
}

type Team = ReturnType<typeof readTeam>;

/** 首手面对全范围，后手通常只剩少数线索。按各自有新增信息的手数定标，空猜不能降低标尺。 */
function supportScale(teams: readonly Team[]) {
  const initial = { sum: 0, count: 0 };
  const subsequent = { sum: 0, count: 0 };
  for (const { traces, opening } of teams) {
    for (const hand of traces) {
      if (hand.progress <= 0) continue;
      const pool = hand === opening ? initial : subsequent;
      pool.sum += hand.progress;
      pool.count++;
    }
  }
  return (hand: Trace, opening: Trace | undefined) => {
    const pool = hand === opening ? initial : subsequent;
    return pool.sum ? (hand.progress * pool.count) / pool.sum : 0;
  };
}

/** 先把同一人的多次铺垫合起来，再让增益递减。多猜不会凭次数挤掉队友的份额。 */
function setupShares(team: Team, scale?: ReturnType<typeof supportScale>) {
  const credits = new Map<string, number>();
  for (const hand of team.support) {
    const value = scale ? scale(hand, team.opening) : hand.progress;
    if (value > 0) credits.set(hand.playerId, (credits.get(hand.playerId) ?? 0) + value);
  }
  let total = 0;
  for (const [memberId, value] of credits) {
    const credit = scale ? value / (1 + value) : value;
    credits.set(memberId, credit);
    total += credit;
  }
  return { credits, total };
}

/** 队伍共享次数，个人部分按当局实际出手人数平摊预算，避免把队友消耗全部记到命中者头上。 */
function hitEfficiency(attempt: number, attemptsBySolver: number, limit: number, members: number) {
  const team = (limit + 1 - attempt) / limit;
  if (members === 1) return team;
  const individual = Math.max(0, 1 - ((attemptsBySolver - 1) * members) / limit);
  return 0.7 * team + 0.3 * individual;
}

function settleTeam(
  outcome: CEETournamentOutcome,
  active: Set<string>,
  team: Team,
  maxAttempts: number,
  scale?: ReturnType<typeof supportScale>
) {
  const { solver, series, traces, opening: first } = team;
  const { kind, gain, attempt } = outcome;
  if (!Number.isFinite(gain) || gain < 0 || (gain > 0 && kind !== "exact" && kind !== "franchise"))
    throw new Error("结算分数与命中类型不符");
  if ((kind === "exact") !== Boolean(solver) || (kind === "franchise" && !series))
    throw new Error("缺少得分归属，不能把隐藏的线索猜作某人的贡献");
  if (
    solver &&
    (attempt === null || !Number.isInteger(attempt) || attempt < 1 || attempt > maxAttempts)
  )
    throw new Error("猜中手数超出本场范围");
  const scorer = solver ?? (kind === "franchise" ? series : undefined);
  const { credits, total } = setupShares(team, scale);
  return Array.from(active, (memberId) => {
    const own = traces.filter((t) => t.playerId === memberId);
    const row = totals();
    row.questions = 1;
    row.guesses = own.length;
    row.probes = own.filter((t) => t.parts).length;
    row.disciplineQuestions = Number(own.some((t) => t.opportunity));
    row.conflicts = Number(own.some((t) => t.conflict));
    row.hits = Number(memberId === solver);
    row.series = Number(memberId === series);
    if (row.hits && attempt !== null)
      row.speed = hitEfficiency(attempt, own.length, maxAttempts, scale ? active.size : 1);
    row.points = memberId === scorer ? gain : 0;
    row.progress = own.reduce((sum, t) => sum + t.progress, 0);
    if (first?.playerId === memberId) {
      row.openings = 1;
      row.openingProgress = first.progress;
    }
    // 只在队友命中前有有效铺垫时记一次机会。分母包含命中者前面提供的信息。
    if (solver && !row.hits && total > 0) {
      row.setup = (credits.get(memberId) ?? 0) / total;
      row.opportunities = 1;
    }
    // 加时命中有贡献，但不改回放中为零的实际得分。
    row.resultUnits = active.size * (row.points || row.hits);
    row.teamExposure = 1 / active.size;
    return { memberId, row };
  });
}

function accumulate(target: Totals, source: Totals) {
  for (const key of Object.keys(target) as (keyof Totals)[]) target[key] += source[key];
}

function summarize(
  player: Player,
  stats: Totals,
  padding: number,
  weights: CEETournamentWeights11
) {
  const { hits, questions, speed, setup, opportunities } = stats;
  return {
    ...player,
    ...stats,
    ...scoreCEETournament11(stats, questions, padding, weights),
    efficiency: hits ? speed / hits : null,
    setupShare: opportunities ? setup / opportunities : null,
  };
}

/**
 * 起手和后手分别按本场每手平均新增量换算。将「每题贡献」与「每手质量」取调和平均，
 * 防止堆次数或只猜一手就占优。按该局实际队员数折算个人平均应有的出手机会。
 */
function adjustedProgress(sum: Totals, yard: Totals, whole = sum) {
  const { openings, openingProgress, progress, probes, teamExposure } = yard;
  const relative = (value: number, count: number, total: number) =>
    total ? (value * count) / total : 0;
  const produced =
    relative(sum.openingProgress, openings, openingProgress) +
    relative(sum.progress - sum.openingProgress, probes - openings, progress - openingProgress);
  const expected = (probes * whole.teamExposure) / teamExposure;
  return expected > 0 ? (whole.questions * 2 * produced) / (whole.probes + expected) : 0;
}

// 按人局观察命中效率和助攻份额，机会越少越接近中性。全场共同求中心，
// 让各局按实际出场题数相加后恰好平衡。整局没有机会不参与求解，也不受其他局影响。
function calibrateOpportunities(
  rows: readonly Totals[],
  value: "speed" | "setup" | "conflicts",
  count: "hits" | "opportunities" | "disciplineQuestions",
  scale: number,
  padding: number
) {
  const observed = rows.filter((row) => row[count] > 0);
  const delta = (row: Totals, center: number) => {
    const n = row[count];
    const d = row[value] / n - center;
    return ((n / (n + padding)) * d) / Math.hypot(scale, d);
  };
  let low = 0;
  let high = 1;
  for (let step = 0; step < 48 && observed.length; step++) {
    const center = (low + high) / 2;
    const balance = observed.reduce((sum, row) => sum + row.questions * delta(row, center), 0);
    if (balance === 0) {
      low = high = center;
      break;
    }
    if (balance > 0) low = center;
    else high = center;
  }
  const center = (low + high) / 2;
  return (row: Totals) => {
    const shift = row[count] ? delta(row, center) : 0;
    return Math.abs(shift) < 1e-14 ? 0 : shift;
  };
}

function readMatch(
  match: CEETournamentReplay11,
  reference: CEETournamentReference11,
  weights: CEETournamentWeights11,
  calibration = true
) {
  const { players, maxAttempts } = match;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new Error("无效的猜测上限");
  if (new Set(players.map((p) => p.memberId)).size !== players.length)
    throw new Error("出场成员重复");
  const questions = match.questions.filter((q) => q.phase !== "voided");
  const present = new Map<number, Set<string>>();
  for (const question of questions) {
    const sides = new Set(question.outcomes.map((o) => o.entrantId));
    if (question.phase === "guessing" || !sides.size || sides.size !== question.outcomes.length)
      throw new Error("只接受各方结算完整的回放");
    const members = present.get(question.game) ?? new Set<string>();
    for (const guess of question.guesses) members.add(guess.playerId);
    present.set(question.game, members);
  }
  const ledger = new Map<string, Totals>();
  const gameLedgers = new Map<number, Map<string, Totals>>();
  const rounds = questions.map((question) => ({
    question,
    sides: question.outcomes.map((outcome) => {
      const active = new Set(
        players
          .filter(
            (p) => p.entrantId === outcome.entrantId && present.get(question.game)?.has(p.memberId)
          )
          .map((p) => p.memberId)
      );
      const team = readTeam(question, outcome.entrantId, active, reference, calibration);
      return { outcome, active, team };
    }),
  }));
  const scale = calibration
    ? supportScale(rounds.flatMap(({ sides }) => sides.map(({ team }) => team)))
    : undefined;
  const traces = rounds.map(({ question, sides }) => {
    const game = gameLedgers.get(question.game) ?? new Map<string, Totals>();
    gameLedgers.set(question.game, game);
    const hands: Trace[] = [];
    for (const { outcome, active, team } of sides) {
      hands.push(...team.traces);
      for (const { memberId, row } of settleTeam(outcome, active, team, maxAttempts, scale)) {
        const sum = ledger.get(memberId) ?? totals();
        accumulate(sum, row);
        ledger.set(memberId, sum);
        const section = game.get(memberId) ?? totals();
        accumulate(section, row);
        game.set(memberId, section);
      }
    }
    if (hands.length !== question.guesses.length) throw new Error("作答与结算队伍不符");
    return {
      number: question.number,
      game: question.game,
      hands: hands.sort((a, b) => a.order - b.order),
    };
  });

  // 单场四项分别以本场人题均值为 1，缺项按中性算。整届合并未舍入的单场总量。
  const yard = totals();
  for (const sum of ledger.values()) accumulate(yard, sum);
  for (const sum of ledger.values()) {
    sum.progressUnits = adjustedProgress(sum, yard);
    yard.progressUnits += sum.progressUnits;
  }
  const sections = [...gameLedgers.values()].flatMap((game) => [...game.values()]);
  const speed = calibrateOpportunities(sections, "speed", "hits", 0.15, 3);
  const support = calibrateOpportunities(sections, "setup", "opportunities", 0.25, 3);
  const conflict = calibrateOpportunities(sections, "conflicts", "disciplineQuestions", 0.2, 6);
  for (const game of gameLedgers.values()) {
    for (const [memberId, row] of game) {
      const total = ledger.get(memberId)!;
      row.speedUnits = row.questions * (1 + speed(row));
      // 团队协作由命中前的有效铺垫和无新增线索的范围冲突合成，各自无机会时为中性。
      row.setupUnits = row.questions * (1 + 0.75 * support(row) - 0.25 * conflict(row));
      total.speedUnits += row.speedUnits;
      total.setupUnits += row.setupUnits;
    }
  }
  const linesOf = (rows: Map<string, Totals>) =>
    players.flatMap((player) => {
      const sum = rows.get(player.memberId);
      // 分局按整场的出手效率折算，让分局贡献按题数相加恰好还原整场。
      if (sum && rows !== ledger)
        sum.progressUnits = adjustedProgress(sum, yard, ledger.get(player.memberId)!);
      if (!sum) return [];
      for (const k of ["resultUnits", "progressUnits"] as const)
        sum[k] = yard[k] ? (sum[k] * yard.questions) / yard[k] : sum.questions;
      // 只收窄得分指数偏离均值的幅度；个人的实际得分和命中数仍按原始结算。
      if (calibration) sum.resultUnits = (sum.questions + sum.resultUnits) / 2;
      return [summarize(player, sum, 0, weights)];
    });
  const lines = linesOf(ledger);
  const games =
    gameLedgers.size > 1
      ? [...gameLedgers].map(([game, rows]) => ({ game, lines: linesOf(rows) }))
      : [];
  return { id: match.id, lines, traces, games };
}

/** 正式单场统计和离线试算共用一份算法。分局沿用整场的尺子。 */
export function readCEETournamentRating11Match(replay: CEETournamentReplay11) {
  return readMatch(replay, reference11, CEE_TOURNAMENT_RATING_11_WEIGHTS);
}

/** 数字参数复现最初的得分、推进双项试算，不套用正式版的尺度校准。 */
export function calculateCEETournamentRating11(
  replays: readonly CEETournamentReplay11[],
  reference: CEETournamentReference11 = reference11,
  mix: CEETournamentWeights11 | number = CEE_TOURNAMENT_RATING_11_WEIGHTS
) {
  const weights =
    typeof mix === "number" ? { result: mix, progress: 1 - mix, speed: 0, setup: 0 } : mix;
  const values = Object.values(weights);
  if (
    !values.every((n) => n >= 0 && n <= 1) ||
    Math.abs(values.reduce((a, b) => a + b, 0) - 1) > 1e-10
  )
    throw new Error("各项权重必须非负且合计为一");
  if (new Set(replays.map((m) => m.id)).size !== replays.length) throw new Error("比赛编号重复");
  const event = new Map<string, { player: Player; sum: Totals }>();
  const matches = replays.map((replay) => {
    const { id, lines, traces } = readMatch(replay, reference, weights, typeof mix !== "number");
    return { id, lines, traces };
  });
  for (const { lines } of matches) {
    for (const line of lines) {
      const { memberId, name, entrantId } = line;
      const entry = event.get(memberId) ?? { player: { memberId, name, entrantId }, sum: totals() };
      accumulate(entry.sum, line);
      event.set(line.memberId, entry);
    }
  }
  const players = Array.from(event.values(), ({ player, sum }) =>
    summarize(player, sum, CEE_TOURNAMENT_RATING_SMOOTHING, weights)
  );
  return { weights, matches, players };
}
