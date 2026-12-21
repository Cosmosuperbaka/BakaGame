import { AppError } from "../../domain/Errors";
import { normalizeWord } from "../../domain/Rules";
import {
  canonicalArtistToken,
  extractArtistTokens,
  extractCanonicalTitle,
  isPlayableSong,
} from "../../infrastructure/music/MusicDeduplicator";
import type { BangumiDataProvider } from "../../infrastructure/BangumiDataProvider";
import { SONG_SUBJECT_LIMIT_BOUNDS } from "../../shared/SettingBounds";
import type { MusicCookieInput, MusicPlatform } from "../../infrastructure/music/MusicProvider";
import {
  ALL_BANGUMI_TRACK_KINDS,
  MAX_MIN_POPULARITY,
  type AnimeAutoFilters,
  type SongAutoFilters,
  type SongAutoFiltersInput,
  type SongDetails,
  type SongPlaylistFilter,
  type SongPlaylistInfo,
  type SongSearchResult,
} from "../../shared/Index";
import { resolveAnimeSong } from "./AnimeAutoPick";
import {
  hasAvailablePoolAccount,
  musicSearchOptions,
  onMusicPlatform,
  songPlayabilityContext,
  withAggregatedAccounts,
  withSongAccount,
} from "./MusicPool";
import {
  AUTO_ANIME_CANDIDATE_LIMIT,
  AUTO_POPULARITY_LOOKUP_LIMIT,
  AUTO_SONG_CANDIDATE_LIMIT,
  DEFAULT_AUTO_PLAYLIST_ID,
  MAX_UNAVAILABLE_SONG_RECORDS,
  MUSIC_POOL_MAX_IN_FLIGHT,
  UNAVAILABLE_SONG_TTL_MS,
  SonGuessrRoomRecord,
  clampInt,
  isUnusableSongCandidate,
  resolveRecentWindow,
} from "./Records";
import type { SonGuessrContext } from "./Context";
import { parsePlaylistId } from "./PlaylistId";
import { installRound } from "./RoundInstall";
import { normalizeSongText } from "./SongTitleMatching";

const normalizePlaylists = (playlists: readonly SongPlaylistFilter[] = []) => {
  const unique = new Map<string, SongPlaylistFilter>();
  for (const playlist of playlists) {
    const id = parsePlaylistId(playlist.id);
    if (!unique.has(id)) {
      unique.set(id, {
        id,
        name: playlist.name?.trim() || undefined,
        songCount: playlist.songCount,
      });
    }
  }
  return [...unique.values()];
};

export const normalizeAutoFilters = (filters: SongAutoFiltersInput): SongAutoFilters => {
  // 数量与长度的上限由入站 Schema 守住，这里只做规范化与去空。
  const artists = (filters.artists ?? [])
    .map((artist) => ({ id: artist.id.trim(), name: normalizeWord(artist.name) }))
    .filter((artist) => artist.id && artist.name);
  const minPopularity = clampInt(filters.minPopularity ?? 0, 0, MAX_MIN_POPULARITY);
  return {
    playlists: normalizePlaylists(filters.playlists),
    excludedPlaylists: normalizePlaylists(filters.excludedPlaylists),
    artists,
    minPopularity,
  };
};

export const normalizeAnimeAutoFilters = (filters: AnimeAutoFilters): AnimeAutoFilters => {
  const startYear = filters.startYear && clampInt(filters.startYear, 1900, 2200);
  const endYear = filters.endYear && clampInt(filters.endYear, 1900, 2200);
  const trackKinds = (filters.trackKinds ?? ALL_BANGUMI_TRACK_KINDS).filter(
    (kind, index, all) => ALL_BANGUMI_TRACK_KINDS.includes(kind) && all.indexOf(kind) === index
  );
  const songMinPopularity = clampInt(filters.songMinPopularity ?? 0, 0, MAX_MIN_POPULARITY);
  return {
    startYear,
    endYear: endYear && startYear ? Math.max(startYear, endYear) : endYear,
    ranking: filters.ranking === "year" ? "year" : "all",
    subjectLimit: clampInt(
      filters.subjectLimit ?? 50,
      SONG_SUBJECT_LIMIT_BOUNDS.min,
      SONG_SUBJECT_LIMIT_BOUNDS.max
    ),
    songMinPopularity,
    trackKinds:
      trackKinds.length > 0
        ? (trackKinds as AnimeAutoFilters["trackKinds"])
        : [...ALL_BANGUMI_TRACK_KINDS],
  };
};

