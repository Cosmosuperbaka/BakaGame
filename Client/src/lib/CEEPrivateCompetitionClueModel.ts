import type { CEETournamentClueKey } from "@bakagame/shared";

export const competitionClueLabels = {
  gender: "性别",
  year: "年份",
  appearancesCount: "出场作品数",
  franchise: "同系列",
  rating: "评分",
  popularity: "热度",
  subjectTags: "作品标签",
  characterTags: "角色标签",
  voiceActors: "声优",
  extraTags: "额外标签",
} as const satisfies Record<CEETournamentClueKey, string>;
export type CompetitionClueKey = CEETournamentClueKey;
export const allCompetitionClues = Object.keys(competitionClueLabels) as CompetitionClueKey[];

export const newCompetitionClues: CompetitionClueKey[] =
  import.meta.env.VITE_CEE_TOURNAMENT_OFFLINE_CATALOG === "true"
    ? allCompetitionClues.filter((key) => key !== "rating" && key !== "popularity")
    : [...allCompetitionClues];

export function readCompetitionClues(raw: unknown): CompetitionClueKey[] | null {
  if (
    !Array.isArray(raw) ||
    raw.some((k) => typeof k !== "string" || !Object.hasOwn(competitionClueLabels, k)) ||
    new Set(raw).size !== raw.length
  )
    return null;
  return allCompetitionClues.filter((k) => raw.includes(k));
}
