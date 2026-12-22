import { normalizedArtists } from "../../infrastructure/music/RecordingMatch";
import type { CatalogMusicTrack } from "../../infrastructure/BangumiDataProvider";
import { shuffle } from "../../domain/Rules";
import {
  type BangumiSubjectDetails,
  type SongAlbumSearchResult,
  type SongSearchResult,
} from "../../shared/Index";
import type { MusicCookieInput, MusicProvider } from "../../infrastructure/music/MusicProvider";
import {
  isSecondaryAlbumTrack,
  animeAttribution,
  gameAlbumNames,
  hasAnimeThemeCredit,
  hasAnimeSongEvidence,
  isAnimeScore,
  isGameSoundtrack,
  isNonVocalTrack,
  rankEvidencedCandidates,
  namesSpecificSong,
  needsRecordingCredit,
  workTitleRole,
} from "./AnimeSongEvidence";
import { isInstrumentalArrangement, isNamedRelease, soundtrackSingle } from "./AnimeReleaseMatch";
import { ANIME_SONG_SEARCH_LIMIT, isUnusableSongCandidate } from "./Records";
import {
  ALBUM_NAME_EXACT_SCORE,
  ALBUM_SEARCH_LIMIT,
  ANIME_RELEASE_CONTEXT_PATTERN,
  albumNameScore,
  attributionNames,
  trackTitles,
  buildAlbumQueries,
  isUnplayableAlbumTrack,
  normalizeSongTitle,
  normalizeSongText,
  songTitleSimilarity,
  retryOnce,
} from "./SongTitleMatching";
import type { SonGuessrContext } from "./Context";

/** 猜番候选检索：按曲目、专辑与番剧级三种口径向音乐上游检索候选。 */

/** 并行检索并去重。身份交给统一评分核对，避免预筛时漏掉仅译名命中的曲目。 */
export const searchAnimeTrackCandidates = async (
  provider: MusicProvider,
  queries: string[],
  cookie: MusicCookieInput | undefined,
  budget: { search: number },
  /** 带番剧名/中文名的检索词：命中它们的候选标记为「番剧上下文命中」。 */
  scopeQueries: readonly string[] = [],
  previous?: Map<string, SongSearchResult[]>
): Promise<{
  candidates: SongSearchResult[];
  animeScopedIds: Set<string>;
  onlyScopedIds: Set<string>;
}> => {
  const searches = await Promise.all(
    queries.map(async (query) => {
      const cached = previous?.get(query);
      if (cached) return { query, results: cached };
      if (budget.search <= 0) return { query, results: [] as SongSearchResult[] };
      budget.search -= 1;
      try {
        const results = await provider.search(query, ANIME_SONG_SEARCH_LIMIT, cookie, {
          separateRecordings: true,
        });
        previous?.set(query, results);
        return { query, results };
      } catch (error) {
        if (!isUnusableSongCandidate(error)) throw error;
        return { query, results: [] as SongSearchResult[] };
      }
    })
  );

  const merged = new Map<string, SongSearchResult>();
  const animeScopedIds = new Set<string>();
  const generalIds = new Set<string>();
  for (const { query, results } of searches) {
    // 标记必须做在「已合并」判断**之前**：候选可能先在裸曲名检索里进池、
    // 之后才在带番剧名的检索里出现，那一次出现才是「属于本番」的证据。
    const scoped = scopeQueries.includes(query);
    for (const candidate of results) {
      if (scoped) animeScopedIds.add(candidate.id);
      else generalIds.add(candidate.id);
      if (merged.has(candidate.id)) continue;
      merged.set(candidate.id, candidate);
    }
  }
  const onlyScopedIds = new Set(
    [...animeScopedIds].filter((id) => generalIds.size && !generalIds.has(id))
  );
  return { candidates: [...merged.values()], animeScopedIds, onlyScopedIds };
};

/**
 * 「专辑型条目」的兜底解析：多检索词搜专辑，取最匹配那张的曲目。
 *
 * Bangumi 把大量资源挂成整张专辑条目（角色歌合辑 / 印象曲集 / OST / 精选集），
 * 条目名就是专辑名。这类条目按曲名检索必然无候选，按专辑名却能直接搜到；
 * 命中的专辑里的歌全部属于这部番，可以出题 —— 猜番模式下玩家猜的是番剧名，
 * 曲目名只用于结算展示，因此不必强求曲名与条目名一致。
 *
 * 仍然剔除专辑里的伴奏 / 纯音乐 / 现场 / 翻唱分轨（见 `isUnplayableAlbumTrack`），
 * 它们不是可出的原曲；剩下的顺序随机，避免每次都从专辑第一轨出题。
 */