export const startAutomaticRound = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  verify: () => void
): Promise<void> => {
  if (room.settings.questionType === "anime") {
    const provider = ctx.options.bangumiProvider;
    if (!provider) throw new AppError("BANGUMI_API_UNAVAILABLE", "当前未配置 Bangumi 接口");
    await runLoggedAutomaticRound(ctx, room, () =>
      startAutomaticAnimeRound(ctx, room, provider, verify)
    );
    return;
  }

  await runLoggedAutomaticRound(ctx, room, () => startAutomaticSongRound(ctx, room, verify));
};

/**
 * 自动开局/下一轮失败在传输层日志里只是一条 400，看不出是限流、没歌可播还是别的原因；
 * 失败时留下错误码，原样再抛，不改变对玩家的报错。
 */
const runLoggedAutomaticRound = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  run: () => Promise<void>
): Promise<void> => {
  try {
    await run();
  } catch (error) {
    ctx.log("song.auto.failed", room.id, undefined, {
      questionType: room.settings.questionType,
      code: error instanceof AppError ? error.code : "UNKNOWN",
    });
    throw error;
  }
};

/**
 * 自动出题（番剧）：与歌曲同一口径，先出筛选池里没出过的番，出完一遍再按回收窗口避让，
 * 逐个试到第一部有可播关联曲的番剧为止。
 *
 * 试过却出不了题的番剧（没有关联曲、关联曲都取不到、取详情查不到）记进房间并排到最后：
 * 从没出过的那些进不了近期记录，不单独记的话会一直留在「没出过」层；出过之后才出不了的
 * 那些留在回收层，又会因为最久没出而每轮排在最前。两种都会把每轮的尝试次数耗光。
 */
export const startAutomaticAnimeRound = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  provider: BangumiDataProvider,
  verify: () => void
): Promise<void> => {
  const filters = room.settings.animeAutoFilters ?? {};
  // 「前 N 部」按设置取满：本地库与搜索索引都按这个上限放行，只有在线回退接口单页只给得出 50 部。
  const poolSize = clampInt(
    filters.subjectLimit ?? 50,
    SONG_SUBJECT_LIMIT_BOUNDS.min,
    SONG_SUBJECT_LIMIT_BOUNDS.max
  );
  const year =
    filters.ranking === "year" && filters.startYear && filters.endYear
      ? filters.startYear + ctx.random.nextInt(filters.endYear - filters.startYear + 1)
      : undefined;
  const candidates = await provider.searchSubjects(
    "",
    poolSize,
    year
      ? {
          ...filters,
          startYear: year,
          endYear: year,
        }
      : filters
  );
  const window = resolveRecentWindow(candidates.length);
  const recency = splitByRecency(candidates, room.recentSubjectIds ?? [], window);
  const unavailable = liveUnavailableIds(room.unavailableSubjectIds, ctx.now());
  const usable = (subject: { id: string }) => !unavailable.has(subject.id);
  const tiers = [
    { items: recency.unplayed.filter(usable), ordered: false },
    { items: recency.rested.filter(usable), ordered: false },
    { items: recency.recycled.filter(usable), ordered: true },
    {
      items: [...recency.unplayed, ...recency.rested, ...recency.recycled].filter(
        (subject) => !usable(subject)
      ),
      ordered: false,
    },
  ];
  ctx.log("song.auto.pool", room.id, undefined, {
    questionType: "anime",
    candidates: candidates.length,
    unplayed: tiers[0].items.length,
    rested: tiers[1].items.length,
    recycled: tiers[2].items.length,
    knownUnavailable: tiers[3].items.length,
    window,
  });
  let attempts = 0;
  for (
    let selected = drawFromTiers(tiers, ctx.random);
    selected && attempts < AUTO_ANIME_CANDIDATE_LIMIT;
    selected = drawFromTiers(tiers, ctx.random)
  ) {
    attempts += 1;
    verify();
    try {
      const anime = await provider.getSubject(selected.id, { waitForImage: true });
      const resolved = await resolveAnimeSong(ctx, room, anime);
      verify();
      installRound(ctx, room, resolved.song, "", anime, resolved.track);
      return;
    } catch (error) {
      if (
        !isUnusableSongCandidate(error) &&
        !(
          error instanceof AppError &&
          ["BANGUMI_NO_MUSIC", "BANGUMI_SUBJECT_NOT_FOUND"].includes(error.code)
        )
      )
        throw error;
      room.unavailableSubjectIds = rememberUnavailable(
        room.unavailableSubjectIds,
        selected.id,
        ctx.now()
      );
    }
  }
  throw new AppError("BANGUMI_NO_MUSIC", "筛选结果中没有可播放关联歌曲的番剧");
};

