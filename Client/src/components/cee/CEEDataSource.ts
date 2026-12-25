import { createContext, useContext } from "react";
import type {
  CEECharacterMatch,
  CEECharacterSummary,
  CEEImageSize,
  CEESubjectSummary,
} from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEERankedStore } from "@/stores/UseCEERankedStore";
import { createCEEQueries } from "@/lib/CEEQueries";
import { send } from "@/lib/CEEWs";

/**
 * 搜索与取图在多人房、排位与赛事下各有来源。组件只认这个接口：
 * 命令发到哪、要不要房间凭据，都由外层挂的 Provider 决定。
 *
 * 成员写成函数属性而不是方法：调用点会把它们从对象上摘下来当回调传，
 * 方法签名带的隐式 `this` 会让 `unbound-method` 判成丢上下文的用法。
 */
export interface CEEDataSource {
  searchCharacters: (keyword: string) => Promise<CEECharacterMatch[]>;
  searchSubjects: (keyword: string) => Promise<CEESubjectSummary[]>;
  loadSubjectCharacters: (subjectId: number) => Promise<CEECharacterSummary[]>;
  /** 按编号查作品名；排位没有可编辑的题目范围，用不到，返回空。 */
  lookupSubjects: (subjectIds: number[]) => Promise<CEESubjectSummary[]>;
  characterImage: (characterId: number, size: CEEImageSize) => Promise<string | undefined>;
  /** 排位与赛事没有作品封面命令，返回 undefined，组件显示类型图标。 */
  subjectImage: (subjectId: number) => Promise<string | undefined>;
  /**
   * `LazyImage` 缓存键的前缀：解析结果与失败都按 `cacheKey` 全局记账，
   * 同一角色在两种来源下不能互相污染。多人房沿用既有键名，页面行为零变化。
   */
  cacheKeyPrefix: string;
}

const roomSearchCharacters = (keyword: string) => useCEEStore.getState().searchCharacters(keyword);
const roomSearchSubjects = (keyword: string) => useCEEStore.getState().searchSubjects(keyword);
const roomLoadSubjectCharacters = (subjectId: number) =>
  useCEEStore.getState().loadSubjectCharacters(subjectId);
const roomLookupSubjects = async (subjectIds: number[]) => {
  const { results } = await useCEEStore
    .getState()
    .sendCommand("cee.subject.lookup", { subjectIds });
  return results;
};
const roomCharacterImage = async (characterId: number, size: CEEImageSize) => {
  const { imageUrl } = await useCEEStore
    .getState()
    .sendCommand("cee.character.image", { characterId, size });
  return imageUrl;
};
const roomSubjectImage = async (subjectId: number) => {
  const { imageUrl } = await useCEEStore.getState().sendCommand("cee.subject.image", { subjectId });
  return imageUrl;
};

/** 没有 Provider 时的缺省来源就是多人房那套：房间页面与既有测试零改动。 */
const roomCEEDataSource: CEEDataSource = {
  searchCharacters: roomSearchCharacters,
  searchSubjects: roomSearchSubjects,
  loadSubjectCharacters: roomLoadSubjectCharacters,
  lookupSubjects: roomLookupSubjects,
  characterImage: roomCharacterImage,
  subjectImage: roomSubjectImage,
  cacheKeyPrefix: "cee",
};

/** 排位页用 `<CEEDataSourceContext.Provider value={rankedCEEDataSource}>` 包住搜索与图片组件。 */
export const CEEDataSourceContext = createContext<CEEDataSource>(roomCEEDataSource);

export function useCEEDataSource(): CEEDataSource {
  return useContext(CEEDataSourceContext);
}

const tournamentQueries = createCEEQueries("cee.tournament");

/** 赛事页用的数据源。检索只在轮到自己作答、或主办方定题目范围时放行，取图对打开了赛事或对局的人都放行。 */
export const tournamentCEEDataSource: CEEDataSource = {
  searchCharacters: tournamentQueries.searchCharacters,
  searchSubjects: tournamentQueries.searchSubjects,
  loadSubjectCharacters: tournamentQueries.loadSubjectCharacters,
  lookupSubjects: async (subjectIds) =>
    (await send("cee.tournament.subjectLookup", { subjectIds })).results,
  characterImage: tournamentQueries.characterImage,
  subjectImage: async () => undefined,
  cacheKeyPrefix: "cee-tournament",
};

/** 排位页用的数据源：命令一律走 `useCEERankedStore`，不碰房间。 */
export const rankedCEEDataSource: CEEDataSource = {
  searchCharacters: (keyword) => useCEERankedStore.getState().searchCharacters(keyword),
  searchSubjects: (keyword) => useCEERankedStore.getState().searchSubjects(keyword),
  loadSubjectCharacters: (subjectId) =>
    useCEERankedStore.getState().loadSubjectCharacters(subjectId),
  lookupSubjects: async () => [],
  characterImage: (characterId, size) =>
    useCEERankedStore.getState().characterImage(characterId, size),
  // 服务端没有排位的作品封面命令：直接给 undefined，作品行显示类型图标而不是空跑一次请求。
  subjectImage: async () => undefined,
  cacheKeyPrefix: "cee-ranked",
};
