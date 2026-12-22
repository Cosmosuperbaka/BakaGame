import type { CEERoom } from "../domain/CEEModel";
import type { CEEComparison } from "../shared/CEE";
import type { CEEMatchBroadcastLiveGuess } from "../shared/CEEMatchBroadcast";

export type CEEPrivateMatchComparison = "gender" | "year" | "rating" | "popularity";

const safeLabel = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 120 && value.trim() === value;
const comparison = (value: unknown): value is CEEComparison =>
  value === "=" ||
  value === "+" ||
  value === "++" ||
  value === "-" ||
  value === "--" ||
  value === "?" ||
  value === "yes" ||
  value === "no";

export function readCEEPrivateMatchNativeGuessRows(
  room: CEERoom,
  roomId: string,
  roundId: string,
  policy: {
    readonly publicLabelForSeat: (seatId: string) => string | undefined;
    /** Server-side contest visibility policy for accepted guesses; no manual per-row review required. */
    readonly isPublished: (guessId: string) => boolean;
    readonly enabledComparisons: ReadonlySet<CEEPrivateMatchComparison>;
  }
): readonly CEEMatchBroadcastLiveGuess[] {
  const round = room.round;
  if (
    room.id !== roomId ||
    round?.id !== roundId ||
    (room.phase !== "guessing" && room.phase !== "settled")
  )
    return Object.freeze([]);
  const rows: CEEMatchBroadcastLiveGuess[] = [];
  const answerLabel = round.answer.nameCn || round.answer.name;
  if (!Number.isSafeInteger(round.answer.id) || round.answer.id < 1 || !safeLabel(answerLabel))
    return Object.freeze([]);
  for (const guess of round.guesses) {
    if (!policy.isPublished(guess.id)) continue;
    const teamLabel = policy.publicLabelForSeat(guess.playerId);
    if (!safeLabel(teamLabel)) continue;
    const characterLabel = guess.character.nameCn || guess.character.name;
    if (
      guess.correct ||
      guess.character.id === round.answer.id ||
      characterLabel === answerLabel ||
      characterLabel === round.answer.name ||
      characterLabel === round.answer.nameCn
    ) {
      rows.push(Object.freeze({ entrantLabel: teamLabel, kind: "complete" }));
      continue;
    }
    if (!safeLabel(characterLabel)) continue;
    const comparisons: Partial<Record<CEEPrivateMatchComparison, CEEComparison>> = {};
    const candidates = {
      gender: guess.feedback.gender.comparison,
      year: guess.feedback.earliestAppearance.comparison,
      rating: guess.feedback.rating.comparison,
      popularity: guess.feedback.popularity.comparison,
    };
    for (const key of ["gender", "year", "rating", "popularity"] as const) {
      const value = candidates[key];
      if (policy.enabledComparisons.has(key) && comparison(value)) comparisons[key] = value;
    }
    rows.push(
      Object.freeze({
        entrantLabel: teamLabel,
        kind: "wrong",
        characterLabel,
        feedback: Object.freeze(comparisons),
      })
    );
  }
  return Object.freeze(rows);
}