/** 从靠前的非空层取一项：`ordered` 的层按顺序取头一个，其余层内均匀随机。取出即移除。 */
const drawFromTiers = <T>(
  tiers: { items: T[]; ordered: boolean }[],
  random: SonGuessrContext["random"]
): T | undefined => {
  const tier = tiers.find((candidate) => candidate.items.length > 0);
  if (!tier) return undefined;
  const index = tier.ordered ? 0 : random.nextInt(tier.items.length);
  return tier.items.splice(index, 1)[0];
};

/**
 * 按房间近期记录把候选分成三类，歌曲与番剧共用：
 * - 没出过：近期记录里根本没有它；
 * - 歇够了：出过，但已经落在回收窗口之外；
 * - 回收：回收窗口里的，按最久没出的在前排好。
 */
export const splitByRecency = <T extends { id: string }>(
  candidates: readonly T[],
  history: readonly string[],
  window: number
): { unplayed: T[]; rested: T[]; recycled: T[] } => {
  const played = new Set(history);
  const recentRank = new Map(history.slice(0, window).map((id, index) => [id, index]));
  const unplayed: T[] = [];
  const rested: T[] = [];
  const recycled: T[] = [];
  for (const candidate of candidates) {
    if (recentRank.has(candidate.id)) recycled.push(candidate);
    else if (played.has(candidate.id)) rested.push(candidate);
    else unplayed.push(candidate);
  }
  recycled.sort((left, right) => recentRank.get(right.id)! - recentRank.get(left.id)!);
  return { unplayed, rested, recycled };
};

/** 同一作品的归并键：曲名去掉版本后缀，歌手取第一位。 */
const songWorkKey = (song: SongSearchResult): string => {
  const title = extractCanonicalTitle(song.title);
  if (!title) return song.id;
  const artist = extractArtistTokens(song.artist)[0];
  return `${title}|${artist ? canonicalArtistToken(artist) : ""}`;
};

/**
 * 把同一作品的多个 ID 合并成一首。
 *
 * 歌单常把一首歌收录多次（专辑版、单曲版、现场版），ID 各不相同。近期记录按 ID 记账，
 * 不合并的话玩家隔几轮就会再听到“同一首”，答案也一样。每首作品只留一个候选：
 * 优先留近期播过的那个 ID，记录才认得它；其次留能播的。
 */
export const collapseSameWorks = (
  candidates: readonly SongSearchResult[],
  recentIds: readonly string[],
  isPlayable: (song: SongSearchResult) => boolean
): SongSearchResult[] => {
  const recent = new Set(recentIds);
  const score = (song: SongSearchResult): number =>
    (recent.has(song.id) ? 2 : 0) + (isPlayable(song) ? 1 : 0);
  const works = new Map<string, SongSearchResult>();
  for (const song of candidates) {
    const key = songWorkKey(song);
    const kept = works.get(key);
    if (!kept || score(song) > score(kept)) works.set(key, song);
  }
  return [...works.values()];
};

