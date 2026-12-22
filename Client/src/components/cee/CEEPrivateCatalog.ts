import type { CEECharacterSummary, CEECharacterView, CEESubjectSummary } from "@bakagame/shared";
import type { CEEDataSource } from "./CEEDataSource";

type Entry = CEECharacterSummary & {
  appearances: Pick<CEECharacterView["appearances"][number], "id" | "name" | "nameCn">[];
};
export type TournamentPublicCharacter = CEECharacterSummary;
export type TournamentSearchSource = CEEDataSource & {
  findPublicGuess?: (label: string) => Promise<TournamentPublicCharacter | undefined>;
};
const normalize = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase();
const matches = (query: string, row: Pick<Entry, "id" | "name" | "nameCn">) =>
  [row.name, row.nameCn, String(row.id)].some((field) =>
    normalize(field).includes(normalize(query))
  );
const summary = ({ id, name, nameCn, imageUrl }: Entry): CEECharacterSummary => ({
  id,
  name,
  nameCn,
  ...(imageUrl?.startsWith("/__cee-preview/") && !imageUrl.includes("\\") ? { imageUrl } : {}),
});

/** Only preview sessions read this offline, public character directory. It never supplies results of guesses. */
export function createOfflineTournamentSource(
  prefix: string,
  load: () => Promise<readonly Entry[]> = async () => {
    const response = await fetch("/__cee-preview/catalog.json", { credentials: "same-origin" });
    if (!response.ok) throw new Error("试玩角色目录暂不可用，请稍后重试。");
    const data: unknown = await response.json();
    if (
      !Array.isArray(data) ||
      data.some(
        (row: Entry | null) =>
          !row ||
          !Number.isSafeInteger(row.id) ||
          typeof row.name !== "string" ||
          typeof row.nameCn !== "string" ||
          !Array.isArray(row.appearances)
      )
    ) {
      throw new Error("试玩角色目录格式无效。");
    }
    return data as Entry[];
  }
): TournamentSearchSource {
  let pending: Promise<readonly Entry[]> | undefined;
  const all = () =>
    (pending ??= load().catch((err: unknown) => {
      pending = undefined;
      throw err;
    }));
  return {
    cacheKeyPrefix: prefix,
    findPublicGuess: async (label) => {
      const exact = (await all()).filter((row) => row.name === label || row.nameCn === label);
      if (exact.length !== 1) return undefined;
      const row = exact[0]!;
      return summary(row);
    },
    searchCharacters: async (keyword) =>
      (await all()).filter((row) => matches(keyword, row)).map(summary),
    searchSubjects: async (keyword) => {
      const found = new Map<number, CEESubjectSummary>();
      for (const row of await all()) {
        for (const work of row.appearances) {
          if (matches(keyword, work))
            found.set(work.id, {
              id: work.id,
              name: work.name,
              nameCn: work.nameCn,
              type: 2,
              year: null,
              rating: -1,
              heat: 0,
            });
        }
      }
      return Array.from(found.values());
    },
    loadSubjectCharacters: async (id) =>
      (await all()).filter((row) => row.appearances.some((work) => work.id === id)).map(summary),
    characterImage: async (id) => {
      const row = (await all()).find((entry) => entry.id === id);
      return row && summary(row).imageUrl;
    },
    subjectImage: async () => undefined,
  };
}
