import type { CEEDuelSeriesView } from "../domain/CEEMatchDuel";
/** Copy count/phase fields only; never serialize runtime/durable records. */
export function publicDuelSeries(value: CEEDuelSeriesView | undefined): {
  duelSeries?: CEEDuelSeriesView;
} {
  if (!value || value.bestOf === 1) return {};
  const { bestOf, game, wins, phase, winner, revision } = value;
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (
    (bestOf !== 3 && bestOf !== 5) ||
    !count(game) ||
    game < 1 ||
    game > bestOf ||
    !Array.isArray(wins) ||
    wins.length !== 2 ||
    !wins.every(count) ||
    !count(revision) ||
    !["playing", "between-games", "finished"].includes(phase) ||
    (winner !== null && winner !== 0 && winner !== 1)
  )
    throw Error("Invalid duel series readout");
  return { duelSeries: { bestOf, game, wins: [wins[0], wins[1]], phase, winner, revision } };
}
import type { CEETournamentGuessValues, CEETournamentGuessTags } from "./CEETournamentClues";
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

export type CEEMatchBroadcastFeedbackKey =
  "gender" | "year" | "latestYear" | "appearancesCount" | "franchise" | "rating" | "popularity";
export type CEEMatchBroadcastFeedback = Readonly<
  Partial<Record<CEEMatchBroadcastFeedbackKey, CEEComparison>>
>;

export type CEEMatchBroadcastLiveGuess =
  | Readonly<{ entrantLabel: string; teamLabel?: string; side?: 0 | 1; kind: "complete" }>
  | Readonly<
      CEETournamentGuessTags & {
        entrantLabel: string;
        teamLabel?: string;
        side?: 0 | 1;
        values?: CEETournamentGuessValues;
        kind: "wrong";
        characterLabel: string;
        feedback?: CEEMatchBroadcastFeedback;
      }
    >;

/** Frozen question clock and strictly approved display aliases, with no account or seat data. */
export interface CEEMatchBroadcastPause {
  readonly state: "paused" | "resuming";
  readonly missingCount: number;
  readonly remainingMs: number | null;
  readonly missingLabels?: readonly string[];
}

/** Allowlisted readout: no room/account IDs, live answer, or hidden comparisons. */
export interface CEEDuelBroadcastClock {
  kind: "active" | "resuming";
  roundNumber: number;
  deadlineAt: number;
  serverNow: number;
}
export interface CEEDuelBroadcastBoard {
  readonly clock?: CEEDuelBroadcastClock;
  readonly sides: readonly {
    side: 0 | 1;
    label: string;
    bpCount: number;
    bpLabels: readonly string[];
    bpRecent?: readonly (string | null)[];
  }[];
}
export function copyPublicDuelBoard(board: CEEDuelBroadcastBoard | undefined) {
  if (!board) return {};
  const label = (s: unknown): s is string =>
    typeof s === "string" && s.trim() === s && s.length > 0 && s.length <= 120;
  if (!Array.isArray(board.sides) || board.sides.length !== 2)
    throw Error("Invalid duel scoreboard");
  const c = board.clock;
  if (
    c &&
    (!(c.kind === "active" || c.kind === "resuming") ||
      !Number.isSafeInteger(c.roundNumber) ||
      c.roundNumber < 1 ||
      !Number.isSafeInteger(c.deadlineAt) ||
      !Number.isSafeInteger(c.serverNow) ||
      c.deadlineAt <= c.serverNow)
  )
    throw Error("Invalid official duel clock");
  return {
    duelBoard: {
      ...(c
        ? {
            clock: {
              kind: c.kind,
              roundNumber: c.roundNumber,
              serverNow: c.serverNow,
              deadlineAt: c.deadlineAt,
            },
          }
        : {}),
      sides: board.sides.map(({ side, label: name, bpCount, bpLabels, bpRecent }, i) => {
        if (
          side !== i ||
          !label(name) ||
          !Number.isSafeInteger(bpCount) ||
          bpCount < 0 ||
          !Array.isArray(bpLabels) ||
          bpLabels.length > bpCount ||
          (bpRecent !== undefined &&
            (!Array.isArray(bpRecent) ||
              bpRecent.length > Math.min(3, bpCount) ||
              !bpRecent.every((n) => n === null || label(n)))) ||
          !bpLabels.every(label)
        )
          throw Error("Invalid duel side");
        return {
          side,
          label: name,
          bpCount,
          bpLabels: [...bpLabels],
          ...(bpRecent ? { bpRecent: [...bpRecent] } : {}),
        };
      }),
    },
  };
}
export interface CEEMatchBroadcastSnapshot {
  readonly duelBoard?: CEEDuelBroadcastBoard;
  readonly matchId: string;
  readonly revision: number;
  readonly phase: "before" | "open" | "draining" | "archive";
  readonly scores: readonly CEEMatchBroadcastScore[];
  readonly duelSeries?: CEEDuelSeriesView;
  readonly pause?: CEEMatchBroadcastPause;
  readonly liveGuesses?: readonly CEEMatchBroadcastLiveGuess[];
  readonly revealableQuestionNumber?: number;
  readonly releasedQuestion?: CEEMatchBroadcastReleasedQuestion;
}