/** 自动选曲的候选分层：靠前的层先抽，抽空或全部失败后才落到下一层。 */
export interface AutomaticCandidateTiers {
  /** 每层按抽取顺序给出；`ordered` 为真的层依次取（最久没播的先出），否则层内均匀随机。 */
  tiers: { name: string; songs: SongSearchResult[]; ordered: boolean }[];
  unplayed: number;
  rested: number;
  recycled: number;
  knownUnavailable: number;
}

/**
 * 把候选池分成「没出过 → 歇够了 → 回收 → 已知取不到」四类，并让可播的先于不可播。
 *
 * - 没出过：房间的近期记录里根本没有它。整池里还有这类歌时只从这里抽，一轮歌单听完之前
 *   不会再出猜过的歌。
 * - 歇够了：出过，但已经落在回收窗口之外。整池都出过一遍之后才轮到它们，每轮在最久没出
 *   的若干首里随机，同一首至少隔整池的大部分轮数才回来（窗口长度见 `resolveRecentWindow`）。
 * - 回收：回收窗口里的歌，按最久没播的先出。只有前两类抽空或全部失败才会用到。
 * - 已知取不到：近期失败过的候选，放最后兜底（下架、限流恢复后可能又能播）。
 *
 * 「没出过」必须单独成层、排在「歇够了」前面：两者混在一层等概率抽时，出过的歌只要
 * 掉出窗口就和没出过的歌抢同一个签，歌单还没听完就会频繁重复。
 * 软排序必须落实在分层上：此前仅对数组排序再按随机下标抽，排序对结果毫无作用。
 */
export const buildAutomaticCandidateTiers = (
  candidates: readonly SongSearchResult[],
  history: readonly string[],
  window: number,
  unavailableIds: ReadonlySet<string>,
  isPlayable: (song: SongSearchResult) => boolean
): AutomaticCandidateTiers => {
  const recency = splitByRecency(candidates, history, window);
  const usable = (song: SongSearchResult) => !unavailableIds.has(song.id);
  const unplayed = recency.unplayed.filter(usable);
  const rested = recency.rested.filter(usable);
  // 回收层按最久没出的先取、顺序固定：出过之后才取不到的候选若留在这层，会每轮排在最前，
  // 几个就能把尝试次数耗光，失败又刷新记录时刻，能出的候选永远轮不到。所以三层都要剔出去。
  const recycled = recency.recycled.filter(usable);
  const knownUnavailable = [...recency.unplayed, ...recency.rested, ...recency.recycled].filter(
    (song) => !usable(song)
  );
  const unplayable = (song: SongSearchResult) => !isPlayable(song);
  return {
    tiers: [
      { name: "unplayed-playable", songs: unplayed.filter(isPlayable), ordered: false },
      { name: "rested-playable", songs: rested.filter(isPlayable), ordered: false },
      { name: "unplayed-unplayable", songs: unplayed.filter(unplayable), ordered: false },
      { name: "rested-unplayable", songs: rested.filter(unplayable), ordered: false },
      { name: "recycled", songs: recycled, ordered: true },
      { name: "unavailable", songs: knownUnavailable, ordered: false },
    ],
    unplayed: unplayed.length,
    rested: rested.length,
    recycled: recycled.length,
    knownUnavailable: knownUnavailable.length,
  };
};

const songPlatformOf = (id: string): "qq" | "netease" => (id.startsWith("qq:") ? "qq" : "netease");

/** 没有热度来源的候选：QQ 且结果里也没带热度；带了热度的照常比较。 */
const hasNoPopularitySource = (song: SongSearchResult): boolean =>
  songPlatformOf(song.id) === "qq" && song.popularity === undefined;

/**
 * 出不了题的候选记一笔（候选 ID → 记下的时刻），返回更新后的记录：过期项顺手清掉，总量封顶。
 * 歌曲（取不到音频）与番剧（没有可播关联曲）各用一份记录。
 */
