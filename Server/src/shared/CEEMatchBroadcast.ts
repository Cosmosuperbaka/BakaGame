import type { CEEComparison } from "./CEE";

export interface CEEMatchBroadcastScore {
  readonly label: string;
  readonly score: number;
  readonly matchPoint: boolean;
}

export interface CEEMatchBroadcastReleasedQuestion {
  readonly number: number;
  readonly answerLabel: string;
}

export type CEEMatchBroadcastFeedbackKey = "gender" | "year" | "rating" | "popularity";
export type CEEMatchBroadcastFeedback = Readonly<
  Partial<Record<CEEMatchBroadcastFeedbackKey, CEEComparison>>
>;

export type CEEMatchBroadcastLiveGuess =
  | Readonly<{ entrantLabel: string; kind: "complete" }>
  | Readonly<{
      entrantLabel: string;
      kind: "wrong";
      characterLabel: string;
      feedback?: CEEMatchBroadcastFeedback;
    }>;

/** Frozen question clock and strictly approved display aliases, with no account or seat data. */
export interface CEEMatchBroadcastPause {
  readonly state: "paused" | "resuming";
  readonly missingCount: number;
  readonly remainingMs: number | null;
  readonly missingLabels?: readonly string[];
}

/** Allowlisted readout: no room/account IDs, live answer, or hidden comparisons. */
export interface CEEMatchBroadcastSnapshot {
  readonly matchId: string;
  readonly revision: number;
  readonly phase: "before" | "open" | "draining" | "archive";
  readonly scores: readonly CEEMatchBroadcastScore[];
  readonly pause?: CEEMatchBroadcastPause;
  readonly liveGuesses?: readonly CEEMatchBroadcastLiveGuess[];
  readonly revealableQuestionNumber?: number;
  readonly releasedQuestion?: CEEMatchBroadcastReleasedQuestion;
}
