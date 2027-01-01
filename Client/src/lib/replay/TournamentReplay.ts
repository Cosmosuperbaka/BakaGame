import type {
  CEETournamentGuess,
  CEETournamentLogStep,
  CEETournamentMatchLog,
  CEETournamentMatchView,
  CEETournamentQuestionLog,
} from "@bakagame/shared";
import { formatMatchTime } from "@/lib/tournament/Time";
import { readingTime, type ReplayChapter, type ReplayStep } from "./Timeline";

/** 一题排好的步骤：第 1 步开题，`log.steps[n]` 对应第 n + 2 步，最后一步亮出答案与比分。 */
export interface TournamentReplayQuestion {
  log: CEETournamentQuestionLog;
  startedAt: number;
  steps: ReplayStep[];
}

const nameIn = ({ match }: CEETournamentMatchLog, id: string) =>
  match.entrants.find((entrant) => entrant.id === id)?.name ?? "";

/** 时间轴上会提前看到这些字：猜中的与同名的不写是谁。 */
function guessLabel(
  log: CEETournamentMatchLog,
  { entrantId, playerName, correct, character, banned, franchise }: CEETournamentGuess,
  sealed: boolean
): string {
  const side = nameIn(log, entrantId);
  const who = side === playerName ? side : `${side} 的 ${playerName}`;
  if (correct) return `${who} 猜中了`;
  if (sealed || !character) return `${who} 猜了一次`;
  const name = character.nameCn || character.name;
  return `${who} 猜了 ${name}${banned ? "，系列已锁" : franchise ? "，同系列" : ""}`;
}

function stepOf(
  log: CEETournamentMatchLog,
  { type, at, entrants }: CEETournamentLogStep,
  guess: CEETournamentGuess | undefined,
  sealed: ReadonlySet<string>
): ReplayStep {
  switch (type) {
    case "guess":
      return {
        at,
        label: guess ? guessLabel(log, guess, sealed.has(guess.id)) : "猜了一次",
        mark: guess?.correct ? "hit" : undefined,
        hold: readingTime(8),
      };
    case "elapsed":
      return {
        at,
        label: `${entrants.map(({ id }) => nameIn(log, id)).join("、") || "有人"} 到时没猜`,
        hold: readingTime(6),
      };
    case "paused":
      return { at, label: "比赛暂停", hold: readingTime(6) };
    case "resumed":
      return { at, label: "比赛继续" };
  }
}

export function arrangeTournamentQuestion(
  log: CEETournamentMatchLog,
  question: CEETournamentQuestionLog
): TournamentReplayQuestion {
  const { number, question: shown, steps } = question;
  const summary = log.questions.find((item) => item.number === number)!;
  const sealed = new Set(question.sealed);
  const guesses = shown.guesses.values();
  return {
    log: question,
    startedAt: summary.startedAt,
    steps: [
      { at: summary.startedAt, label: `第 ${number} 题开始`, hold: readingTime(4) },
      ...steps.map((step) =>
        stepOf(log, step, step.type === "guess" ? guesses.next().value : undefined, sealed)
      ),
      summary.voided
        ? { at: summary.endedAt, label: "这一题不计分", mark: "out", hold: readingTime(16) }
        : { at: summary.endedAt, label: "揭晓角色", mark: "reveal" },
    ],
  };
}

/** 一题一章；经过还没取到的，步骤先空着。 */
export const tournamentChapters = (
  { match, questions }: CEETournamentMatchLog,
  stepsOf: (number: number) => ReplayStep[] | null
): ReplayChapter[] =>
  questions.map(({ number, game, scores, voided, startedAt, endedAt }) => ({
    id: String(number),
    label: `第 ${number} 题`,
    note: [
      match.board.bestOf > 1 ? `第 ${game} 局` : null,
      scores.length === 2 ? scores.join(" : ") : formatMatchTime(startedAt),
      voided ? "不计分" : null,
    ]
      .filter((part) => part !== null)
      .join(" · "),
    startedAt,
    endedAt,
    steps: stepsOf(number),
  }));

/** 到最后一步为止答题用掉的时间，暂停的不算。 */
function answeredMs(startedAt: number, past: readonly CEETournamentLogStep[]): number {
  let from = startedAt;
  let used = 0;
  let paused = false;
  for (const { type, at } of past) {
    if (!paused) used += at - from;
    from = at;
    if (type === "paused") paused = true;
    if (type === "resumed") paused = false;
  }
  return used;
}

/**
 * 第几题第几步的画面，与现场看到的是同一种视图，交给现场那一套组件画。
 * 揭晓之前猜中的那一次只说猜中了；开着 X 光就从头亮着答案。
 */
export function tournamentReplayFrame(
  { match, questions }: CEETournamentMatchLog,
  { log, startedAt }: TournamentReplayQuestion,
  step: number,
  revealed: boolean
): CEETournamentMatchView {
  // 回放帧只能从公开答案揭晓，避免展开原始题目时带入裁判核题数据。
  const {
    question: { refereeAnswer: _privateAnswer, ...question },
    before,
    after,
    steps,
  } = log;
  const over = step >= steps.length + 2;
  const { endedAt } = questions.find(({ number }) => number === log.number)!;
  /** 裁判记录跟着放映走：还没放到的不提前写出来。 */
  const ruledBy = (at: number) => match.rulings.filter((entry) => entry.at <= at);
  const base: CEETournamentMatchView = {
    ...match,
    chat: { channel: null, messages: [] },
    phase: "open",
    seats: match.seats.map((seat) => ({ ...seat, online: true })),
    xray: over || revealed,
    pause: null,
    waitingFor: [],
    deliberating: false,
    autoStartAt: null,
    result: null,
    stats: null,
  };
  if (over) {
    const last = log.number === questions.at(-1)?.number;
    return {
      ...base,
      board: after.board,
      entrants: after.entrants,
      question:
        question.phase === "guessing"
          ? { ...question, phase: "voided", voidNote: "没有打完，赛果由裁判裁定" }
          : question,
      result: last ? match.result : null,
      rulings: last ? match.rulings : ruledBy(endedAt),
      stats: last ? match.stats : null,
    };
  }

  const past = steps.slice(0, Math.max(0, step - 1));
  const changes = new Map(
    past.flatMap(({ entrants }) => entrants.map((entry) => [entry.id, entry]))
  );
  const sealed = new Set(revealed ? [] : log.sealed);
  const { clock } = before.board;
  const paused = past.findLast(({ type }) => type === "paused" || type === "resumed");
  return {
    ...base,
    pause: paused?.type === "paused" ? { resumeAt: null } : null,
    rulings: ruledBy(past.at(-1)?.at ?? startedAt),
    board: {
      ...before.board,
      clock: clock && {
        ...clock,
        // 总计时只在正赛里走；开题时没在走的，这一题都不走。
        usedMs: clock.usedMs + (clock.runningSince === null ? 0 : answeredMs(startedAt, past)),
        runningSince: null,
      },
    },
    entrants: before.entrants.map((entrant) => ({
      ...entrant,
      ...changes.get(entrant.id),
      deadlineAt: null,
      remainingMs: null,
    })),
    question: {
      ...question,
      phase: "guessing",
      voidNote: null,
      answer: revealed ? question.answer : null,
      // 结果说得出谁第几次猜中，揭晓之前不能给。
      outcomes: [],
      guesses: question.guesses
        .slice(0, past.filter(({ type }) => type === "guess").length)
        .map((guess) =>
          sealed.has(guess.id)
            ? { ...guess, character: null, feedback: null, franchise: null, partial: false }
            : guess
        ),
    },
  };
}
