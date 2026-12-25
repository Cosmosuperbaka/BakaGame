import type {
  CEECharacterMatch,
  CEECharacterSummary,
  CEEImageSize,
  CEESubjectSummary,
} from "@bakagame/shared";
import * as ws from "@/lib/CEEWs";
import { createQueryReuseCache, keywordQueryKey, type QueryReuseCache } from "@/lib/QueryReuse";

/** 排位与赛事各有一套按账号鉴权的检索命令，形状相同、只差前缀。 */
type QueryScope = "cee.ranked" | "cee.tournament";

export interface CEEQueries {
  searchCharacters: (keyword: string) => Promise<CEECharacterMatch[]>;
  searchSubjects: (keyword: string) => Promise<CEESubjectSummary[]>;
  loadSubjectCharacters: (subjectId: number) => Promise<CEECharacterSummary[]>;
  characterImage: (characterId: number, size: CEEImageSize) => Promise<string | undefined>;
  /** 清空复用窗口；测试用它隔离用例，运行期无需调用（查询结果与场次无关）。 */
  clear: () => void;
}

/**
 * 检索与取图：命令直接走连接，不套多人房那份注入房号与会话凭据的 `sendCommand`。
 * 复用窗口每个来源各一份、互不影响，语义见 `lib/QueryReuse`。
 */
export function createCEEQueries(scope: QueryScope): CEEQueries {
  const characters = createQueryReuseCache<CEECharacterMatch[]>(keywordQueryKey);
  const subjects = createQueryReuseCache<CEESubjectSummary[]>(keywordQueryKey);
  const casts = createQueryReuseCache<CEECharacterSummary[]>(keywordQueryKey);
  const query = <TResult>(
    cache: QueryReuseCache<TResult>,
    key: string,
    load: () => Promise<{ results: TResult }>
  ) => cache.run(key, async () => (await load()).results);
  return {
    searchCharacters: (keyword) =>
      query(characters, keyword, () => ws.send(`${scope}.characterSearch`, { keyword })),
    searchSubjects: (keyword) =>
      query(subjects, keyword, () => ws.send(`${scope}.subjectSearch`, { keyword })),
    loadSubjectCharacters: (subjectId) =>
      query(casts, String(subjectId), () => ws.send(`${scope}.subjectCharacters`, { subjectId })),
    // 取图要回源上游，耗时由服务端决定：不设客户端超时，与多人房的图片命令同一口径。
    characterImage: async (characterId, size) => {
      const { imageUrl } = await ws.send(
        `${scope}.characterImage`,
        { characterId, size },
        { timeout: 0 }
      );
      return imageUrl;
    },
    clear: () => {
      characters.clear();
      subjects.clear();
      casts.clear();
    },
  };
}
