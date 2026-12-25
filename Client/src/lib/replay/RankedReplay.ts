import {
  CEE_RANKED_ATTEMPTS,
  CEE_RANKED_GAME_MS,
  CEE_RANKED_OVERTIME_ATTEMPTS,
} from "@bakagame/shared/values";
import type {
  CEEGuess,
  CEERankedGameSummary,
  CEERankedSeatView,
  CEERankedSeriesView,
  RankedReplay,
} from "@bakagame/shared";
import type { CEEReplayBoard } from "./CEEReplay";
import { readingTime, type ReplayChapter, type ReplayStep } from "./Timeline";

type Side = "self" | "opponent";

type RankedEvent =
  | { type: "guess"; at: number; side: Side; guess: CEEGuess }
  | { type: "overtime"; at: number }
  | { type: "surrender"; at: number; side: Side };

/** 一局排好的步骤，以及每一步背后发生的事（`events[n]` 对应第 n + 2 步，第 1 步是开局）。 */
interface RankedGame {
  summary: CEERankedGameSummary;
  events: RankedEvent[];
}

/** 刚打完的一场手里就有全部内容，不必再向接口取。 */
export const rankedReplayOf = ({
  seriesId,
  tier,
  self,
  opponent,
  games,
}: CEERankedSeriesView): RankedReplay => ({
  seriesId,
  tier,
  endedAt: games.at(-1)?.endedAt ?? 0,
  self: { name: self.name, points: self.points },
  opponent: { name: opponent.name, points: opponent.points, isBot: opponent.isBot },
  games,
});

export interface RankedReplayPlan {
  replay: RankedReplay;
  games: RankedGame[];
  chapters: ReplayChapter[];
}

const SIDE_NAME: Record<Side, string> = { self: "你", opponent: "对手" };

/** 进入加时的时刻没有单独记下来：常规时间走完，或双方都先用光了次数，以先到的为准。 */
function overtimeAt({ startedAt, guesses, opponentGuesses }: CEERankedGameSummary): number {
  const deadline = startedAt + CEE_RANKED_GAME_MS;
  const exhausted = [guesses, opponentGuesses].map(
    (list) => list[CEE_RANKED_ATTEMPTS - 1]?.createdAt ?? Number.POSITIVE_INFINITY
  );
  return Math.min(deadline, Math.max(...exhausted));
}

function eventsOf(summary: CEERankedGameSummary): RankedEvent[] {
  const guess = (side: Side) => (item: CEEGuess) =>
    ({ type: "guess", at: item.createdAt, side, guess: item }) satisfies RankedEvent;
  const events: RankedEvent[] = [
    ...summary.guesses.map(guess("self")),
    ...summary.opponentGuesses.map(guess("opponent")),
  ];
  // 排序是稳定的：加时排在同一刻用光次数的那一次之后。
  if (summary.overtime) events.push({ type: "overtime", at: overtimeAt(summary) });
  events.sort((left, right) => left.at - right.at);
  if (summary.reason === "surrender" && summary.winner)
    events.push({
      type: "surrender",
      at: summary.endedAt,
      side: summary.winner === "self" ? "opponent" : "self",
    });
  return events;
}

function stepOf(event: RankedEvent): ReplayStep {
  const { at } = event;
  if (event.type === "overtime")
    return {
      at,
      label: `进入加时，每人再加 ${CEE_RANKED_OVERTIME_ATTEMPTS} 次`,
      mark: "vote",
      hold: readingTime(8),
    };
  const who = SIDE_NAME[event.side];
  if (event.type === "surrender")
    return { at, label: `${who}认输了`, mark: "out", hold: readingTime(4) };
  const { correct, partial, character } = event.guess;
  if (correct) return { at, label: `${who}猜中了`, mark: "hit", hold: readingTime(8) };
  return {
    at,
    label: `${who}猜了${character.nameCn || character.name}${partial ? "，作品命中" : ""}`,
    hold: readingTime(8),
  };
}