const rememberUnavailable = (
  records: Record<string, number> | undefined,
  id: string,
  now: number
): Record<string, number> => {
  const next = records ?? {};
  for (const [key, at] of Object.entries(next)) {
    if (key === id || now - at >= UNAVAILABLE_SONG_TTL_MS) delete next[key];
  }
  const entries = Object.entries(next);
  if (entries.length >= MAX_UNAVAILABLE_SONG_RECORDS) {
    entries.sort((a, b) => a[1] - b[1]);
    for (const [key] of entries.slice(0, entries.length - MAX_UNAVAILABLE_SONG_RECORDS + 1)) {
      delete next[key];
    }
  }
  next[id] = now;
  return next;
};

const liveUnavailableIds = (
  records: Record<string, number> | undefined,
  now: number
): Set<string> =>
  new Set(
    Object.entries(records ?? {})
      .filter(([, at]) => now - at < UNAVAILABLE_SONG_TTL_MS)
      .map(([id]) => id)
  );

/** 自动出题（歌曲）：先出整池里没出过的歌，出完一遍再按整池定的近期窗口回收，试到能拿到音频的一首。 */
export const startAutomaticSongRound = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  verify: () => void
): Promise<void> => {
  const candidates = await resolveAutomaticCandidates(ctx, room);
  if (candidates.length === 0) {
    throw new AppError("AUTO_NO_MATCH", "没有符合当前筛选条件的歌曲");
  }
  // 候选池不再按会员状态预剔除：会员专享曲会由 `getSong` 的解灰链路取回完整音频，
  // 能否出题以「实际拿到的音频」为准，不再看账号是不是会员。
  const now = ctx.now();
  const playability = songPlayabilityContext(ctx, room);
  const isPlayable = (song: SongSearchResult): boolean => isPlayableSong(song, playability);
  const history = room.recentSongIds ?? [];
  const works = collapseSameWorks(candidates, history, isPlayable);
  // 窗口长度取自整池而不是「扣掉近期后的剩余」，否则窗口会依赖自己的结果：
  // 池子被扣小时窗口跟着缩，等价于每回合都在放宽去重。必须先用整池定长度，再排除。
  const recentSongWindow = resolveRecentWindow(works.length);
  const layout = buildAutomaticCandidateTiers(
    works,
    history,
    recentSongWindow,
    liveUnavailableIds(room.unavailableSongIds, now),
    isPlayable
  );
  // 候选被近期窗口、失败记录或不可播悄悄缩小时必须留痕，否则「总是那几首」无从排查。
  ctx.log("song.auto.pool", room.id, undefined, {
    candidates: candidates.length,
    works: works.length,
    unplayed: layout.unplayed,
    rested: layout.rested,
    recycled: layout.recycled,
    knownUnavailable: layout.knownUnavailable,
    unplayedPlayable: layout.tiers[0].songs.length,
    window: recentSongWindow,
  });

  const limitedPlatforms = new Set<string>();
  let rateLimited: AppError | undefined;
  let attempts = 0;
  let failures = 0;
  const draw = (): SongSearchResult | undefined => {
    for (const tier of layout.tiers) {
      // 已被限流的平台本轮不再碰：同一条限流线继续打只会空转。
      const usable = tier.songs.findIndex((song) => !limitedPlatforms.has(songPlatformOf(song.id)));
      if (usable < 0) continue;
      const index = tier.ordered
        ? usable
        : pickUsableIndex(tier.songs, limitedPlatforms, ctx.random);
      return tier.songs.splice(index, 1)[0];
    }
    return undefined;
  };
  for (let selected = draw(); selected && attempts < AUTO_SONG_CANDIDATE_LIMIT; selected = draw()) {
    attempts += 1;
    // 每次回源前先确认这次开局还有效：房间关闭、房主变更后继续逐个回源只会白耗出口额度。
    verify();
    let song: SongDetails;
    try {
      song = await withSongAccount(
        ctx,
        room,
        selected.id,
        (cookie) =>
          ctx.options.musicProvider.getSong(selected!.id, cookie, {
            // 题库里已有标题与歌手：原平台被限流时，跨平台兜底不必再回源取元数据。
            hint: {
              title: selected!.title,
              artist: selected!.artist,
              durationMs: selected!.durationMs,
            },
          }),
        { requireVip: selected.id.startsWith("qq:") && selected.requiresVip === true }
      );
    } catch (error) {
      if (error instanceof AppError && error.code === "MUSIC_API_RATE_LIMITED") {
        // 限流不代表这首歌不能播：不记失败，只让这个平台本轮退场，改抽别的平台的候选。
        rateLimited = error;
        limitedPlatforms.add(songPlatformOf(selected.id));
        continue;
      }
      if (!isUnusableSongCandidate(error)) throw error;
      failures += 1;
      room.unavailableSongIds = rememberUnavailable(
        room.unavailableSongIds,
        selected.id,
        ctx.now()
      );
      continue;
    }
    verify();
    installRound(ctx, room, song, "", undefined, undefined, undefined, selected.id);
    return;
  }
  ctx.log("song.auto.exhausted", room.id, undefined, {
    candidates: candidates.length,
    attempts,
    failures,
    limitedPlatforms: [...limitedPlatforms],
  });
  // 只要有一条限流线被挡过，就把限流如实抛出：玩家看到的是「稍后再试」而不是「歌都不能播」。
  if (rateLimited) throw rateLimited;
  throw new AppError("SONG_UNAVAILABLE", "筛选结果中没有可播放的歌曲，请更换题库或稍后重试");
};

