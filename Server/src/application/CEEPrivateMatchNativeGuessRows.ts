import type { CEEPublicGuessNameIndex } from "./CEEPrivateMatchBroadcastNames";
import { projectCEEPrivateGuessTags, isMeasuredTournamentClue } from "./CEEPrivateMatchTagFeedback";
import {
  readCEETournamentGuessValues,
  type CEETournamentClueKey,
} from "../shared/CEETournamentClues";
import type { CEERoom, CEERound } from "../domain/CEEModel";
import type { CEEComparison } from "../shared/CEE";
import type { CEEMatchBroadcastLiveGuess } from "../shared/CEEMatchBroadcast";

export type CEEPrivateMatchComparison =
  "gender" | "year" | "latestYear" | "appearancesCount" | "franchise" | "rating" | "popularity";

interface NativeGuessPolicy {
  readonly franchiseComparison?: (guessId: number, answerId: number) => "yes" | "no" | "?";
  readonly publicGuessNames?: CEEPublicGuessNameIndex;
  readonly publicSideForSeat?: (seatId: string) => 0 | 1 | undefined;
  readonly publicTeamForSeat?: (seatId: string) => string | undefined;
  readonly publicLabelForSeat: (seatId: string) => string | undefined;
  /** Server-side contest visibility policy for accepted guesses; no manual per-row review required. */
  readonly isPublished: (guessId: string) => boolean;
  readonly measuredCluesOnly?: boolean;
  readonly enabledComparisons: ReadonlySet<CEETournamentClueKey>;
}

type NativeGuess = CEERound["guesses"][number];
type Comparisons = Partial<Record<CEEPrivateMatchComparison, CEEComparison>>;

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
const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

function labelsForGuess(guess: NativeGuess, policy: NativeGuessPolicy) {
  if (!policy.isPublished(guess.id)) return undefined;
  const entrantLabel = policy.publicLabelForSeat(guess.playerId);
  if (!safeLabel(entrantLabel)) return undefined;
  const teamLabel = policy.publicTeamForSeat?.(guess.playerId);
  const side = policy.publicSideForSeat?.(guess.playerId);
  return {
    ...(side === 0 || side === 1 ? { side } : {}),
    entrantLabel,
    ...(safeLabel(teamLabel) ? { teamLabel } : {}),
  };
}

function readStandardComparisons(
  guess: NativeGuess,
  round: CEERound,
  policy: NativeGuessPolicy
): Comparisons {
  const result: Comparisons = {};
  const candidates = {
    gender: guess.feedback.gender.comparison,
    year: guess.feedback.earliestAppearance.comparison,
    rating: guess.feedback.rating.comparison,
    popularity: guess.feedback.popularity.comparison,
  };
  for (const key of ["gender", "year", "rating", "popularity"] as const) {
    if (policy.measuredCluesOnly && !isMeasuredTournamentClue(key, guess.feedback, round.answer))
      continue;
    const value = candidates[key];
    if (policy.enabledComparisons.has(key) && comparison(value)) result[key] = value;
  }
  return result;
}

function readLatestYear(guess: NativeGuess, round: CEERound): CEEComparison {
  const value = guess.feedback.latestAppearance;
  return Number(value.value) > 0 &&
    round.answer.latestAppearance > 0 &&
    comparison(value.comparison)
    ? value.comparison
    : "?";
}

function readAppearancesCount(guess: NativeGuess, round: CEERound): CEEComparison {
  const value = guess.feedback.appearancesCount;
  return Number(value.value) > 0 && round.answer.appearances.length && comparison(value.comparison)
    ? value.comparison
    : "?";
}

function readComparisons(
  guess: NativeGuess,
  round: CEERound,
  policy: NativeGuessPolicy
): Comparisons {
  const result = readStandardComparisons(guess, round, policy);
  if (policy.enabledComparisons.has("year") && policy.measuredCluesOnly) {
    if (
      Number(guess.feedback.earliestAppearance.value) <= 0 ||
      round.answer.earliestAppearance <= 0
    )
      result.year = "?";
    result.latestYear = readLatestYear(guess, round);
  }
  if (policy.enabledComparisons.has("appearancesCount"))
    result.appearancesCount = readAppearancesCount(guess, round);
  if (policy.enabledComparisons.has("franchise"))
    result.franchise = policy.franchiseComparison?.(guess.character.id, round.answer.id) ?? "?";
  return result;
}

function wrongGuessReadout(
  guess: NativeGuess,
  round: CEERound,
  policy: NativeGuessPolicy,
  labels: NonNullable<ReturnType<typeof labelsForGuess>>
): CEEMatchBroadcastLiveGuess {
  const characterLabel = guess.character.nameCn || guess.character.name;
  const named =
    safeLabel(characterLabel) &&
    policy.publicGuessNames?.permits(guess.character.id, characterLabel);
  const hiddenAliases = [
    round.answer.name,
    round.answer.nameCn,
    ...(named ? [] : [guess.character.name, guess.character.nameCn]),
  ]
    .filter((name): name is string => !!name?.trim())
    .map(fold);
  const comparisons = readComparisons(guess, round, policy);
  return Object.freeze({
    ...labels,
    ...(named && policy.measuredCluesOnly
      ? readCEETournamentGuessValues(
          {
            gender: guess.feedback.gender.value,
            year: guess.feedback.earliestAppearance.value,
            latestYear: guess.feedback.latestAppearance.value,
            appearancesCount: guess.feedback.appearancesCount.value,
            rating: guess.feedback.rating.value,
            popularity: guess.feedback.popularity.value,
          },
          comparisons
        )
      : {}),
    kind: "wrong",
    characterLabel: named ? characterLabel : "未猜中",
    feedback: Object.freeze(comparisons),
    ...projectCEEPrivateGuessTags(
      guess.feedback,
      policy.enabledComparisons,
      (text) => round.tagOwners.has(text) || hiddenAliases.some((name) => fold(text).includes(name))
    ),
  });
}

export function readCEEPrivateMatchNativeGuessRows(
  room: CEERoom,
  roomId: string,
  roundId: string,
  policy: NativeGuessPolicy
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
    const labels = labelsForGuess(guess, policy);
    if (!labels) continue;
    // Only the native outcome marks completion. The guessed display name is public
    // input, not an answer identifier; homonyms must look like other wrong guesses.
    if (guess.correct || guess.character.id === round.answer.id) {
      rows.push(Object.freeze({ ...labels, kind: "complete" }));
      continue;
    }
    rows.push(wrongGuessReadout(guess, round, policy, labels));
  }
  return Object.freeze(rows);
}
