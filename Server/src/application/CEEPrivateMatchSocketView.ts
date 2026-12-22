import { publicDuelSeries } from "../shared/CEEMatchBroadcast";
import { readCEETournamentTags, readCEETournamentGuessValues } from "../shared/CEETournamentClues";
import type { CEEPrivateMatchRuntimeView } from "./CEEPrivateMatchRuntime";

function participantClock(state: CEEPrivateMatchRuntimeView) {
  return state.phase === "guessing" &&
    state.roundId &&
    state.canGuess &&
    !state.pause &&
    typeof state.roundDeadlineAt === "number" &&
    Number.isSafeInteger(state.roundDeadlineAt) &&
    typeof state.serverNow === "number" &&
    Number.isSafeInteger(state.serverNow) &&
    state.roundDeadlineAt > state.serverNow
    ? { roundDeadlineAt: state.roundDeadlineAt, serverNow: state.serverNow }
    : {};
}
function projectPause(
  pause: CEEPrivateMatchRuntimeView["pause"],
  role: CEEPrivateMatchRuntimeView["role"]
) {
  return pause
    ? {
        pause: {
          state: pause.state,
          missingCount: pause.missingCount,
          serverNow: pause.serverNow,
          remainingMs: pause.remainingMs,
          ...(pause.missingLabels?.length ? { missingLabels: [...pause.missingLabels] } : {}),
          ...(pause.resumeAt === undefined ? {} : { resumeAt: pause.resumeAt }),
          ...(role === "owner" ? { canResume: pause.canResume } : {}),
        },
      }
    : {};
}

/** The transport never uses broadcastSource or raw match state to build a participant packet. */
export function projectCEEPrivateMatchSocketView(
  state: CEEPrivateMatchRuntimeView | null
): CEEPrivateMatchRuntimeView | null {
  if (!state) return null;
  const { matchId, roomId, role, phase, matchPhase, roundId, roundNumber, duel, qualifier, pause } =
    state;
  const view: CEEPrivateMatchRuntimeView = {
    matchId,
    ...publicDuelSeries(state.duelSeries),
    roomId,
    role,
    phase,
    matchPhase,
    roundId,
    roundNumber,
    ...(duel
      ? {
          duel: {
            phase: duel.phase,
            ...(duel.teamNames
              ? { teamNames: [duel.teamNames[0], duel.teamNames[1]] as const }
              : {}),
            scores: [duel.scores[0], duel.scores[1]],
            overtimeTotal: [duel.overtimeTotal[0], duel.overtimeTotal[1]],
            overtimeMode: duel.overtimeMode,
            overtimeBlock: duel.overtimeBlock,
            winner: duel.winner,
          },
        }
      : {}),
    ...(qualifier
      ? {
          qualifier: {
            phase: qualifier.phase,
            standings: qualifier.standings.map(({ label, score, eligible }) => ({
              label,
              score,
              eligible,
            })),
            ...(role === "player" && qualifier.ownStatus ? { ownStatus: qualifier.ownStatus } : {}),
            ...(qualifier.phase === "finished" && qualifier.winner
              ? { winner: qualifier.winner }
              : {}),
          },
        }
      : {}),
    ...projectPause(pause, role),
  };
  if (role !== "player") return view;
  const { seatId, teamId, attempts, canGuess, history } = state;
  if (qualifier && (qualifier.ownStatus !== "competing" || qualifier.phase === "finished")) {
    return { ...view, seatId, teamId, canGuess: false };
  }
  return {
    ...view,
    seatId,
    teamId,
    attempts,
    ...participantClock(state),
    canGuess: pause ? false : canGuess,
    history: history?.map(({ label, correct, feedback, values, tags, extraTags }) => ({
      ...(!correct ? readCEETournamentGuessValues(values, feedback) : {}),
      ...(!correct ? readCEETournamentTags({ tags, extraTags }) : {}),
      label,
      correct,
      feedback: {
        ...(feedback.gender === undefined ? {} : { gender: feedback.gender }),
        ...(feedback.year === undefined ? {} : { year: feedback.year }),
        ...(feedback.latestYear === undefined ? {} : { latestYear: feedback.latestYear }),
        ...(feedback.appearancesCount === undefined
          ? {}
          : { appearancesCount: feedback.appearancesCount }),
        ...(feedback.franchise === undefined ? {} : { franchise: feedback.franchise }),
        ...(feedback.rating === undefined ? {} : { rating: feedback.rating }),
        ...(feedback.popularity === undefined ? {} : { popularity: feedback.popularity }),
      },
    })),
  };
}
