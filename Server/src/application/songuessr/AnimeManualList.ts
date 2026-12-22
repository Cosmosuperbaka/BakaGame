import { AppError } from "../../domain/Errors";
import {
  refineTrackKindByText,
  type BangumiMusicTrack,
  type BangumiSongCandidate,
  type BangumiSubjectDetails,
  type ConnectionRecord,
  type SongDetails,
  type SongSearchResult,
} from "../../shared/Index";
import type { MusicCookieInput, MusicProvider } from "../../infrastructure/music/MusicProvider";
import {
  animeAttribution,
  buildTrackQueries,
  hasAnimeSongEvidence,
  isAnimeScore,
  isNonVocalTrack,
  rankEvidencedCandidates,
  releasePenalty,
} from "./AnimeSongEvidence";
import { withAggregatedAccounts, withSongAccount } from "./MusicPool";
import {
  ANIME_SONG_DETAIL_BUDGET,
  ANIME_SONG_SEARCH_BUDGET,
  isUnusableSongCandidate,
  type SonGuessrRoomRecord,
} from "./Records";
import { attributionNames, isAlbumLikeTrackKind } from "./SongTitleMatching";
import { isSameSongWork } from "../../infrastructure/music/MusicDeduplicator";
import type { SonGuessrContext } from "./Context";
import { refineTrackKind } from "./AnimeAutoPick";
import {
  groupReleaseSongs,
  isMultiSongRelease,
  matchesReleaseDetails,
  releaseDetailTitle,
  releaseSongTitle,
  sameReleaseSong,
  soundtrackSingle,
} from "./AnimeReleaseMatch";
import {
  hasAnimeFallbackEvidence,
  searchAnimeTrackCandidates,
  resolveAlbumTrackCandidates,
  resolveAnimeLevelCandidates,
} from "./AnimeCandidateSearch";
import { requireRoomPlayer } from "./RoomAccess";

/** 猜番手动选曲：指定曲目的解析，以及按番剧曲目逐条匹配出可选歌曲列表。 */

/** 手动选曲的条目匹配上下文：一次解析内共享的检索资源、预算与已产出的结果。 */
interface AnimeTrackMatchContext {
  provider: MusicProvider;
  cookie: MusicCookieInput | undefined;
  anime: BangumiSubjectDetails;
  animeNames: string[];
  budget: { search: number; detail: number };
  results: BangumiSongCandidate[];
  seenSongIds: Set<string>;
  searches?: Map<string, SongSearchResult[]>;
  releaseSongs?: Set<string>;
}

// 详情接口可能省略搜索时的歌名译文、出处和专辑信息。只保留该连接最近一次
// 经服务端核对的列表，换番或断线后可由详情重新证明归属，不依赖客户端回传的曲目。
const lastChoices = new WeakMap<
  ConnectionRecord,
  { subjectId: string; results: BangumiSongCandidate[]; releaseSongs?: Set<string> }
>();

export const resolveSpecifiedAnimeSong = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  anime: BangumiSubjectDetails,
  songId: string,
  connection: ConnectionRecord
): Promise<{ song: SongDetails; track: BangumiMusicTrack }> => {
  const provider = ctx.options.musicProvider;
  let song: SongDetails;
  try {
    song = await withSongAccount(ctx, room, songId, (cookie) => provider.getSong(songId, cookie));
  } catch (error) {
    if (!isUnusableSongCandidate(error)) throw error;
    throw new AppError("BANGUMI_NO_MUSIC", "所选歌曲无法播放或获取音频失败");
  }
  const animeNames = attributionNames(anime);
  const attribution = animeAttribution(song, animeNames);
  const choices = lastChoices.get(connection);
  const selected =
    choices?.subjectId === anime.id
      ? choices.results.find((entry) => entry.song.id === songId)
      : undefined;
  if (
    selected &&
    choices?.releaseSongs?.has(songId) &&
    !matchesReleaseDetails(selected.song, song)
  ) {
    throw new AppError("BANGUMI_NO_MUSIC", "所选歌曲与检索到的分轨不符，请重新选择关联歌曲");
  }
  const matchedTrack =
    selected && attribution !== false && isSameSongWork(selected.song, song)
      ? selected.track
      : anime.musicTracks.find((track) => hasAnimeSongEvidence(song, track, { animeNames }));
  if (
    isNonVocalTrack(song.title) ||
    isAnimeScore(song, animeNames) ||
    (!matchedTrack && !hasAnimeFallbackEvidence(song, anime, animeNames))
  ) {
    throw new AppError("BANGUMI_NO_MUSIC", "无法确认所选歌曲属于该番剧，请重新选择关联歌曲");
  }
  const track = matchedTrack ?? { title: song.title, artist: song.artist, kind: "theme" };
  const trackKind = refineTrackKind(track.kind, song);
  return {
    song,
    track: isMultiSongRelease(track, animeNames)
      ? { title: releaseDetailTitle(selected?.song, song), artist: song.artist, kind: trackKind }
      : { title: track.title, artist: track.artist, kind: trackKind },
  };
};

