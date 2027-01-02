// ==================== 赛事：一场对局的推进 ====================
// 实时推进与重启后的重放走同一个应用函数：它只看事件与当前状态，不读时钟，结果也不取决于
// 随机数，并且从不拒绝。能不能做由上半部分的检查事先判断，界面上的按钮与命令共用同一份判断。
import type { CEETournamentOutcome } from "../../shared/CEETournament";
import {
  beginCEERound,
  ceeActionProblem,
  recordCEEGuess,
  tickCEERound,
  unitHasActor,
  type CEEActionProblem,
} from "../CEERound";
import {
  createCEETournamentBans,
  isCEETournamentBanned,
  lockCEETournamentFranchise,
  settleCEETournamentBans,
} from "./CEETournamentBans";
import { withholdCEETournamentClues } from "./CEETournamentClues";
import type { CEETournamentEvent, CEETournamentFranchise } from "./CEETournamentEvents";
import {
  ceeTournamentEntrantOf,
  ceeTournamentUnitOf,
  isCEETournamentBenched,
  isCEETournamentBetweenGames,
  type CEETournamentMark,
  type CEETournamentPlay,
  type CEETournamentPlayRuling,
  type CEETournamentQuestion,
} from "./CEETournamentPlay";
import {
  nextCEETournamentGame,
  settleCEETournamentSeries,
  type CEETournamentHit,
} from "./CEETournamentScoring";
import { ceeTournamentCloseness, type CEETournamentShotSheet } from "./CEETournamentTally";
import { AppError } from "../Errors";

// ---------- 检查 ----------

export type CEETournamentPlayAction = "start" | "void" | "resume" | "resetBans" | "nextGame";

const isGuessing = ({ question }: CEETournamentPlay) => question?.phase === "guessing";
const PROBLEMS: Record<CEETournamentPlayAction, (play: CEETournamentPlay) => string | null> = {
  start: (play) => {
    if (play.series.ranking) return "比赛已经结束";
    if (isGuessing(play)) return "当前题还没结束";
    return isCEETournamentBetweenGames(play) ? "本局已分出胜负，请先开始下一局" : null;
  },
  void: (play) => (isGuessing(play) ? null : "现在没有进行中的题目"),
  resume: (play) => (play.pause ? null : "比赛没有暂停"),
  resetBans: (play) => {
    if (play.series.ranking) return "比赛已经结束";
    if (isGuessing(play)) return "答题中不能清空作品 BP";
    const locked = Object.values(play.bans.locked).some((entries) => entries.length > 0);
    return locked ? null : "还没有锁定任何作品系列";
  },
  nextGame: (play) => (isCEETournamentBetweenGames(play) ? null : "本局还没有分出胜负"),
};
/** 裁判的操作此刻为什么不能做；可以做时为 null。 */
export const ceeTournamentPlayProblem = (
  play: CEETournamentPlay,
  action: CEETournamentPlayAction
): string | null => PROBLEMS[action](play);
export function requireCEETournamentAction(
  play: CEETournamentPlay,
  action: CEETournamentPlayAction
): void {
  const problem = ceeTournamentPlayProblem(play, action);
  if (problem) throw new AppError("INVALID_PHASE", problem);
}

/** 选手此刻为什么不能猜；轮到他时为 null。 */
function guessProblem(play: CEETournamentPlay, seatId: string): CEEActionProblem | null {
  if (play.question?.phase !== "guessing")
    return { code: "INVALID_PHASE", message: "现在没有进行中的题目" };
  if (play.pause) return { code: "MATCH_PAUSED", message: "比赛已暂停，恢复后再猜" };
  return ceeActionProblem(play.room, play.room.players.get(seatId)!);
}
/** 此刻轮不轮得到他猜，供界面决定要不要给搜索框；与命令同一份判断。 */
export const canCEETournamentGuess = (play: CEETournamentPlay, seatId: string): boolean =>
  guessProblem(play, seatId) === null;
