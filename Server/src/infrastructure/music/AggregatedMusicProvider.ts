import { AppError } from "../../domain/Errors";
import { describeError, type EventLogger } from "../EventLogger";
import { parseSongUrn, withSongUrns, withUrn } from "./MusicUrn";
import { resolvePlatformCookie } from "./MusicCookieResolver";
import { canSubstituteRecording } from "./RecordingMatch";
import { raceWithTimeout } from "../RaceTimeout";
import {
  aggregateAndDeduplicateSongs,
  markSongPlayability,
  normalizeComparableText,
  mergeSearchLists,
  type SongPlayabilityContext,
} from "./MusicDeduplicator";
import type {
  MusicCookieInput,
  MusicLoginSession,
  MusicPlatform,
  MusicProvider,
  MusicQrLogin,
  MusicQrLoginCheck,
  MusicSearchOptions,
  SongFailoverHint,
} from "./MusicProvider";
import type { SongAudioVariant } from "./AudioQuality";
import type {
  SongAlbumSearchResult,
  SongArtistSearchResult,
  SongAudioQuality,
  SongChorus,
  SongDetails,
  SongPlaylistInfo,
  SongSearchResult,
} from "../../shared/SonGuessr";

export interface AggregatedMusicProviderOptions {
  neteaseProvider: MusicProvider;
  qqProvider: MusicProvider;
  logger?: EventLogger;
  /**
   * 无 QQ 账号时是否允许匿名检索 QQ。匿名只能播免费曲（`pay_play=0`），
   * 且上游会对连续检索限流，因此这里默认开启但由运行期设置随时可关。
   * 传函数是为了让 T3 设置改动在下一个请求就生效。
   */
  allowAnonymousQqSearch?: boolean | (() => boolean);
  /** 单源搜索等待上限：慢的一侧超时后按单音源降级，不拖住另一侧结果。 */
  searchTimeoutMs?: { netease?: number; qq?: number };
}

const DEFAULT_SEARCH_TIMEOUT_MS = { netease: 8000, qq: 6000 };

/** 日志里的平台称呼（QQ 音乐沿用既有写法，不带空格）。 */
const PLATFORM_LABEL: Record<MusicPlatform, string> = { netease: "网易云", qq: "QQ音乐" };

const resolveSwitch = (value: boolean | (() => boolean) | undefined, fallback: boolean): boolean =>
  typeof value === "function" ? value() : (value ?? fallback);

/** 给单源搜索加等待上限：慢的一侧超时后按单音源降级，不拖住另一侧结果。 */
const withSearchTimeout = <T>(task: Promise<T>, timeoutMs: number, source: string): Promise<T> =>
  raceWithTimeout(task, timeoutMs, () => {
    throw new AppError("MUSIC_API_TIMEOUT", `${source}搜索超时`);
  });

export class AggregatedMusicProvider implements MusicProvider {
  private readonly neteaseProvider: MusicProvider;
  private readonly qqProvider: MusicProvider;
  private readonly logger?: EventLogger;
  private readonly allowAnonymousQqSearch?: boolean | (() => boolean);
  private readonly searchTimeoutMs: { netease: number; qq: number };

  constructor(options: AggregatedMusicProviderOptions) {
    this.neteaseProvider = options.neteaseProvider;
    this.qqProvider = options.qqProvider;
    this.logger = options.logger;
    this.allowAnonymousQqSearch = options.allowAnonymousQqSearch;
    this.searchTimeoutMs = {
      netease: options.searchTimeoutMs?.netease ?? DEFAULT_SEARCH_TIMEOUT_MS.netease,
      qq: options.searchTimeoutMs?.qq ?? DEFAULT_SEARCH_TIMEOUT_MS.qq,
    };
  }

  private anonymousQqAllowed(): boolean {
    return resolveSwitch(this.allowAnonymousQqSearch, true);
  }

  private providerFor(platform: MusicPlatform): MusicProvider {
    return platform === "qq" ? this.qqProvider : this.neteaseProvider;
  }

