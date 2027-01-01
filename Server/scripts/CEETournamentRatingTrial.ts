/**
 * 只读离线试算。bun --no-env-file run scripts/CEETournamentRatingTrial.ts 赛后回放.json 参考分布.json
 * 两个输入分别为 TrialMatch[] 和 CEETrialReference，按同一赛事内的稳定席位编号关联。
 * 仅收录已结算且可完整回看的题。输出逐手贡献、逐场与整届汇总，不接入实时榜单、奖励和预测。
 */
import type { CEETournamentGuess, CEETournamentOutcome } from "../src/shared/CEETournamentViews";
import { CEE_TOURNAMENT_RATING_SMOOTHING } from "../src/shared/CEETournamentStats";
import {
  CEETrialKnowledge,
  type CEETrialReference,
  type TrialFeedback,
} from "./CEETournamentProgressTrial";

type Player = { memberId: string; name: string; entrantId: string };
type Guess = Pick<
  CEETournamentGuess,
  "playerId" | "entrantId" | "correct" | "banned" | "franchise"
> & {
  characterId: number;
  feedback: TrialFeedback | null;
};
type Question = {
  number: number;
  game: number;
  phase?: "settled" | "voided" | "guessing";
  guesses: Guess[];
  outcomes: CEETournamentOutcome[];
};
export interface TrialMatch {
  id: string;
  maxAttempts: number;
  players: Player[];
  questions: Question[];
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
  teamExposure: 0,
  resultUnits: 0,
  progressUnits: 0,
});
type Totals = ReturnType<typeof totals>;
type Trace = {
  order: number;
  playerId: string;
  characterId: number;
  progress: number;
  parts?: ReturnType<CEETrialKnowledge["observe"]>["parts"];
};

function readTeam(
  question: Question,
  entrantId: string,
  active: ReadonlySet<string>,
  reference: CEETrialReference
) {
  const knowledge = new CEETrialKnowledge(reference);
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
  }
  return { solver, series, traces };
}

function settleTeam(
  outcome: CEETournamentOutcome,
  active: Set<string>,
  { solver, series, traces }: ReturnType<typeof readTeam>,
  maxAttempts: number
) {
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
  const teamProgress = traces.reduce((sum, t) => sum + t.progress, 0);
  const first = traces.find((t) => t.parts);
  return Array.from(active, (memberId) => {
    const own = traces.filter((t) => t.playerId === memberId);
    const row = totals();
    row.questions = 1;
    row.guesses = own.length;
    row.probes = own.filter((t) => t.parts).length;
    row.hits = Number(memberId === solver);
    row.series = Number(memberId === series);
    row.speed = row.hits && attempt !== null ? (maxAttempts + 1 - attempt) / maxAttempts : 0;
    row.points = memberId === scorer ? gain : 0;
    row.progress = own.reduce((sum, t) => sum + t.progress, 0);
    if (first?.playerId === memberId) {
      row.openings = 1;
      row.openingProgress = first.progress;
    }
    // 只描述队友命中前的信息份额，不把这个相关性再加进 Rating。
    if (solver && !row.hits && teamProgress > 0) {
      row.setup = row.progress / teamProgress;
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

function summarize(player: Player, stats: Totals, padding: number, resultWeight: number) {
  const { hits, questions, speed, setup, opportunities, resultUnits, progressUnits } = stats;
  const resultIndex = (resultUnits + padding) / (questions + padding);
  const progressIndex = (progressUnits + padding) / (questions + padding);
  return {
    ...player,
    ...stats,
    resultIndex,
    progressIndex,
    rating: resultWeight * resultIndex + (1 - resultWeight) * progressIndex,
    efficiency: hits ? speed / hits : null,
    setupShare: opportunities ? setup / opportunities : null,
  };
}

/**
 * 起手和后手分别按本场每手平均新增量换算。将「每题贡献」与「每手质量」取调和平均，
 * 防止堆次数或只猜一手就占优。按该局实际队员数折算个人平均应有的出手机会。
 */
function adjustedProgress(sum: Totals, yard: Totals) {
  const { openings, openingProgress, progress, probes, teamExposure } = yard;
  const relative = (value: number, count: number, total: number) =>
    total ? (value * count) / total : 0;
  const produced =
    relative(sum.openingProgress, openings, openingProgress) +
    relative(sum.progress - sum.openingProgress, probes - openings, progress - openingProgress);
  const expected = (probes * sum.teamExposure) / teamExposure;
  return expected > 0 ? (sum.questions * 2 * produced) / (sum.probes + expected) : 0;
}

function readMatch(match: TrialMatch, reference: CEETrialReference, resultWeight: number) {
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
  const traces = questions.map((question) => {
    const hands: Trace[] = [];
    for (const outcome of question.outcomes) {
      const active = new Set(
        players
          .filter(
            (p) => p.entrantId === outcome.entrantId && present.get(question.game)?.has(p.memberId)
          )
          .map((p) => p.memberId)
      );
      const team = readTeam(question, outcome.entrantId, active, reference);
      hands.push(...team.traces);
      for (const { memberId, row } of settleTeam(outcome, active, team, maxAttempts)) {
        const sum = ledger.get(memberId) ?? totals();
        accumulate(sum, row);
        ledger.set(memberId, sum);
      }
    }
    if (hands.length !== question.guesses.length) throw new Error("作答与结算队伍不符");
    return {
      number: question.number,
      game: question.game,
      hands: hands.sort((a, b) => a.order - b.order),
    };
  });

  // 单场两项分别以本场人题均值为 1，缺项按中性算。整届合并未舍入的单场总量。
  const yard = totals();
  for (const sum of ledger.values()) accumulate(yard, sum);
  for (const sum of ledger.values()) {
    sum.progressUnits = adjustedProgress(sum, yard);
    yard.progressUnits += sum.progressUnits;
  }
  const lines = players.flatMap((player) => {
    const sum = ledger.get(player.memberId);
    if (!sum) return [];
    for (const k of ["resultUnits", "progressUnits"] as const)
      sum[k] = yard[k] ? (sum[k] * yard.questions) / yard[k] : sum.questions;
    return [summarize(player, sum, 0, resultWeight)];
  });
  return { id: match.id, lines, traces };
}

export function trialCEETournamentRating(
  replays: readonly TrialMatch[],
  reference: CEETrialReference,
  resultWeight = 0.75
) {
  if (!(resultWeight >= 0 && resultWeight <= 1)) throw new Error("赛果权重超出范围");
  if (new Set(replays.map((m) => m.id)).size !== replays.length) throw new Error("比赛编号重复");
  const event = new Map<string, { player: Player; sum: Totals }>();
  const matches = replays.map((replay) => readMatch(replay, reference, resultWeight));
  for (const { lines } of matches) {
    for (const line of lines) {
      const { memberId, name, entrantId } = line;
      const entry = event.get(memberId) ?? { player: { memberId, name, entrantId }, sum: totals() };
      accumulate(entry.sum, line);
      event.set(line.memberId, entry);
    }
  }
  const players = Array.from(event.values(), ({ player, sum }) =>
    summarize(player, sum, CEE_TOURNAMENT_RATING_SMOOTHING, resultWeight)
  );
  return { resultWeight, matches, players };
}

if (import.meta.main) {
  const [replays, reference] = Bun.argv.slice(2);
  if (!replays || !reference) throw new Error("需要赛后回放和冻结的参考分布两个 JSON 文件");
  const result = trialCEETournamentRating(
    await Bun.file(replays).json(),
    await Bun.file(reference).json()
  );
  console.log(JSON.stringify(result));
}
