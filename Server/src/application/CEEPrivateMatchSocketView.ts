import type { CEEPrivateMatchRuntimeView } from "./CEEPrivateMatchRuntime";

/** The transport never uses broadcastSource or raw match state to build a participant packet. */
export function projectCEEPrivateMatchSocketView(
  state: CEEPrivateMatchRuntimeView | null
): CEEPrivateMatchRuntimeView | null {
  if (!state) return null;
  const { matchId, roomId, role, phase, matchPhase, roundId, roundNumber, duel, qualifier, pause } =
    state;
  const view: CEEPrivateMatchRuntimeView = {
    matchId,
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
    ...(pause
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
      : {}),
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
    canGuess: pause ? false : canGuess,
    history: history?.map(({ label, correct, feedback }) => ({
      label,
      correct,
      feedback: {
        gender: feedback.gender,
        year: feedback.year,
        rating: feedback.rating,
        popularity: feedback.popularity,
      },
    })),
  };
}