  /** 把单侧检索结果整理成带统一 URN 与上游名次的候选；该侧失败时按单音源降级并告警。 */
  private settleSearchSide(
    settled: PromiseSettledResult<SongSearchResult[]>,
    platform: MusicPlatform,
    failureLog: string,
    keyword: string,
    playability: SongPlayabilityContext
  ): (SongSearchResult & { upstreamRank?: number })[] {
    if (settled.status === "rejected") {
      this.logger?.warn?.(failureLog, { keyword, ...describeError(settled.reason) });
      return [];
    }
    return settled.value.map((s, index) => ({
      ...withSongUrns(platform, markSongPlayability(s, playability)),
      upstreamRank: index,
    }));
  }

  /** 子 provider 返回的歌曲条目补统一 URN 前缀（含翻唱指向的原曲 ID）。 */
  private withPlatformIds<T extends { id: string; originSongId?: string }>(
    platform: MusicPlatform,
    items: T[]
  ): T[] {
    return items.map((item) => withSongUrns(platform, item));
  }

  async search(
    keyword: string,
    limit = 20,
    cookie?: MusicCookieInput,
    options: MusicSearchOptions = {}
  ): Promise<SongSearchResult[]> {
    const normalized = keyword.trim();
    if (!normalized) return [];

    const neteaseCookie = resolvePlatformCookie(cookie, "netease");
    const qqCookie = resolvePlatformCookie(cookie, "qq");

    // 网易云检索不需要登录态（匿名即可），结果还能走解灰兜底播放，所以恒发。
    // QQ 也接受匿名检索：免费曲（pay_play=0）能拿到 128k/m4a 直链，会员曲才需要
    // 池里有会员账号。匿名通道会被上游限流，因此由运行期设置控制，并只作为补充源。
    const qqAuthenticated = qqCookie !== undefined;
    const anonymousQqAllowed = this.anonymousQqAllowed();
    const qqAvailable = qqAuthenticated || anonymousQqAllowed;
    if (!qqAvailable) {
      this.logger?.info?.("QQ 音乐匿名补充已关闭且账号池为空，本轮跳过 QQ 音源", {
        keyword: normalized,
      });
    } else if (!qqAuthenticated) {
      this.logger?.debug?.("QQ 音乐账号池为空，本轮以匿名音源补充检索", {
        keyword: normalized,
      });
    }
    // 匿名 QQ 只代表「免费曲可播」；会员曲仍由 vipPlatforms 决定（池里有没有会员号）。
    const playability: SongPlayabilityContext = {
      availablePlatforms: qqAvailable ? ["netease", "qq"] : ["netease"],
      vipPlatforms: options.vipPlatforms,
    };

    // 双端并行检索并做单边熔断与容错保护；单源超时按该源降级。
    const [neteaseSettled, qqSettled] = await Promise.allSettled([
      withSearchTimeout(
        this.neteaseProvider.search(normalized, limit, neteaseCookie),
        this.searchTimeoutMs.netease,
        "网易云"
      ),
      qqAvailable
        ? withSearchTimeout(
            this.qqProvider.search(normalized, limit, qqCookie),
            this.searchTimeoutMs.qq,
            "QQ 音乐"
          )
        : Promise.resolve([] as SongSearchResult[]),
    ]);

    const neteaseSongs = this.settleSearchSide(
      neteaseSettled,
      "netease",
      "网易云搜索失败，降级为单音源",
      normalized,
      playability
    );
    const qqSongs = this.settleSearchSide(
      qqSettled,
      "qq",
      "QQ音乐搜索失败，降级为单音源",
      normalized,
      playability
    );

    const allCandidates = [...neteaseSongs, ...qqSongs];
    if (allCandidates.length === 0) return [];
    if (options.separateRecordings) {
      // 同一录音在两边的署名、译名和片尾出处未必齐全，先按各自的标识交错保留。
      return mergeSearchLists(
        neteaseSongs,
        qqSongs,
        (song) => song.id,
        options.platformPreference,
        limit
      );
    }

    // 执行三级指纹去重、实体合流与多维度综合打分排序
    return aggregateAndDeduplicateSongs(
      allCandidates,
      normalized,
      limit,
      playability,
      options.platformPreference
    );
  }

  async getSong(
    songId: string,
    cookie?: MusicCookieInput,
    options: { allowFailover?: boolean; hint?: SongFailoverHint } = {}
  ): Promise<SongDetails> {
    const { platform, rawId } = parseSongUrn(songId);
    try {
      const details = await this.providerFor(platform).getSong(
        rawId,
        resolvePlatformCookie(cookie, platform)
      );
      return withSongUrns(platform, details, rawId);
    } catch (error) {
      if (options.allowFailover === false) throw error;
      return this.getSongElsewhere(songId, cookie, options.hint, error);
    }
  }