export const resolveAlbumTrackCandidates = async (
  ctx: Pick<SonGuessrContext, "random">,
  provider: MusicProvider,
  track: CatalogMusicTrack,
  anime: BangumiSubjectDetails,
  cookie: MusicCookieInput | undefined,
  budget: { search: number }
): Promise<SongSearchResult[]> => {
  // 供应商不支持专辑能力时静默跳过（接口方法都是可选的）。
  if (!provider.searchAlbums || !provider.getAlbumSongs) return [];
  const animeNames = attributionNames(anime);

  // 同一条目的多个检索词之间没有依赖，**必须并行回源**（与 searchAnimeTrackCandidates 一致）：
  // 串行发会把专辑路径变成 3~6 次顺序等待，自动出题的等待时间直接翻倍。
  const searches = await Promise.all(
    buildAlbumQueries(track, anime).map(async (query) => {
      if (budget.search <= 0) return [] as SongAlbumSearchResult[];
      budget.search -= 1;
      try {
        return await retryOnce(() => provider.searchAlbums!(query, ALBUM_SEARCH_LIMIT, cookie));
      } catch (error) {
        if (!isUnusableSongCandidate(error)) throw error;
        return [] as SongAlbumSearchResult[];
      }
    })
  );
  const collected: SongAlbumSearchResult[] = searches.flat();
  if (collected.length === 0) return [];

  const unique = new Map<string, SongAlbumSearchResult>();
  for (const album of collected) if (!unique.has(album.id)) unique.set(album.id, album);
  const trackArtists = track.artist ? normalizedArtists(track.artist) : new Set<string>();
  const artistHit = (album: SongAlbumSearchResult): boolean => {
    if (trackArtists.size === 0 || !album.artist) return false;
    const albumArtists = normalizedArtists(album.artist);
    return [...trackArtists].some((name) => albumArtists.has(name));
  };
  const album = [...unique.values()]
    .map((entry) => {
      const artistMatches = artistHit(entry);
      return {
        entry,
        artistMatches,
        score: Math.max(
          ...trackTitles(track).map((title) =>
            albumNameScore(entry.name, title, animeNames, artistMatches)
          )
        ),
      };
    })
    .filter((item) => {
      if (item.score <= 0) return false;
      if (item.artistMatches) return true;
      // 歌手对不上时只认两种归属证据：专辑名与条目名**全等**（搜到的就是同名那张盘），
      // 或专辑名自带番剧归属（含番剧名 + 发行上下文）。
      // 「专辑名 ⊂ 条目名」的**子串**命中在陌生歌手手里是同名顶替的高危形态 ——
      // 实测事故：条目《TVアニメ Summer Pockets "leave a mark"》（角色歌集，艺人
      // 是本作 CV）被 LUREKS 2026 年的无关同名专辑《Leave a Mark》以 60 分顶替，
      // 专辑曲目直接出题。与 resolveAnimeLevelCandidates 的 belongsToAnime 同口径。
      if (
        item.score >= ALBUM_NAME_EXACT_SCORE &&
        (!trackArtists.size || !normalizedArtists(item.entry.artist ?? "").size)
      )
        return true;
      const normalizedEntry = normalizeSongTitle(item.entry.name);
      return animeNames.some((name) => {
        const normalizedName = normalizeSongTitle(name);
        return (
          normalizedName.length >= 4 &&
          normalizedEntry.includes(normalizedName) &&
          ANIME_RELEASE_CONTEXT_PATTERN.test(item.entry.name)
        );
      });
    })
    // 同名专辑常有别人的版本，艺术家与 Bangumi 记录对得上的优先（数据集补录 artist
    // 之后这条才真正可用）；其余按名称相似度，序号命中因此能压过隔壁那张。
    .sort(
      (left, right) =>
        Number(right.artistMatches) - Number(left.artistMatches) || right.score - left.score
    )
    .at(0)?.entry;
  if (!album || budget.search <= 0) return [];

  budget.search -= 1;
  let songs: SongSearchResult[];
  try {
    songs = await retryOnce(() => provider.getAlbumSongs!(album.id, cookie));
  } catch (error) {
    if (!isUnusableSongCandidate(error)) throw error;
    return [];
  }
  const release = requiresReleaseMatch(track, animeNames);
  const gameAlbum = isGameSoundtrack(album.name, animeNames);
  const playable = songs.filter((song) => {
    if (
      (gameAlbum && !hasAnimeThemeCredit(song, animeNames)) ||
      isUnplayableAlbumTrack(song.title) ||
      isNonVocalTrack(song.title) ||
      isAnimeScore(song, animeNames)
    )
      return false;
    if (release) return true;
    if (namesSpecificSong(track) || needsRecordingCredit(track))
      return hasAnimeSongEvidence(song, track, { animeNames });
    return animeAttribution(song, animeNames) !== false;
  });
  if (release) {
    return rankEvidencedCandidates(
      { candidates: playable, animeScopedIds: new Set() },
      track,
      animeNames,
      anime.musicTracks
    );
  }
  // 原版优先：同盘里的 Remix / TV Size 分轨只是「版本不同」（整盘都是版本分轨时
  // 兜底可出），但原版存在时不得随机抢先。
  const originals = playable.filter((song) => !isSecondaryAlbumTrack(song.title));
  const alternates = playable.filter((song) => isSecondaryAlbumTrack(song.title));
  return [...shuffle(originals, ctx.random), ...shuffle(alternates, ctx.random)];
};