/** 选手能不能猜。`characterId` 省略时只看轮不轮得到他猜。 */
export function requireCEETournamentGuess(
  play: CEETournamentPlay,
  seatId: string,
  characterId?: number
): void {
  const problem = guessProblem(play, seatId);
  if (problem) throw new AppError(problem.code, problem.message);
  const entrantId = ceeTournamentEntrantOf(play, seatId);
  const repeated = play.room.round!.guesses.some(
    (guess) =>
      guess.character.id === characterId &&
      play.question!.marks.get(guess.id)!.entrantId === entrantId
  );
  if (repeated) throw new AppError("CHARACTER_REPEATED", "本题已经猜过这个角色，不会再扣次数");
}

// ---------- 应用事件 ----------

export function applyCEETournamentEvent(play: CEETournamentPlay, event: CEETournamentEvent): void {
  play.lastAt = event.at;
  takeEvent(play, event);
  const ruling = rulingOf(event);
  if (ruling) play.rulings.push({ ...ruling, at: event.at, number: play.question!.number });
}
/** 要写进裁判记录的那几种。 */
function rulingOf(
  event: CEETournamentEvent
): Pick<CEETournamentPlayRuling, "kind" | "note" | "by"> | null {
  switch (event.type) {
    case "voided":
      return { kind: "void", note: event.note, by: event.by };
    case "bansReset":
      return { kind: "resetBans", note: null, by: event.by };
    case "started":
      return event.waived === null ? null : { kind: "start", note: event.waived, by: event.by };
    case "resumed":
      return event.waived === null ? null : { kind: "resume", note: event.waived, by: event.by };
    default:
      return null;
  }
}
function takeEvent(play: CEETournamentPlay, event: CEETournamentEvent): void {
  switch (event.type) {
    case "started":
      return startQuestion(play, event);
    case "guessed":
      return takeGuess(play, event);
    case "elapsed":
      return elapse(play, event);
    case "paused":
      return pause(play, event.at);
    case "resumed":
      return resume(play, event.at);
    case "voided":
      return voidQuestion(play, event.note);
    case "xray":
      play.xray = event.on;
      return;
    case "bansReset":
      return clearBans(play);
    case "gameStarted":
      return startGame(play);
  }
}
type EventOf<T extends CEETournamentEvent["type"]> = Extract<CEETournamentEvent, { type: T }>;
/** 记下系列的名字，只留编号参与比对。 */
function noteFranchise(
  play: CEETournamentPlay,
  franchise: CEETournamentFranchise | null
): string | null {
  if (!franchise) return null;
  play.franchiseNames.set(franchise.id, franchise.name);
  return franchise.id;
}

function startQuestion(play: CEETournamentPlay, event: EventOf<"started">): void {
  const { room } = play;
  for (const player of room.players.values())
    player.membership = isCEETournamentBenched(play, ceeTournamentEntrantOf(play, player.id))
      ? "spectator"
      : "active";
  // 提示在赛事里固定关闭，随机源只用来挑提示，这里不会取到。
  beginCEERound(room, event.answer, [], event.at, () => 0);
  play.usedAnswers.push(event.answer.id);
  play.question = {
    number: room.roundNumber,
    game: play.series.number,
    overtime: play.series.game.phase === "overtime",
    phase: "guessing",
    franchise: noteFranchise(play, event.franchise),
    marks: new Map(),
    independentBans: event.independentBans === true && play.frozen.rules.scoring.bans?.every === 1,
    shownBans: play.bans,
    startedAt: event.at,
    pausedMs: 0,
    voidNote: null,
    outcomes: [],
  };
}