  /** 按歌名+歌手在另一侧平台找同一首；找不到时照旧抛原平台的错误。 */
  private async getSongElsewhere(
    songId: string,
    cookie: MusicCookieInput | undefined,
    hint: SongFailoverHint | undefined,
    error: unknown
  ): Promise<SongDetails> {
    const { platform } = parseSongUrn(songId);
    this.logger?.warn?.(`${PLATFORM_LABEL[platform]}歌曲加载失败，尝试触发音源 Failover`, {
      songId,
      ...describeError(error),
    });
    const targetPlatform: MusicPlatform = platform === "qq" ? "netease" : "qq";
    const fallback = await this.tryFailover({
      originalSongId: songId,
      targetPlatform,
      originCookie: resolvePlatformCookie(cookie, platform),
      targetCookie: resolvePlatformCookie(cookie, targetPlatform),
      hint,
    });
    if (fallback) return fallback;
    throw error;
  }

  private async tryFailover(input: {
    originalSongId: string;
    targetPlatform: MusicPlatform;
    originCookie?: string;
    targetCookie?: string;
    hint?: SongFailoverHint;
    /** 播放刷新单独租了目标平台的账号，须让租约看到限流和登录失败。 */
    reportToLease?: boolean;
  }): Promise<SongDetails | null> {
    const { originalSongId, targetPlatform, originCookie, targetCookie, hint } = input;
    const targetProvider = this.providerFor(targetPlatform);
    // 匿名 QQ 只是检索补充源；开关关闭时不再用它做隐式 failover。
    if (targetPlatform === "qq" && !targetCookie && !this.anonymousQqAllowed()) return null;
    try {
      // 1. 优先用调用方给的曲目信息；没有才回源读原歌曲元数据
      const originMeta =
        hint?.title && hint.artist
          ? hint
          : await this.getSongMetadata(originalSongId, originCookie);
      if (!originMeta.title) return null;

      // 2. 在备选平台检索
      const candidates = await targetProvider.search(
        `${originMeta.title} ${originMeta.artist}`,
        5,
        targetCookie
      );
      if (!candidates || candidates.length === 0) return null;

      // 同时长或排在第一位都不能证明是原曲。搜索结果和最终取到的录音分别核对。
      const source = { ...originMeta, id: originalSongId };
      const bestCandidate = candidates.find((candidate) =>
        canSubstituteRecording(source, candidate)
      );
      if (!bestCandidate) return null;
      // 目标平台自己的 provider 检索返回裸标识（网易云）或带前缀的标识（QQ）：
      // 两种都要接受，返回给调用方的 id 一律补成统一 URN，否则后续刷新播放地址会解析失败。
      const rawId = bestCandidate.id.includes(":")
        ? parseSongUrn(bestCandidate.id).rawId
        : bestCandidate.id;
      const details = await targetProvider.getSong(rawId, targetCookie);
      if (!canSubstituteRecording(source, details)) return null;
      return withSongUrns(targetPlatform, details, rawId);
    } catch (error) {
      if (input.reportToLease) throw error;
      // 兜底失败不改变语义（调用方照旧抛原错误），但吞掉的错误要留痕：上游瞬态失败是信息级。
      this.logger?.info?.("音源 Failover 未能取得备用歌曲", {
        songId: originalSongId,
        targetPlatform,
        ...describeError(error),
      });
      return null;
    }
  }

  /** 只取播放地址，原平台拿不到时与 `getSong` 一样换到另一侧；`fresh` 不用缓存里的那条。 */
  async getSongAudio(
    songId: string,
    cookie?: MusicCookieInput,
    options: { fresh?: boolean; hint?: SongFailoverHint } = {}
  ): Promise<string> {
    const { platform, rawId } = parseSongUrn(songId);
    const provider = this.providerFor(platform);
    const platformCookie = resolvePlatformCookie(cookie, platform);
    try {
      if (options.fresh) return await this.refreshSongAudio(songId, cookie);
      return await (provider.getSongAudio?.(rawId, platformCookie) ??
        provider.getSong(rawId, platformCookie).then(({ audioUrl }) => audioUrl));
    } catch (error) {
      return (await this.getSongElsewhere(songId, cookie, options.hint, error)).audioUrl;
    }
  }