/**
 * 番剧级兜底：条目级解析全部失败时，用番剧名检索单曲，只要歌确实属于这部番就出题。
 *
 * 为什么需要：Bangumi 的条目名可能既不是歌名、也与网易云的命名对不上
 * （《「クラスターエッジ」キャラクターコレクション》搜专辑一张都搜不到，但用番剧
 * **原名** `CLUSTER EDGE` 能搜出该番的《ココロのつぼみ》《FLY HIGH》）。
 *
 * 平台标明了本番出处，或与本番某条曲目通过相同的归属核对，才可出题。
 *
 * 因此可能出到该番的**其它**曲目而非条目指名的那张专辑，这是有意的取舍：猜番模式下
 * 玩家猜的是番剧名，出一首确实属于该番的歌远好于整条出不了题。
 */
export const resolveAnimeLevelCandidates = async (
  ctx: Pick<SonGuessrContext, "random">,
  provider: MusicProvider,
  anime: BangumiSubjectDetails,
  cookie: MusicCookieInput | undefined,
  budget: { search: number },
  previous?: Map<string, SongSearchResult[]>
): Promise<SongSearchResult[]> => {
  const animeNames = attributionNames(anime);
  if (animeNames.length === 0) return [];
  // 同样并行回源（见 resolveAlbumTrackCandidates 的说明）：番剧名与中文名之间无依赖。
  const searches = await Promise.all(
    [...new Set([anime.name, anime.nameCn].filter(Boolean))].map(async (name) => {
      const cached = previous?.get(name);
      if (cached) return cached;
      if (budget.search <= 0) return [] as SongSearchResult[];
      budget.search -= 1;
      try {
        const results = await retryOnce(() =>
          provider.search(name, ANIME_SONG_SEARCH_LIMIT, cookie, { separateRecordings: true })
        );
        previous?.set(name, results);
        return results;
      } catch (error) {
        if (!isUnusableSongCandidate(error)) throw error;
        return [] as SongSearchResult[];
      }
    })
  );
  const collected = new Map<string, SongSearchResult>();
  for (const found of searches) {
    for (const candidate of found)
      if (!collected.has(candidate.id)) collected.set(candidate.id, candidate);
  }
  const mixedAlbums = gameAlbumNames(collected.values());
  const constrained = requiresTrackEvidence(anime, animeNames);
  const belongsToAnime = (candidate: SongSearchResult): boolean => {
    if (isNonVocalTrack(candidate.title)) return false;
    if (
      candidate.album &&
      mixedAlbums.has(normalizeSongText(candidate.album)) &&
      !hasAnimeThemeCredit(candidate, animeNames)
    )
      return false;
    return hasAnimeFallbackEvidence(candidate, anime, animeNames, constrained);
  };
  const themes: SongSearchResult[] = [];
  const others: SongSearchResult[] = [];
  for (const song of collected.values()) {
    if (!belongsToAnime(song)) continue;
    if (hasAnimeThemeCredit(song, animeNames)) themes.push(song);
    else others.push(song);
  }
  return [...shuffle(themes, ctx.random), ...shuffle(others, ctx.random)];
};

const requiresReleaseMatch = (track: CatalogMusicTrack, names: string[]) =>
  Boolean(
    track.recordings?.length || isNamedRelease(track, names) || soundtrackSingle(track, names)
  );

const requiresTrackEvidence = (anime: BangumiSubjectDetails, names: string[]) =>
  anime.musicTracks.length > 0 &&
  anime.musicTracks.every((track) => requiresReleaseMatch(track, names));

/** 认得唱片不等于认得分轨。所有关联都已有分轨约束时，整番兜底也要遵守。 */
export const hasAnimeFallbackEvidence = (
  song: SongSearchResult,
  anime: BangumiSubjectDetails,
  names: string[],
  constrained = requiresTrackEvidence(anime, names)
): boolean => {
  if (isNonVocalTrack(song.title) || isAnimeScore(song, names)) return false;
  return (
    (!constrained &&
      !isInstrumentalArrangement(song) &&
      animeAttribution(song, names) === true &&
      !anime.musicTracks.some(
        (track) => workTitleRole(track, names) && songTitleSimilarity(song.title, track.title) > 0
      )) ||
    anime.musicTracks.some((track) => hasAnimeSongEvidence(song, track, { animeNames: names }))
  );
};
