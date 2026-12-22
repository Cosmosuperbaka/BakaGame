export type CEEMatchPhase = "before" | "open" | "draining" | "archive";
interface ActiveQuestion {
  readonly id: string;
  readonly startedAt: number;
}
interface RetiredQuestion {
  readonly outcome: "settled" | "canceled";
  readonly closedAt: number;
}
export interface CEEMatchLifecycle {
  readonly matchId: string;
  readonly roomId: string;
  readonly startAt: number;
  readonly endAt: number;
  readonly drainUntil: number;
  readonly bpResetEvery: number | null;
  readonly active: ActiveQuestion | null;
  readonly retired: Readonly<Record<string, RetiredQuestion>>;
  readonly settledQuestions: number;
  readonly settledSinceBPReset: number;
  readonly bpResetEpoch: number;
  readonly lastTransitionAt: number | null;
}

const id = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128 && value === value.trim();
function timestamp(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid UTC timestamp");
}

export function createCEEMatchLifecycle({
  matchId,
  roomId,
  startAt,
  endAt,
  bpResetEvery = null,
  drainGraceMs = 300_000,
}: {
  matchId: string;
  roomId: string;
  startAt: number;
  endAt: number;
  drainGraceMs?: number;
  bpResetEvery?: number | null;
}): CEEMatchLifecycle {
  if (!id(matchId) || !id(roomId) || matchId === roomId)
    throw new TypeError("Invalid match identity");
  timestamp(startAt);
  timestamp(endAt);
  if (endAt <= startAt) throw new RangeError("Invalid match window");
  if (
    !Number.isSafeInteger(drainGraceMs) ||
    drainGraceMs < 1 ||
    drainGraceMs > 3_600_000 ||
    !Number.isSafeInteger(endAt + drainGraceMs)
  )
    throw new RangeError("Invalid drain grace");
  if (bpResetEvery !== null && (!Number.isSafeInteger(bpResetEvery) || bpResetEvery < 1))
    throw new RangeError("Invalid BP reset interval");
  return Object.freeze({
    matchId,
    roomId,
    startAt,
    endAt,
    drainUntil: endAt + drainGraceMs,
    bpResetEvery,
    active: null,
    retired: Object.freeze({}),
    settledQuestions: 0,
    settledSinceBPReset: 0,
    bpResetEpoch: 0,
    lastTransitionAt: null,
  });
}

function phaseAt(state: CEEMatchLifecycle, now: number): CEEMatchPhase {
  if (now < state.startAt) return "before";
  if (now < state.endAt) return "open";
  return state.active && now < state.drainUntil ? "draining" : "archive";
}

export function getCEEMatchLifecycleView(state: CEEMatchLifecycle, now: number) {
  timestamp(now);
  const phase = phaseAt(state, Math.max(now, state.lastTransitionAt ?? now));
  return Object.freeze({
    matchId: state.matchId,
    roomId: state.roomId,
    startAt: state.startAt,
    endAt: state.endAt,
    phase,
    drainUntil: state.drainUntil,
    activeQuestionId: phase === "archive" ? null : (state.active?.id ?? null),
    bpResetEvery: state.bpResetEvery,
    settledQuestions: state.settledQuestions,
    settledSinceBPReset: state.settledSinceBPReset,
    bpResetEpoch: state.bpResetEpoch,
    canOpenQuestion: phase === "open" && !state.active,
    canResetBP: phase === "open" && !state.active,
  });
}

function transitionTime(state: CEEMatchLifecycle, now: number): void {
  timestamp(now);
  if (state.lastTransitionAt !== null && now < state.lastTransitionAt)
    throw new RangeError("Stale match time");
}

export function openCEEMatchQuestion(
  state: CEEMatchLifecycle,
  { questionId, now }: { questionId: string; now: number }
): CEEMatchLifecycle {
  transitionTime(state, now);
  if (!id(questionId)) throw new TypeError("Invalid question ID");
  if (state.active?.id === questionId) return state;
  if (phaseAt(state, now) !== "open" || state.active || Object.hasOwn(state.retired, questionId))
    throw new Error("Cannot start a new question");
  return Object.freeze({
    ...state,
    active: Object.freeze({ id: questionId, startedAt: now }),
    lastTransitionAt: now,
  });
}

function closeQuestion(
  state: CEEMatchLifecycle,
  questionId: string,
  now: number,
  outcome: RetiredQuestion["outcome"],
  resetBPOnSettlement = false
): CEEMatchLifecycle {
  timestamp(now);
  if (!id(questionId)) throw new TypeError("Invalid question ID");
  if (Object.hasOwn(state.retired, questionId)) {
    if (state.retired[questionId]!.outcome === outcome) return state;
    throw new Error("Question closed with a different outcome");
  }
  transitionTime(state, now);
  if (state.active?.id !== questionId) throw new Error("Question is not active");
  if (outcome === "settled" && now >= state.drainUntil)
    throw new Error("Question drain grace expired");
  const settled = Number(outcome === "settled");
  const count = state.settledSinceBPReset + settled;
  const reset =
    settled === 1 &&
    (resetBPOnSettlement || (state.bpResetEvery !== null && count === state.bpResetEvery));
  return Object.freeze({
    ...state,
    active: null,
    lastTransitionAt: now,
    retired: Object.freeze({
      ...state.retired,
      [questionId]: Object.freeze({ outcome, closedAt: now }),
    }),
    settledQuestions: state.settledQuestions + settled,
    settledSinceBPReset: reset ? 0 : count,
    bpResetEpoch: state.bpResetEpoch + Number(reset),
  });
}

export function settleCEEMatchQuestion(
  state: CEEMatchLifecycle,
  { questionId, now, resetBP = false }: { questionId: string; now: number; resetBP?: boolean }
) {
  return closeQuestion(state, questionId, now, "settled", resetBP);
}

export function cancelCEEMatchQuestion(
  state: CEEMatchLifecycle,
  { questionId, now }: { questionId: string; now: number }
) {
  return closeQuestion(state, questionId, now, "canceled");
}

export function resetCEEMatchBP(
  state: CEEMatchLifecycle,
  { now }: { now: number }
): CEEMatchLifecycle {
  transitionTime(state, now);
  if (phaseAt(state, now) !== "open" || state.active)
    throw new Error("BP can reset only between open questions");
  return Object.freeze({
    ...state,
    settledSinceBPReset: 0,
    bpResetEpoch: state.bpResetEpoch + 1,
    lastTransitionAt: now,
  });
}