/** 在未被限流的候选里均匀随机取一个下标。 */
const pickUsableIndex = (
  songs: readonly SongSearchResult[],
  limitedPlatforms: ReadonlySet<string>,
  random: SonGuessrContext["random"]
): number => {
  if (limitedPlatforms.size === 0) return random.nextInt(songs.length);
  const usable: number[] = [];
  songs.forEach((song, index) => {
    if (!limitedPlatforms.has(songPlatformOf(song.id))) usable.push(index);
  });
  return usable[random.nextInt(usable.length)];
};

/** 自动题库取候选：整轮（歌单 / 歌手 / 热度补全）共用一次取号，结束即归还。 */
export const resolveAutomaticCandidates = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord
): Promise<SongSearchResult[]> => {
  // 必须按成败归还：判死、风控与限流只在失败结果上摘号或冷却，恒记成功会让死号反复被选中。
  return withAggregatedAccounts(ctx, room, (cookie) =>
    collectAutomaticCandidates(ctx, room, cookie)
  );
};

/**
 * 匿名 QQ 只服务手动选曲：自动出题要在无人值守时稳定跑完整局，不能依赖会被限流的
 * 匿名通道。没有 QQ 账号时直接给出明确原因，而不是让歌单/歌手交集悄悄变成空集。
 */
export const assertAutomaticFiltersSupported = (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  filters: SonGuessrRoomRecord["settings"]["autoFilters"]
): void => {
  if (hasAvailablePoolAccount(ctx, room, "qq")) return;
  const usesQqPlaylist = [...filters.playlists, ...filters.excludedPlaylists].some(
    (list) => songPlatformOf(list.id) === "qq"
  );
  const usesQqArtist = filters.artists.some((artist) => artist.id.startsWith("qq:"));
  if (!usesQqPlaylist && !usesQqArtist) return;
  throw new AppError(
    "MUSIC_LOGIN_REQUIRED",
    usesQqPlaylist
      ? "自动出题使用 QQ 歌单需要房间内有 QQ 音乐账号"
      : "自动出题使用 QQ 歌手需要房间内有 QQ 音乐账号"
  );
};

/** 多个筛选条件共用账号租约。限制同批请求数，失败也要等同批请求全部结束再归还账号。 */
const readFilterBatches = async <T, R>(
  items: readonly T[],
  read: (item: T) => Promise<R>,
  limit = MUSIC_POOL_MAX_IN_FLIGHT
) => {
  const values: R[] = [];
  for (let i = 0; i < items.length; i += limit) {
    const results = await Promise.allSettled(items.slice(i, i + limit).map(read));
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      values.push(result.value);
    }
  }
  return values;
};

