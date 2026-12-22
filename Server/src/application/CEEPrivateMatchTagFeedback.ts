import type { CEECharacterView, CEEFeedback } from "../shared/CEE";
import {
  readCEETournamentTags,
  type CEETournamentClueKey,
  type CEETournamentGuessTags,
} from "../shared/CEETournamentClues";

/** Only tags of the submitted character are eligible. Do not copy answer metadata, raw shared works or hidden tag text. */
export function projectCEEPrivateGuessTags(
  feedback: Pick<CEEFeedback, "tags" | "extraTags">,
  enabled: ReadonlySet<CEETournamentClueKey>,
  isHidden: (label: string) => boolean
): CEETournamentGuessTags {
  const key = { subject: "subjectTags", character: "characterTags", voice: "voiceActors" } as const;
  const tags = feedback.tags.filter(
    (tag) => enabled.has(key[tag.kind]) && !tag.hidden && !isHidden(tag.text)
  );
  const extraTags = enabled.has("extraTags")
    ? feedback.extraTags
        .filter((group) => !isHidden(group.section))
        .map((group) => ({
          section: group.section,
          tags: group.tags.filter((tag) => !isHidden(tag.text)),
        }))
    : [];
  return readCEETournamentTags({ tags, extraTags });
}

/** Offline catalogs may have no rating/heat sample; zero sentinels must never imply a match. */
export function isMeasuredTournamentClue(
  key: string,
  feedback: CEEFeedback,
  answer: CEECharacterView
) {
  if (key !== "rating" && key !== "popularity") return true;
  const guessValue = feedback[key].value;
  const answerValue = key === "rating" ? answer.highestRating : answer.popularity;
  return (
    typeof guessValue === "number" &&
    Number.isFinite(guessValue) &&
    guessValue > 0 &&
    Number.isFinite(answerValue) &&
    answerValue > 0
  );
}