function takeGuess(play: CEETournamentPlay, event: EventOf<"guessed">): void {
  const { room } = play;
  const { seatId, character, correct, partial, feedback, at } = event;
  const question = play.question!;
  const { guesses, syncRound } = room.round!;
  const player = room.players.get(seatId)!;
  const entrantId = ceeTournamentEntrantOf(play, seatId);
  const franchise = noteFranchise(play, event.franchise);
  // 编号由题号与次序推出：重放出来的和当时推送过的是同一个。
  const id = `${question.number}-${guesses.length + 1}`;
  const verdict = { character, correct, partial, feedback };
  const guess = { id, playerId: seatId, playerName: player.name, ...verdict };
  recordCEEGuess(room, player, { ...guess, syncRound, createdAt: at }, at);
  const banned = !correct && isCEETournamentBanned(question.shownBans, entrantId, franchise);
  question.marks.set(id, {
    entrantId,
    franchise,
    banned,
    attempt: ceeTournamentUnitOf(play, entrantId)!.attempts,
    elapsedMs: at - question.startedAt - question.pausedMs,
  });
  // 先判本次，再锁下一次。命中本身不能把答案系列写进题中的公开列表。
  if (question.independentBans && !correct && !banned && franchise !== null)
    question.shownBans = lockCEETournamentFranchise(question.shownBans, entrantId, franchise);
  settleIfDone(play);
}

/** 到时没猜按在线人数扣次；整队都不在线时按一人算，否则这一题会一直等下去。 */
function elapse(play: CEETournamentPlay, event: EventOf<"elapsed">): void {
  const { room } = play;
  const offline = new Set(event.offline);
  for (const player of room.players.values()) player.online = !offline.has(player.id);
  for (const unit of room.round!.units.values()) {
    if (unit.ended || unitHasActor(room, unit)) continue;
    const seatId = unit.memberIds.find((id) => room.players.get(id)!.status === "playing");
    if (seatId) room.players.get(seatId)!.online = true;
  }
  tickCEERound(room, event.at);
  for (const player of room.players.values()) player.online = true;
  settleIfDone(play);
}

function pause(play: CEETournamentPlay, at: number): void {
  const remaining = new Map<string, number>();
  for (const unit of play.room.round!.units.values()) {
    if (unit.deadlineAt === null) continue;
    remaining.set(unit.id, Math.max(0, unit.deadlineAt - at));
    unit.deadlineAt = null;
  }
  play.pause = { since: at, remaining };
}
function resume(play: CEETournamentPlay, at: number): void {
  for (const [unitId, left] of play.pause!.remaining)
    play.room.round!.units.get(unitId)!.deadlineAt = at + left;
  play.question!.pausedMs += at - play.pause!.since;
  play.pause = null;
}

/** 作废：不计分、不锁系列，已经猜过的记录仍留着给大家看。 */
function voidQuestion(play: CEETournamentPlay, note: string): void {
  play.question!.phase = "voided";
  play.question!.voidNote = note;
  if (play.question!.independentBans) play.question!.shownBans = play.bans;
  play.pause = null;
  play.room.phase = "settled";
  for (const unit of play.room.round!.units.values()) unit.deadlineAt = null;
}

function startGame(play: CEETournamentPlay): void {
  play.series = nextCEETournamentGame(play.series);
  if (play.frozen.rules.scoring.bans?.betweenGames) clearBans(play);
}
function clearBans(play: CEETournamentPlay): void {
  play.bans = createCEETournamentBans(Object.keys(play.bans.locked));
  if (play.question) play.question.shownBans = play.bans;
}

// ---------- 结算 ----------

/** 猜到了答案的系列，而且那个系列没有对本方锁住。 */
const isFranchiseHit = ({ franchise }: CEETournamentQuestion, mark: CEETournamentMark): boolean =>
  mark.franchise !== null && mark.franchise === franchise && !mark.banned;

/** 一方本题最好的一次命中：猜中答案优先；没被锁的同系列其次。 */
function hitOf(question: CEETournamentQuestion, play: CEETournamentPlay, entrantId: string) {
  let hit: CEETournamentHit = "miss";
  for (const guess of play.room.round!.guesses) {
    const mark = question.marks.get(guess.id)!;
    if (mark.entrantId !== entrantId) continue;
    if (guess.correct) return "exact";
    if (isFranchiseHit(question, mark)) hit = "franchise";
  }
  return hit;
}

