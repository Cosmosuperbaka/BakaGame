import { CEE_TOURNAMENT_CLUE_KEYS, type CEETournamentClueKey } from "../shared/CEETournamentClues";

export function validCEEPrivateClueKeys(value: unknown): value is CEETournamentClueKey[] {
  return (
    Array.isArray(value) &&
    value.length <= CEE_TOURNAMENT_CLUE_KEYS.length &&
    value.every((key) => CEE_TOURNAMENT_CLUE_KEYS.some((allowed) => allowed === key)) &&
    new Set(value).size === value.length
  );
}
