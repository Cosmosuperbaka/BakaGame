import type { CEEDataSource } from "@/components/cee/CEEDataSource";
import { api } from "@/lib/Api";

const nothing = async () => [];

/** 回放不在任何房间里，角色图走账号接口；回放里不搜索，那几项一律给空。 */
export const replayCEEDataSource: CEEDataSource = {
  searchCharacters: nothing,
  searchSubjects: nothing,
  lookupSubjects: nothing,
  loadSubjectCharacters: nothing,
  characterImage: async (characterId, size) =>
    (await api.replays.characterImage({ characterId, size })).imageUrl ?? undefined,
  subjectImage: async () => undefined,
  cacheKeyPrefix: "cee-replay",
};
