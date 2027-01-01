// ==================== 赛事：线索裁剪 ====================
import type { CEEFeedback } from "../../shared/CEE";
import type { CEETournamentClue } from "../../shared/CEETournament";
import { WITHHELD_FEEDBACK } from "../CEEPickRules";
import { mergeCEEFeedbackTags } from "../CEERules";

const TAG_CLUE = {
  subject: "subjectTags",
  character: "characterTags",
  voice: "voiceActors",
} as const satisfies Record<CEEFeedback["tags"][number]["kind"], CEETournamentClue>;

/** 只留主办方放行的项；没放行的写成「未知」，与查不到资料同一写法。计分与日志仍用完整反馈。 */
export function withholdCEETournamentClues(
  feedback: CEEFeedback,
  clues: readonly CEETournamentClue[]
): CEEFeedback {
  const allow = (clue: CEETournamentClue) => clues.includes(clue);
  const value = (clue: CEETournamentClue, field: Exclude<keyof CEEFeedback, ListField>) =>
    allow(clue) ? feedback[field] : WITHHELD_FEEDBACK;
  return {
    gender: value("gender", "gender"),
    popularity: value("popularity", "popularity"),
    appearancesCount: value("appearancesCount", "appearancesCount"),
    rating: value("rating", "rating"),
    earliestAppearance: value("year", "earliestAppearance"),
    latestAppearance: value("year", "latestAppearance"),
    sharedAppearances: allow("sharedAppearances") ? feedback.sharedAppearances : [],
    tags: mergeCEEFeedbackTags(feedback.tags.filter((tag) => allow(TAG_CLUE[tag.kind]))),
    extraTags: allow("extraTags") ? feedback.extraTags : [],
  };
}
type ListField = "sharedAppearances" | "tags" | "extraTags";