/** 各方这一题的结果，对所有人公开：同系列没得分的只算没猜中，免得多说出对手猜到过哪一步。 */
function outcomesOf(
  play: CEETournamentPlay,
  { marks, overtime }: CEETournamentQuestion,
  hits: ReadonlyMap<string, CEETournamentHit>
): CEETournamentOutcome[] {
  const { participants, guesses } = play.room.round!;
  const { exactPoints, franchisePoints } = play.frozen.rules.scoring;
  const points = { miss: 0, franchise: franchisePoints, exact: exactPoints };
  const playing = new Set(participants.map((seatId) => ceeTournamentEntrantOf(play, seatId)));
  const shots = guesses.map(({ id, correct }) => ({ ...marks.get(id)!, correct }));
  return [...hits].flatMap(([entrantId, hit]) => {
    if (!playing.has(entrantId)) return [];
    const own = shots.filter((shot) => shot.entrantId === entrantId);
    const gain = overtime ? 0 : points[hit];
    const missed = own.length > 0 ? "miss" : "idle";
    return {
      entrantId,
      kind: hit === "exact" || (hit === "franchise" && gain > 0) ? hit : missed,
      attempt: own.find(({ correct }) => correct)?.attempt ?? null,
      gain,
    };
  });
}

function shotSheetOf(
  play: CEETournamentPlay,
  question: CEETournamentQuestion
): CEETournamentShotSheet {
  const { participants, guesses, settings } = play.room.round!;
  const { exactPoints, franchisePoints } = play.frozen.rules.scoring;
  return {
    game: play.series.number,
    ...(play.collectRating11 && {
      rating11: {
        game: question.game,
        number: question.number,
        syncMode: settings.syncMode,
        outcomes: question.outcomes,
        guesses: guesses.map(
          ({ id, character, playerId, correct, feedback, createdAt, syncRound }) => {
            const mark = question.marks.get(id)!;
            return {
              playerId,
              entrantId: mark.entrantId,
              characterId: character.id,
              createdAt,
              syncRound,
              correct,
              banned: mark.banned,
              // 同系列归属按当时的实际判分；推进只看选手拿到的反馈。
              franchise: isFranchiseHit(question, mark),
              feedback:
                correct || mark.banned
                  ? null
                  : withholdCEETournamentClues(feedback, play.frozen.rules.clues),
            };
          }
        ),
      },
    }),
    seats: participants.map((seatId) => ({
      seatId,
      entrantId: ceeTournamentEntrantOf(play, seatId),
    })),
    shots: guesses.map((guess) => {
      const mark = question.marks.get(guess.id)!;
      const franchise = isFranchiseHit(question, mark);
      return {
        seatId: guess.playerId,
        entrantId: mark.entrantId,
        correct: guess.correct,
        franchise,
        // 猜已锁的系列等于白用一次，不算推进。
        closeness: mark.banned ? 0 : ceeTournamentCloseness(guess, franchise),
        attempt: mark.attempt,
        elapsedMs: mark.elapsedMs,
        syncRound: guess.syncRound,
      };
    }),
    // 加时与加赛只认猜中。
    points: { exact: exactPoints, franchise: question.overtime ? 0 : franchisePoints },
    maxAttempts: settings.maxAttempts,
    syncMode: settings.syncMode,
  };
}

function settleIfDone(play: CEETournamentPlay): void {
  const question = play.question!;
  if (play.room.phase !== "settled") return;
  question.phase = "settled";
  const { entrants, cuts, rules } = play.frozen;
  const { scoring } = rules;
  const hits = new Map(entrants.map(({ id }) => [id, hitOf(question, play, id)] as const));
  question.outcomes = outcomesOf(play, question, hits);
  play.tally = [...play.tally, shotSheetOf(play, question)];
  const spentMs = play.lastAt - question.startedAt - question.pausedMs;
  play.series = settleCEETournamentSeries(play.series, { scoring, cuts }, hits, spentMs);
  if (question.independentBans) {
    question.shownBans = play.bans;
    return;
  }
  if (!scoring.bans) return;
  const guessed = new Map<string, string[]>();
  for (const { entrantId, franchise } of question.marks.values())
    if (franchise !== null) guessed.set(entrantId, [...(guessed.get(entrantId) ?? []), franchise]);
  play.bans = settleCEETournamentBans(play.bans, guessed, {
    resetEvery: scoring.bans.every,
    reset: scoring.bans.onOvertime && !question.overtime && play.series.game.phase === "overtime",
  });
}