export const resolveAnimeMatchedSongs = async (
  ctx: SonGuessrContext,
  anime: BangumiSubjectDetails,
  connection: ConnectionRecord
): Promise<BangumiSongCandidate[]> => {
  const provider = ctx.options.musicProvider;
  const { room } = requireRoomPlayer(ctx, connection);
  if (anime.musicTracks.length === 0) return [];
  // 与自动出题同源：番剧名既用于拼检索词，也用于「候选是否确属本番」的锚点判定。
  const animeNames = attributionNames(anime);

  const budget = { search: ANIME_SONG_SEARCH_BUDGET, detail: ANIME_SONG_DETAIL_BUDGET };
  // 与自动出题同口径按成败归还租约，凭据失效才能在这里摘号。
  return withAggregatedAccounts(ctx, room, async (cookie) => {
    const match: AnimeTrackMatchContext = {
      provider,
      cookie,
      anime,
      animeNames,
      budget,
      results: [],
      seenSongIds: new Set<string>(),
    };
    for (const track of anime.musicTracks) {
      if (budget.search <= 0) break;
      await matchAnimeTrack(ctx, match, track);
    }
    await fillAnimeLevelFallback(ctx, match);
    lastChoices.set(connection, {
      subjectId: anime.id,
      results: match.results,
      releaseSongs: match.releaseSongs,
    });
    return match.results;
  });
};

/** 单个音乐条目：常规检索 → 专辑兜底 → 按展示规则写入结果。 */
export const matchAnimeTrack = async (
  ctx: SonGuessrContext,
  match: AnimeTrackMatchContext,
  track: BangumiMusicTrack
): Promise<void> => {
  const { queries, scopeQueries } = buildTrackQueries(track, match.anime);

  let matchedCandidates: SongSearchResult[] = [];
  try {
    const matched = await searchAnimeTrackCandidates(
      match.provider,
      queries,
      match.cookie,
      match.budget,
      scopeQueries,
      (match.searches ??= new Map())
    );
    matchedCandidates = rankEvidencedCandidates(
      matched,
      track,
      match.animeNames,
      match.anime.musicTracks
    );
  } catch (error) {
    if (!isUnusableSongCandidate(error)) throw error;
  }

  /** 候选是否来自专辑兜底 —— 决定列表是只取最高分一首还是整张列出（见下方展示规则）。 */
  let albumFallback = false;
  if (matchedCandidates.length === 0 && isAlbumLikeTrackKind(track.kind)) {
    try {
      matchedCandidates = await resolveAlbumTrackCandidates(
        ctx,
        match.provider,
        track,
        match.anime,
        match.cookie,
        match.budget
      );
      albumFallback = true;
    } catch (error) {
      if (!isUnusableSongCandidate(error)) throw error;
    }
  }

  if (isMultiSongRelease(track, match.animeNames)) {
    const songs = groupReleaseSongs(matchedCandidates, track).map((group) => group[0]!);
    registerMatchedSongs(match, track, songs);
    return;
  }
  // 手动选曲列表的展示规则：常规检索的候选已按原版优先分降序排列，每个条目只保留
  // **最高分的那一个** —— 同一首歌在网易云常有原版 / 翻唱 / 现场 / 器乐等多个版本，
  // 全部列出会把列表刷成「好几首一样的 OP」并把翻唱混进来（用户实测反馈）。
  // 专辑兜底返回的是整张专辑的**不同曲目**（不是同一首歌的多版本），全部保留供挑选；
  // 被跨条目去重挡下的候选直接跳过，不顺延到同条目的次名版本，否则翻唱又会被带回来。
  registerMatchedSongs(
    match,
    track,
    albumFallback && !soundtrackSingle(track, match.animeNames)
      ? matchedCandidates
      : matchedCandidates.slice(0, 1)
  );
};

/** 同一首歌在单曲与原声带重复出现时，完整版原位替换剪辑版，不增添选项。 */
export const registerMatchedSongs = (
  match: AnimeTrackMatchContext,
  track: BangumiMusicTrack,
  candidates: SongSearchResult[]
): void => {
  const multi = isMultiSongRelease(track, match.animeNames);
  for (const song of candidates) {
    if (match.seenSongIds.has(song.id)) continue;
    const previous = match.results.find(
      (entry) =>
        (multi || match.releaseSongs?.has(entry.song.id)) &&
        sameReleaseSong(entry.song, song, track)
    );
    if (
      previous &&
      releasePenalty(previous.song, previous.track) <= releasePenalty(song, previous.track)
    )
      continue;
    match.seenSongIds.add(song.id);
    if (multi || previous || soundtrackSingle(track, match.animeNames))
      (match.releaseSongs ??= new Set()).add(song.id);
    // 类型同样按「歌曲自身文本」细化（与自动出题的 refineTrackKind 同源）。
    const entry = {
      track: {
        title: multi ? releaseSongTitle(song) : track.title,
        artist: multi ? song.artist : track.artist,
        kind: refineTrackKindByText(track.kind, `${song.title} ${song.album ?? ""}`),
      },
      song,
    };
    if (previous) Object.assign(previous, entry);
    else match.results.push(entry);
  }
};

/** 番剧级兜底：条目全无命中且有剩余预算时，按整张番剧再搜一次。 */
export const fillAnimeLevelFallback = async (
  ctx: SonGuessrContext,
  match: AnimeTrackMatchContext
): Promise<void> => {
  if (match.results.length > 0 || match.budget.search <= 0) return;

  try {
    const animeLevelSongs = await resolveAnimeLevelCandidates(
      ctx,
      match.provider,
      match.anime,
      match.cookie,
      match.budget,
      match.searches
    );
    for (const song of animeLevelSongs) {
      if (match.seenSongIds.has(song.id)) continue;
      match.seenSongIds.add(song.id);
      // 番剧级兜底没有「条目」可言，类型只能从歌曲自身文本推（原声带 / 特典 CD /
      // 角色歌…）；推不出来时才落到主题曲。
      match.results.push({
        track: {
          title: song.title,
          artist: song.artist,
          kind: refineTrackKindByText("theme", `${song.title} ${song.album ?? ""}`),
        },
        song,
      });
    }
  } catch (error) {
    if (!isUnusableSongCandidate(error)) throw error;
  }
};