  /** 播放器已实测原线路不可用。只在目标平台查同一录音，不再请求原平台。 */
  async findAlternateAudio(
    songId: string,
    hint: SongFailoverHint,
    cookie?: MusicCookieInput
  ): Promise<string | undefined> {
    if (!hint.title.trim() || !hint.artist.trim()) return;
    const { platform } = parseSongUrn(songId);
    const targetPlatform = platform === "qq" ? "netease" : "qq";
    const song = await this.tryFailover({
      originalSongId: songId,
      targetPlatform,
      targetCookie: resolvePlatformCookie(cookie, targetPlatform),
      hint,
      reportToLease: true,
    });
    return song?.audioUrl;
  }

  async refreshSongAudio(
    songId: string,
    cookie?: MusicCookieInput,
    failedHost?: string
  ): Promise<string> {
    const { platform, rawId } = parseSongUrn(songId);
    const provider = this.providerFor(platform);
    const platformCookie = resolvePlatformCookie(cookie, platform);
    return (
      provider.refreshSongAudio?.(rawId, platformCookie, failedHost) ??
      (await provider.getSong(rawId, platformCookie)).audioUrl
    );
  }

  async getSongAudioVariant(
    songId: string,
    quality: SongAudioQuality,
    cookie?: MusicCookieInput
  ): Promise<SongAudioVariant> {
    const { platform, rawId } = parseSongUrn(songId);
    const provider = this.providerFor(platform);
    if (!provider.getSongAudioVariant) {
      throw new AppError("SONG_UNAVAILABLE", `${PLATFORM_LABEL[platform]}暂不支持选择音质`);
    }
    return provider.getSongAudioVariant(rawId, quality, resolvePlatformCookie(cookie, platform));
  }

  async getSongMetadata(songId: string, cookie?: MusicCookieInput): Promise<SongDetails> {
    const { platform, rawId } = parseSongUrn(songId);
    const res = await this.providerFor(platform).getSongMetadata(
      rawId,
      resolvePlatformCookie(cookie, platform)
    );
    return withSongUrns(platform, res, rawId);
  }

  async getSongPopularity(songId: string, cookie?: MusicCookieInput): Promise<number | undefined> {
    const { platform, rawId } = parseSongUrn(songId);
    return this.providerFor(platform).getSongPopularity?.(
      rawId,
      resolvePlatformCookie(cookie, platform)
    );
  }

  async getSongChorus(songId: string, cookie?: MusicCookieInput): Promise<SongChorus | undefined> {
    const { platform, rawId } = parseSongUrn(songId);
    return this.providerFor(platform).getSongChorus?.(
      rawId,
      resolvePlatformCookie(cookie, platform)
    );
  }

  async getAmllTtmlLyrics(songId: string): Promise<string | undefined> {
    const { platform, rawId } = parseSongUrn(songId);
    return this.providerFor(platform).getAmllTtmlLyrics?.(rawId);
  }

  async searchAmllTtmlLyrics(songName: string, artistName?: string): Promise<string | undefined> {
    return (
      (await this.neteaseProvider.searchAmllTtmlLyrics?.(songName, artistName)) ||
      (await this.qqProvider.searchAmllTtmlLyrics?.(songName, artistName))
    );
  }

  async getPlaylistSongs(
    playlistId: string,
    cookie?: MusicCookieInput
  ): Promise<{ info: SongPlaylistInfo; songs: SongSearchResult[] }> {
    const trimmed = playlistId.trim();
    const platform: MusicPlatform =
      trimmed.startsWith("qq:") || /y\.qq\.com/i.test(trimmed) ? "qq" : "netease";
    const prefix = `${platform}:`;
    const rawId = trimmed.startsWith(prefix) ? trimmed.slice(prefix.length) : trimmed;
    const platformCookie = resolvePlatformCookie(cookie, platform);
    if (platform === "qq" && !platformCookie && !this.anonymousQqAllowed()) {
      throw new AppError("MUSIC_LOGIN_REQUIRED", "QQ 音乐匿名音源已关闭，请登录 QQ 音乐后读取歌单");
    }
    const res = await this.providerFor(platform).getPlaylistSongs!(rawId, platformCookie);
    return {
      info: { ...res.info, id: withUrn(platform, res.info.id) },
      songs: this.withPlatformIds(platform, res.songs),
    };
  }

