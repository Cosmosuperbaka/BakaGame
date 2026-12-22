import type { CEEPublicGuessNameIndex } from "./CEEPrivateMatchBroadcastNames";
import { copyPublicDuelBoard, publicDuelSeries } from "../shared/CEEMatchBroadcast";
import type { CEETournamentClueKey } from "../shared/CEETournamentClues";
import type { CEERoom } from "../domain/CEEModel";
import { getCEEMatchLifecycleView, type CEEMatchLifecycle } from "../domain/CEEMatchLifecycle";
import type {
  CEEMatchBroadcastLiveGuess,
  CEEMatchBroadcastPause,
  CEEMatchBroadcastSnapshot,
  CEEMatchBroadcastScore,
} from "../shared/CEEMatchBroadcast";
import { readCEEPrivateMatchNativeClosure } from "./CEEPrivateMatchNativeClosure";
import { readCEEPrivateMatchNativeGuessRows } from "./CEEPrivateMatchNativeGuessRows";

export type { CEEMatchBroadcastSnapshot } from "../shared/CEEMatchBroadcast";

const nativeSeal = Symbol("native CEE broadcast settlement");

interface BroadcastSettlement {
  readonly [nativeSeal]: true;
  readonly matchId: string;
  readonly questionId: string;
  readonly number: number;
  readonly nativeRoundNumber: number;
  readonly answerLabel: string;
  readonly scores: readonly CEEMatchBroadcastScore[];
}

interface BroadcastAdvance {
  readonly lifecycle: CEEMatchLifecycle;
  readonly now: number;
  /** Increasing sequence per match, persisted by the authoritative writer before serving. */
  readonly revision: number;
  readonly settlement?: BroadcastSettlement;
  readonly duelBoard?: CEEMatchBroadcastSnapshot["duelBoard"];
  readonly duelSeries?: CEEMatchBroadcastSnapshot["duelSeries"];
  /** Scoreboard from the committed tournament aggregate, never native in-round points. */
  readonly committedScores?: readonly CEEMatchBroadcastScore[];
  readonly live?: BroadcastLiveSource;
  readonly pause?: CEEMatchBroadcastPause;
  /** Explicit organizer publication; distinct from settling the question or reading the view. */
  readonly release?: true;
}

interface BroadcastLiveSource {
  readonly room: CEERoom;
  /** Server-provisioned display aliases only, never a live profile/nickname lookup. */
  readonly franchiseComparison?: (guessId: number, answerId: number) => "yes" | "no" | "?";
  readonly publicGuessNames?: CEEPublicGuessNameIndex;
  readonly publicSideForSeat?: (seatId: string) => 0 | 1 | undefined;
  readonly approvedTeamBySeat?: ReadonlyMap<string, string>;
  readonly approvedLabelsByPlayerId: ReadonlyMap<string, string>;
  readonly measuredCluesOnly?: boolean;
  readonly publicFeedback?: readonly CEETournamentClueKey[];
  readonly isPublished: (guessId: string) => boolean;
}

function publicGuesses(
  source: BroadcastLiveSource | undefined,
  lifecycle: CEEMatchLifecycle,
  phase: CEEMatchBroadcastSnapshot["phase"]
): readonly CEEMatchBroadcastLiveGuess[] | undefined {
  if (!source || !lifecycle.active || (phase !== "open" && phase !== "draining")) return undefined;
  const { room, publicFeedback, approvedLabelsByPlayerId, isPublished } = source;
  if (room.phase !== "guessing" || !room.round?.settings.nonstopMode) return undefined;
  const rows = readCEEPrivateMatchNativeGuessRows(room, lifecycle.roomId, lifecycle.active.id, {
    publicSideForSeat: source.publicSideForSeat,
    publicTeamForSeat: (seatId) => source.approvedTeamBySeat?.get(seatId),
    publicLabelForSeat: (seatId) => approvedLabelsByPlayerId.get(seatId),
    franchiseComparison: source.franchiseComparison,
    isPublished,
    publicGuessNames: source.publicGuessNames,
    enabledComparisons: new Set(publicFeedback),
    measuredCluesOnly: source.measuredCluesOnly,
  });
  return rows.length > 0 ? rows : undefined;
}

const phaseOrder: Record<CEEMatchBroadcastSnapshot["phase"], number> = {
  before: 0,
  open: 1,
  draining: 2,
  archive: 3,
};

function displayLabel(label: string): string {
  if (
    typeof label !== "string" ||
    label.length === 0 ||
    label.length > 120 ||
    label !== label.trim()
  ) {
    throw new Error("Invalid broadcast label");
  }
  return label;
}

/** Both sidecar and REST use the same defensive value/field allowlist. */
export function projectCEEMatchBroadcastPause(value: unknown): CEEMatchBroadcastPause | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Partial<CEEMatchBroadcastPause>;
  const { state, missingCount, remainingMs, missingLabels } = raw;
  const isCount = (n: unknown): n is number =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  if (
    (state !== "paused" && state !== "resuming") ||
    !isCount(missingCount) ||
    (remainingMs !== null && !isCount(remainingMs))
  )
    return undefined;
  const labels =
    Array.isArray(missingLabels) && missingLabels.length <= missingCount
      ? missingLabels.filter(
          (label) =>
            typeof label === "string" &&
            label.length > 0 &&
            label.length <= 120 &&
            label.trim() === label
        )
      : [];
  return Object.freeze({
    state,
    missingCount,
    remainingMs,
    ...(labels.length ? { missingLabels: Object.freeze(labels) } : {}),
  });
}

