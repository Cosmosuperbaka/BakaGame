export const CEE_TOURNAMENT_CLUE_KEYS = [
  "gender",
  "year",
  "rating",
  "popularity",
  "subjectTags",
  "characterTags",
  "voiceActors",
  "extraTags",
  "appearancesCount",
  "franchise",
] as const;
export type CEETournamentClueKey = (typeof CEE_TOURNAMENT_CLUE_KEYS)[number];