  async searchArtists(
    keyword: string,
    limit = 20,
    cookie?: MusicCookieInput,
    options: MusicSearchOptions = {}
  ): Promise<SongArtistSearchResult[]> {
    const neteaseCookie = resolvePlatformCookie(cookie, "netease");
    const qqCookie = resolvePlatformCookie(cookie, "qq");
    const qqSearch =
      qqCookie || this.anonymousQqAllowed()
        ? this.qqProvider.searchArtists?.(keyword, limit, qqCookie)
        : Promise.resolve([] as SongArtistSearchResult[]);
    const [netease, qq] = await Promise.allSettled([
      this.neteaseProvider.searchArtists?.(keyword, limit, neteaseCookie),
      qqSearch,
    ]);
    const list1 = this.withPlatformIds(
      "netease",
      netease.status === "fulfilled" ? netease.value || [] : []
    );
    const list2 = this.withPlatformIds("qq", qq.status === "fulfilled" ? qq.value || [] : []);
    return mergeSearchLists(
      list1,
      list2,
      (artist) => normalizeComparableText(artist.name) || artist.id,
      options.platformPreference,
      limit
    );
  }

  async getArtistSongs(artistId: string, cookie?: MusicCookieInput): Promise<SongSearchResult[]> {
    const { platform, rawId } = parseSongUrn(artistId);
    const songs = await this.providerFor(platform).getArtistSongs!(
      rawId,
      resolvePlatformCookie(cookie, platform)
    );
    return this.withPlatformIds(platform, songs);
  }

  /**
   * 专辑只来自网易云：QQ 音乐的依赖库没有专辑曲目接口，
   * 产出 QQ 专辑只会让调用方选中一张点不开的专辑。
   */
  async searchAlbums(
    keyword: string,
    limit = 10,
    cookie?: MusicCookieInput,
    options: MusicSearchOptions = {}
  ): Promise<SongAlbumSearchResult[]> {
    const neteaseCookie = resolvePlatformCookie(cookie, "netease");
    const netease = await this.neteaseProvider.searchAlbums?.(keyword, limit, neteaseCookie);
    const list = this.withPlatformIds("netease", netease ?? []);
    return mergeSearchLists(
      list,
      [],
      (album) => {
        const nameKey = normalizeComparableText(album.name);
        return nameKey ? `${nameKey}|${normalizeComparableText(album.artist ?? "")}` : album.id;
      },
      options.platformPreference,
      limit
    );
  }

  async getAlbumSongs(albumId: string, cookie?: MusicCookieInput): Promise<SongSearchResult[]> {
    const { platform, rawId } = parseSongUrn(albumId);
    if (platform === "qq") {
      // 与「歌曲不可用」同口径：猜番候选解析会按不可用候选跳过，而不是把它当全局故障。
      throw new AppError("SONG_NOT_FOUND", "QQ 音乐暂不提供专辑曲目");
    }
    const songs = await this.neteaseProvider.getAlbumSongs!(
      rawId,
      resolvePlatformCookie(cookie, platform)
    );
    return this.withPlatformIds("netease", songs);
  }

  createQrLogin(platform?: "netease" | "qq", type?: "qq" | "wx" | "mobile"): Promise<MusicQrLogin> {
    if (platform === "qq") {
      return this.qqProvider.createQrLogin!(platform, type);
    }
    return this.neteaseProvider.createQrLogin!(platform, type);
  }

  checkQrLogin(
    key: string,
    platform?: "netease" | "qq",
    type?: "qq" | "wx" | "mobile"
  ): Promise<MusicQrLoginCheck> {
    if (platform === "qq") {
      return this.qqProvider.checkQrLogin!(key, platform, type);
    }
    return this.neteaseProvider.checkQrLogin!(key, platform, type);
  }

  getLoginStatus(
    cookie: string,
    platform?: "netease" | "qq",
    options?: { forceRefresh?: boolean }
  ): Promise<MusicLoginSession> {
    if (platform === "qq") {
      return this.qqProvider.getLoginStatus!(cookie, platform, options);
    }
    return this.neteaseProvider.getLoginStatus!(cookie, platform, options);
  }
}
