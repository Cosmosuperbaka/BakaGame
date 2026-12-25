import { AppError } from "../domain/Errors";
import { describeError, type EventLogger } from "../infrastructure/EventLogger";
import type { AggregatedMusicProvider } from "../infrastructure/music/AggregatedMusicProvider";
import { musicIpScope } from "../infrastructure/music/MusicIpScope";
import type { MusicCookieInput } from "../infrastructure/music/MusicProvider";
import { SlidingWindowRateLimiter } from "../infrastructure/RateLimiter";
import type { SongReplayAudio, SongReplayRound } from "../shared/Index";
import type { RecordedSong } from "./GameReplay";
import { MUSIC_RATE_LIMIT_PER_CONNECTION, MUSIC_RATE_LIMIT_WINDOW_MS } from "./songuessr/Records";

export interface ReplaySongsOptions {
  source: Pick<AggregatedMusicProvider, "getSongAudio" | "getSongChorus" | "getSongMetadata">;
  animeCover: (subjectId: string) => Promise<string | undefined>;
  /** 本人登录过的音乐账号；一个都没有时匿名取。 */
  cookiesOf: (userId: string) => Promise<MusicCookieInput>;
  logger: EventLogger;
  /** 等封面的上限；缺省取生产值，测试注入小值避免真实等待。 */
  coverWaitMs?: number;
}

/** 封面只是锦上添花，音源慢的时候不让整个回合等它。 */
const COVER_WAIT_MS = 2_000;

const createLimiter = () =>
  new SlidingWindowRateLimiter({
    windowMs: MUSIC_RATE_LIMIT_WINDOW_MS,
    maxRequests: MUSIC_RATE_LIMIT_PER_CONNECTION,
  });

/**
 * 回放里放的歌。播放地址会过期，也不该落库，记录里只有歌曲编号，每次向音源现取；
 * 只把地址交给浏览器，音频不经过服务端。
 */
export class ReplaySongs {
  /** 与房间里每条连接同一份额度：听回放用不完，反复刷接口的到此为止。 */
  private readonly limiter = createLimiter();
  /** 查封面另计，翻看旧回放不占听歌的额度。 */
  private readonly coverLimiter = createLimiter();

  constructor(private readonly options: ReplaySongsOptions) {}

  async open(userId: string, song: RecordedSong, fresh: boolean): Promise<SongReplayAudio> {
    const { source, cookiesOf, logger } = this.options;
    if (!this.limiter.allow(userId))
      throw new AppError("RATE_LIMITED", "换得太快了，稍等一会儿再听");
    const cookies = await cookiesOf(userId);
    // 匿名请求按人分出口与配额，作用域要罩住整条取歌链路。
    return musicIpScope.run(`player:${userId}`, async () => {
      try {
        const [url, chorus] = await Promise.all([
          source.getSongAudio(song.id, cookies, { fresh, hint: song }),
          // 早先的记录没存放了哪一段，副歌要现查；查不到就从头放，不耽误出声。
          song.clip ? song.chorus : source.getSongChorus(song.id, cookies).catch(() => null),
        ]);
        return { url, clip: song.clip, chorus: chorus ?? null };
      } catch (error) {
        logger.warn("回放取歌失败", { songId: song.id, ...describeError(error) });
        throw new AppError("SONG_UNAVAILABLE", "这首歌现在放不出来");
      }
    });
  }

  /** 早先的记录只有编号、没存封面：现查补上。查不到、查得慢或额度用完就空着，回合照看。 */
  async withCovers(
    userId: string,
    round: SongReplayRound,
    ids: { song?: string; anime?: string }
  ): Promise<SongReplayRound> {
    const { source, animeCover, cookiesOf } = this.options;
    const { song, anime } = round;
    const songId = song && !song.pictureUrl ? ids.song : undefined;
    const animeId = anime && !anime.imageUrl ? ids.anime : undefined;
    if ((!songId && !animeId) || !this.coverLimiter.allow(userId)) return round;
    const [pictureUrl, imageUrl] = await Promise.all([
      songId &&
        this.cover(async () => {
          const cookies = await cookiesOf(userId);
          const details = await musicIpScope.run(`player:${userId}`, () =>
            source.getSongMetadata(songId, cookies)
          );
          return details.pictureUrl;
        }),
      animeId && this.cover(() => animeCover(animeId)),
    ]);
    return {
      ...round,
      song: song && { ...song, pictureUrl: song.pictureUrl ?? (pictureUrl || undefined) },
      anime: anime && { ...anime, imageUrl: anime.imageUrl ?? (imageUrl || undefined) },
    };
  }

  private async cover(find: () => Promise<string | undefined>): Promise<string | undefined> {
    const { logger, coverWaitMs = COVER_WAIT_MS } = this.options;
    const late = Promise.withResolvers<undefined>();
    const timer = setTimeout(late.resolve, coverWaitMs, undefined);
    try {
      return await Promise.race([find(), late.promise]);
    } catch (error) {
      logger.warn("回放取封面失败", describeError(error));
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }
}