/** 歌曲 ID 含平台前缀。混合歌单按实际有曲目的平台分别找同名歌手，每个平台只查一次。 */
export const resolveArtistFilterSongs = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  cookie: MusicCookieInput | undefined,
  filters: SongAutoFilters,
  playlistPlatforms?: ReadonlySet<MusicPlatform>
): Promise<SongSearchResult[]> => {
  const provider = ctx.options.musicProvider;
  const getArtistSongs = provider.getArtistSongs?.bind(provider);
  if (!getArtistSongs) return [];
  const searchArtists = provider.searchArtists?.bind(provider);
  const options = musicSearchOptions(ctx, room);
  const requests = filters.artists.flatMap((artist) => {
    const origin = songPlatformOf(artist.id);
    const platforms = playlistPlatforms ? [...playlistPlatforms] : [origin];
    return platforms.map((platform) => ({ artist, origin, platform }));
  });
  const songs = await readFilterBatches(requests, async ({ artist, origin, platform }) => {
    if (platform === origin) return onMusicPlatform(platform, getArtistSongs(artist.id, cookie));
    if (!searchArtists) return [];
    // 聚合检索按名字去重，必须让目标平台优先，否则同名条目会被原平台挤掉。
    const matches = await searchArtists(artist.name, 10, cookie, {
      ...options,
      platformPreference: [platform, origin],
    });
    const match = matches.find(
      (candidate) =>
        candidate.id.startsWith(`${platform}:`) &&
        normalizeSongText(candidate.name) === normalizeSongText(artist.name)
    );
    return match ? onMusicPlatform(platform, getArtistSongs(match.id, cookie)) : [];
  });
  return songs.flat();
};

/** 歌单与歌手分属不同平台且交集为空时，给出可操作的原因，而不是泛化的「没有符合条件的歌曲」。 */
export const assertAutomaticFilterMatch = (
  filters: SongAutoFilters,
  candidateCount: number
): void => {
  if (candidateCount > 0 || !filters.playlists.length || !filters.artists.length) return;
  const samePlatform = filters.artists.some((artist) =>
    filters.playlists.some((playlist) => songPlatformOf(playlist.id) === songPlatformOf(artist.id))
  );
  if (samePlatform) return;
  throw new AppError("AUTO_NO_MATCH", "所选歌单与歌手分属不同音源平台，未找到匹配歌曲，请更换筛选");
};

/** 必须逐张核对，合并后的总数既可能掩盖缺页，也可能因重复歌曲而偏少。 */
const assertCompleteExclusion = (info: SongPlaylistInfo, count: number) => {
  if (count < info.songCount) {
    throw new AppError(
      "INVALID_PLAYLIST",
      `屏蔽歌单「${info.name || info.id}」未能完整读取，请稍后重试或更换歌单`
    );
  }
};

/** 两组共用一轮读取。同一歌单可同时作为来源和屏蔽，取交集前仍须保留其来源语义。 */
const readAutomaticPlaylists = async (
  ctx: SonGuessrContext,
  filters: SongAutoFilters,
  cookie: MusicCookieInput | undefined
) => {
  const sourceIds = new Set(filters.playlists.map((playlist) => playlist.id));
  if (!sourceIds.size && !filters.artists.length) sourceIds.add(DEFAULT_AUTO_PLAYLIST_ID);
  const excludedIds = new Set(filters.excludedPlaylists.map((playlist) => playlist.id));
  const ids = [...new Set([...sourceIds, ...excludedIds])];
  const candidates = new Map<string, SongSearchResult>();
  const excluded: SongSearchResult[][] = [];
  const platforms = new Set<MusicPlatform>();
  if (!ids.length) return { candidates, excluded, platforms };
  const provider = ctx.options.musicProvider;
  const read = provider.getPlaylistSongs?.bind(provider);
  if (!read) {
    throw new AppError("MUSIC_API_UNAVAILABLE", "当前音乐 API 不支持自动题库");
  }
  const playlists = await readFilterBatches(ids, async (id) => {
    const { info, songs } = await onMusicPlatform(songPlatformOf(id), read(id, cookie));
    if (excludedIds.has(id)) assertCompleteExclusion(info, songs.length);
    return { id, songs };
  });
  for (const { id, songs } of playlists) {
    if (excludedIds.has(id)) excluded.push(songs);
    if (!sourceIds.has(id)) continue;
    for (const song of songs) {
      candidates.set(song.id, song);
      platforms.add(songPlatformOf(song.id));
    }
  }
  return { candidates, excluded, platforms };
};