/** 一场排位：一局一章，双方的出手按先后并成一条时间线。 */
export function buildRankedReplay(replay: RankedReplay): RankedReplayPlan {
  const games = replay.games.map((summary) => ({ summary, events: eventsOf(summary) }));
  return {
    replay,
    games,
    chapters: games.map(({ summary, events }) => ({
      id: String(summary.number),
      label: `第 ${summary.number} 局`,
      startedAt: summary.startedAt,
      endedAt: summary.endedAt,
      steps: [
        { at: summary.startedAt, label: `第 ${summary.number} 局开始`, hold: readingTime(4) },
        ...events.map(stepOf),
        { at: summary.endedAt, label: "揭晓角色", mark: "reveal" },
      ],
    })),
  };
}

export interface RankedReplayFrame {
  scene: "opening" | "playing" | "result";
  /** 到这一刻为止的比分、次数与各局胜负，交给对局里那块记分牌。 */
  series: CEERankedSeriesView;
  /** 双方各一张猜测表，自己在前。 */
  boards: CEEReplayBoard[];
}

const markOf = ({ correct, partial }: CEEGuess) => (correct ? "✔" : partial ? "💡" : "❌");

/** 第几局第几步的画面。 */
export function rankedReplayFrame(
  { replay, games }: RankedReplayPlan,
  index: number,
  step: number
): RankedReplayFrame {
  const { summary, events } = games[index];
  const over = step >= events.length + 2;
  const past = events.slice(0, Math.max(0, step - 1));
  const last = past.at(-1);
  const finished = games.slice(0, over ? index + 1 : index).map((game) => game.summary);
  const allowance =
    CEE_RANKED_ATTEMPTS +
    (past.some(({ type }) => type === "overtime") ? CEE_RANKED_OVERTIME_ATTEMPTS : 0);

  const boardOf = (side: Side): CEEReplayBoard => {
    const guesses = past.flatMap((event) =>
      event.type === "guess" && event.side === side ? [event.guess] : []
    );
    const surrendered = past.some((event) => event.type === "surrender" && event.side === side);
    const solved = guesses.some(({ correct }) => correct);
    return {
      id: side,
      name: SIDE_NAME[side],
      attempts: guesses.length,
      marks: guesses.map(markOf).join("") + (surrendered ? "🏳️" : ""),
      status: solved
        ? "solved"
        : surrendered
          ? "surrendered"
          : guesses.length >= allowance
            ? "exhausted"
            : "playing",
      picks: guesses.map((guess) => ({
        id: guess.id,
        playerName: guess.playerName,
        name: guess.character.nameCn || guess.character.name,
        correct: guess.correct,
        partial: guess.partial,
        guess,
      })),
      active: !over && last !== undefined && last.type !== "overtime" && last.side === side,
    };
  };
  const boards = [boardOf("self"), boardOf("opponent")];

  const seat = (side: Side, board: CEEReplayBoard): CEERankedSeatView => ({
    name: replay[side].name,
    isBot: side === "opponent" && replay.opponent.isBot,
    rating: null,
    placementPlayed: null,
    // 整场放完时用记录里的比分：早先平局各得半分，单数胜局会对不上。
    points:
      over && index === games.length - 1
        ? replay[side].points
        : finished.filter(({ winner }) => winner === side).length,
    attempts: board.attempts,
    allowance,
    finished: board.status !== "playing",
    online: true,
  });
  return {
    scene: step === 0 ? "opening" : over ? "result" : "playing",
    boards,
    series: {
      seriesId: replay.seriesId,
      tier: replay.tier,
      phase: !over ? "playing" : index === games.length - 1 ? "settled" : "intermission",
      rated: true,
      self: seat("self", boards[0]),
      opponent: seat("opponent", boards[1]),
      game: over
        ? null
        : {
            number: summary.number,
            phase: "playing",
            startsAt: summary.startedAt,
            deadlineAt: null,
            guesses: [],
            opponentGuesses: [],
            hints: [],
          },
      nextGameAt: null,
      games: finished,
      result: null,
    },
  };
}
