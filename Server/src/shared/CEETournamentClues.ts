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

export interface CEETournamentGuessTags {
  tags?: { kind: "subject" | "character" | "voice"; text: string; matched: boolean }[];
  extraTags?: { section: string; tags: { text: string; matched: boolean }[] }[];
}

/** Decode a public projection; never spread untrusted/raw tag records. */
export function readCEETournamentTags(value: unknown): CEETournamentGuessTags {
  if (!value || typeof value !== "object") return {};
  const row = value as Record<string, unknown>;
  const text = (v: unknown): v is string =>
    typeof v === "string" && v.length > 0 && v.length <= 120 && v.trim() === v;
  const tags = Array.isArray(row.tags)
    ? row.tags.flatMap((item: Record<string, unknown> | null) => {
        if (
          !item ||
          !text(item.text) ||
          typeof item.matched !== "boolean" ||
          item.hidden ||
          (item.kind !== "subject" && item.kind !== "character" && item.kind !== "voice")
        )
          return [];
        return [
          {
            kind: item.kind as "subject" | "character" | "voice",
            text: item.text,
            matched: item.matched,
          },
        ];
      })
    : [];
  const extraTags = Array.isArray(row.extraTags)
    ? row.extraTags.flatMap((group: Record<string, unknown> | null) => {
        if (!group || !text(group.section) || !Array.isArray(group.tags)) return [];
        const values = group.tags.flatMap((item: Record<string, unknown> | null) =>
          item && text(item.text) && typeof item.matched === "boolean" && !item.hidden
            ? [{ text: item.text, matched: item.matched }]
            : []
        );
        return values.length ? [{ section: group.section, tags: values }] : [];
      })
    : [];
  return { ...(tags.length ? { tags } : {}), ...(extraTags.length ? { extraTags } : {}) };
}

/** Clients receive only the submitted character's four allowlisted, measured primitive values. */
export type CEETournamentGuessValues = Partial<
  Record<
    "gender" | "year" | "latestYear" | "appearancesCount" | "rating" | "popularity",
    string | number
  >
>;
export function readCEETournamentGuessValues(
  raw: unknown,
  comparisons: Partial<Record<keyof CEETournamentGuessValues, unknown>>
): { values?: CEETournamentGuessValues } {
  if (!raw || typeof raw !== "object") return {};
  const row = raw as Record<string, unknown>;
  const values: CEETournamentGuessValues = {};
  for (const key of [
    "gender",
    "year",
    "latestYear",
    "appearancesCount",
    "rating",
    "popularity",
  ] as const) {
    if (comparisons[key] === undefined) continue;
    const v = row[key];
    if (
      key === "gender"
        ? v === "female" || v === "male"
        : typeof v === "number" && Number.isFinite(v) && v > 0
    )
      values[key] = v as string | number;
  }
  return Object.keys(values).length ? { values } : {};
}