const removeExcludedSongs = (
  candidates: Map<string, SongSearchResult>,
  excluded: SongSearchResult[][]
) => {
  const ids = new Set<string>();
  const works = new Set<string>();
  for (const playlist of excluded) {
    for (const song of playlist) {
      ids.add(song.id);
      for (const source of song.sources ?? []) ids.add(source);
      works.add(songWorkKey(song));
    }
  }
  for (const [id, song] of candidates) {
    if (
      ids.has(id) ||
      song.sources?.some((source) => ids.has(source)) ||
      works.has(songWorkKey(song))
    ) {
      candidates.delete(id);
    }
  }
  if (!candidates.size)
    throw new AppError("AUTO_NO_MATCH", "屏蔽歌单已排除全部候选歌曲，请调整筛选条件");
};

export const collectAutomaticCandidates = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  cookie: MusicCookieInput | undefined
): Promise<SongSearchResult[]> => {
  const filters = room.settings.autoFilters;
  assertAutomaticFiltersSupported(ctx, room, filters);
  const {
    candidates: pool,
    excluded,
    platforms,
  } = await readAutomaticPlaylists(ctx, filters, cookie);
  if (filters.artists.length > 0) {
    const hasPlaylists = filters.playlists.length > 0;
    const songs = await resolveArtistFilterSongs(
      ctx,
      room,
      cookie,
      filters,
      hasPlaylists ? platforms : undefined
    );
    if (hasPlaylists) {
      const ids = new Set(songs.map((song) => song.id));
      for (const id of pool.keys()) if (!ids.has(id)) pool.delete(id);
    } else {
      for (const song of songs) pool.set(song.id, song);
    }
  }
  assertAutomaticFilterMatch(filters, pool.size);
  if (excluded.length && pool.size) removeExcludedSongs(pool, excluded);
  return filterByPopularity(ctx, [...pool.values()], filters.minPopularity, cookie);
};

const filterByPopularity = async (
  ctx: SonGuessrContext,
  candidates: SongSearchResult[],
  minPopularity: number,
  cookie: MusicCookieInput | undefined
): Promise<SongSearchResult[]> => {
  if (minPopularity === 0) return candidates;
  const provider = ctx.options.musicProvider;
  // QQ 已没有热度来源，聚合层对它直接回空；缺热度不是「不热门」，不能判成零而落选，
  // 也不必为它回源。
  const exempt = candidates.filter(hasNoPopularitySource);
  const lookupCandidates = candidates.filter((song) => !hasNoPopularitySource(song));
  const knownMatches = lookupCandidates.filter(
    (song) => song.popularity !== undefined && song.popularity >= minPopularity
  );
  if (knownMatches.length > 0) return [...knownMatches, ...exempt];

  const getPopularity = provider.getSongPopularity?.bind(provider);
  if (!getPopularity) {
    return exempt;
  }

  // 大歌单不能逐首回源查询热度。随机抽取有限候选，缓存命中仍可复用，
  // 冷缓存下单轮最多发起固定数量的上游请求，避免限流恢复后继续堆积。
  const lookupPool = [...lookupCandidates];
  const sampled: SongSearchResult[] = [];
  while (lookupPool.length > 0 && sampled.length < AUTO_POPULARITY_LOOKUP_LIMIT) {
    sampled.push(lookupPool.splice(ctx.random.nextInt(lookupPool.length), 1)[0]);
  }

  const enriched = await readFilterBatches(
    sampled,
    async (song) => ({
      ...song,
      popularity:
        (await onMusicPlatform(songPlatformOf(song.id), getPopularity(song.id, cookie))) ??
        song.popularity,
    }),
    4
  );
  return [...enriched.filter((song) => (song.popularity ?? 0) >= minPopularity), ...exempt];
};