function safeScore({ label, score, matchPoint }: CEEMatchBroadcastScore): CEEMatchBroadcastScore {
  if (!Number.isSafeInteger(score) || score < 0 || typeof matchPoint !== "boolean") {
    throw new Error("Invalid broadcast score");
  }
  return Object.freeze({ label: displayLabel(label), score, matchPoint });
}

function latestSettledQuestion(lifecycle: CEEMatchLifecycle): string | undefined {
  if (lifecycle.active) return undefined;
  let latestAt = -1;
  let latest: string | undefined;
  for (const [questionId, record] of Object.entries(lifecycle.retired)) {
    if (record.closedAt > latestAt) {
      latestAt = record.closedAt;
      latest = record.outcome === "settled" ? questionId : undefined;
    } else if (record.closedAt === latestAt) {
      latest = undefined; // Ambiguous order: do not reveal either result.
    }
  }
  return latest;
}

/** Capture only committed competition totals in the native global closure callback. */
export function captureCEEMatchBroadcastSettlement(
  room: CEERoom,
  lifecycle: CEEMatchLifecycle,
  committedTotals: readonly CEEMatchBroadcastScore[]
): BroadcastSettlement {
  const questionId = room.round?.id;
  if (
    !questionId ||
    latestSettledQuestion(lifecycle) !== questionId ||
    !readCEEPrivateMatchNativeClosure(room, lifecycle.roomId, questionId) ||
    !room.summary ||
    room.summary.answer.id !== room.round?.answer.id
  ) {
    throw new Error("Native question not sealed for broadcast");
  }
  const answer = room.summary.answer;
  return Object.freeze({
    [nativeSeal]: true as const,
    matchId: lifecycle.matchId,
    questionId,
    number: lifecycle.settledQuestions,
    nativeRoundNumber: room.roundNumber,
    answerLabel: displayLabel(answer.nameCn || answer.name),
    scores: Object.freeze(committedTotals.map(safeScore)),
  });
}

function projectReleasedQuestion(
  previous: CEEMatchBroadcastSnapshot | undefined,
  lifecycle: CEEMatchLifecycle,
  release: true | undefined,
  settlement: BroadcastSettlement | undefined
): CEEMatchBroadcastSnapshot["releasedQuestion"] {
  if (release && settlement) {
    return Object.freeze({ number: settlement.number, answerLabel: settlement.answerLabel });
  }
  if (
    previous?.releasedQuestion?.number === lifecycle.settledQuestions &&
    latestSettledQuestion(lifecycle) !== undefined
  ) {
    return previous.releasedQuestion;
  }
  return undefined;
}

function projectQuestionReadout(
  previous: CEEMatchBroadcastSnapshot | undefined,
  lifecycle: CEEMatchLifecycle,
  phase: CEEMatchBroadcastSnapshot["phase"],
  settlement: BroadcastSettlement | undefined,
  release: true | undefined,
  pause: CEEMatchBroadcastPause | undefined
) {
  const visiblePause =
    lifecycle.active && (phase === "open" || phase === "draining")
      ? projectCEEMatchBroadcastPause(pause)
      : undefined;
  if (visiblePause) return { pause: visiblePause };
  const releasedQuestion = projectReleasedQuestion(previous, lifecycle, release, settlement);
  if (releasedQuestion) return { releasedQuestion };
  return phase === "open" && settlement
    ? { revealableQuestionNumber: settlement.nativeRoundNumber }
    : {};
}
/** Pure allowlisted projection. On opening any question, advance before publishing new views. */
export function advanceCEEMatchBroadcast(
  previous: CEEMatchBroadcastSnapshot | undefined,
  {
    lifecycle,
    now,
    revision,
    settlement,
    committedScores,
    release,
    live,
    pause,
    duelBoard,
    duelSeries,
  }: BroadcastAdvance
): CEEMatchBroadcastSnapshot {
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw new Error("Invalid broadcast revision");
  if (previous && previous.matchId !== lifecycle.matchId) throw new Error("Wrong broadcast match");
  if (previous && revision <= previous.revision) return previous;

  const { phase } = getCEEMatchLifecycleView(lifecycle, now);
  if (previous && phaseOrder[phase] < phaseOrder[previous.phase]) {
    throw new Error("Stale broadcast phase");
  }
  if (
    settlement &&
    (settlement[nativeSeal] !== true ||
      settlement.matchId !== lifecycle.matchId ||
      settlement.number !== lifecycle.settledQuestions ||
      latestSettledQuestion(lifecycle) !== settlement.questionId)
  ) {
    throw new Error("Stale broadcast settlement");
  }
  if (release && (!settlement || phase === "before" || phase === "archive")) {
    throw new Error("Cannot release an unsealed or unavailable question");
  }
  if (previous?.phase === "archive") return previous;

  const liveGuesses = publicGuesses(live, lifecycle, phase);
  return Object.freeze({
    matchId: lifecycle.matchId,
    revision,
    phase,
    ...publicDuelSeries(duelSeries),
    ...copyPublicDuelBoard(phase === "before" ? undefined : duelBoard),
    scores:
      phase === "before"
        ? Object.freeze([])
        : (settlement?.scores ??
          (committedScores && Object.freeze(committedScores.map(safeScore))) ??
          previous?.scores ??
          Object.freeze([])),
    ...(liveGuesses === undefined ? {} : { liveGuesses }),
    ...projectQuestionReadout(previous, lifecycle, phase, settlement, release, pause),
  });
}
