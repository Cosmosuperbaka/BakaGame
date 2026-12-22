import { expect, test } from "bun:test";
import type { CEEPrivateMatchRuntimeView } from "../src/application/CEEPrivateMatchRuntime";
import { projectCEEPrivateMatchSocketView } from "../src/application/CEEPrivateMatchSocketView";

test("participant socket projects official cumulative score and winner without hidden scoring inputs", () => {
  const view: CEEPrivateMatchRuntimeView & { duel: { secret: string }; answer: string } = {
    role: "owner",
    matchId: "fixture",
    roomId: "private",
    phase: "settled",
    matchPhase: "open",
    roundId: "round",
    roundNumber: 8,
    history: [{ label: "not for owner", correct: true, feedback: {} }],
    duel: {
      phase: "finished",
      scores: [12, 10],
      overtimeTotal: [4, 2],
      overtimeMode: "cs",
      overtimeBlock: 2,
      winner: 0,
      secret: "pending underlying classifications",
    },
    answer: "never on socket",
  };
  const projected = projectCEEPrivateMatchSocketView(view);
  expect(projected?.duel).toEqual({
    phase: "finished",
    scores: [12, 10],
    overtimeTotal: [4, 2],
    overtimeMode: "cs",
    overtimeBlock: 2,
    winner: 0,
  });
  expect(projected).not.toHaveProperty("answer");
  expect(projected).not.toHaveProperty("history");
  expect(projectCEEPrivateMatchSocketView({ ...view, duel: undefined })?.duel).toBeUndefined();
});

test("qualifier player is read-only when eliminated and cannot receive any live guess details", () => {
  const state = {
    role: "player" as const,
    matchId: "fixture",
    roomId: "private",
    phase: "guessing" as const,
    matchPhase: "open" as const,
    roundId: "round",
    roundNumber: 4,
    seatId: "own",
    canGuess: true,
    history: [{ label: "never when eliminated", correct: true, feedback: {} }],
    qualifier: {
      phase: "finals" as const,
      ownStatus: "eliminated" as const,
      winner: "premature",
      standings: [{ label: "A", score: 9, eligible: true, entrantId: "private" }],
    },
  };
  const view = projectCEEPrivateMatchSocketView(state);
  expect(view?.qualifier).toEqual({
    phase: "finals",
    ownStatus: "eliminated",
    standings: [{ label: "A", score: 9, eligible: true }],
  });
  expect(view?.canGuess).toBe(false);
  expect(view).not.toHaveProperty("history");
  expect(
    projectCEEPrivateMatchSocketView({ ...state, role: "owner" })?.qualifier
  ).not.toHaveProperty("ownStatus");
});
