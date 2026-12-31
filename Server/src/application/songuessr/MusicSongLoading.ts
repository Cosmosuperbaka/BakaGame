import { AppError } from "../../domain/Errors";
import type { SongDetails } from "../../shared/Index";
import type { MusicProvider } from "../../infrastructure/music/MusicProvider";
import type { SonGuessrRoomRecord, SonGuessrRoundRecord } from "./Records";
import type { SonGuessrContext } from "./Context";
import { raceWithTimeout } from "../../infrastructure/RaceTimeout";
import { hasAvailablePoolAccount, withPlatformAccount, withSongAccount } from "./MusicPool";

/** 出题与刷新播放地址时的取曲：候选音源按房内账号排序，每个候选各自租号。 */

/**
 * 候选音源排序：本房有可用账号的平台排在前面，其余保持原相对顺序。
 *
 * 只有 QQ 账号的房间，网易云一侧是匿名出口；匿名出口共用一条分钟级限流线，
 * 一旦被限流玩家会反复看到「操作频繁」。有 QQ 账号时先走 QQ 候选，匿名网易云只做兜底，
 * 而不是反过来先撞限流再回退。
 */
export const prioritizeCandidatesByRoomAccounts = (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  candidateIds: readonly string[]
): string[] => {
  const rank = (id: string) =>
    hasAvailablePoolAccount(ctx, room, id.startsWith("qq:") ? "qq" : "netease") ? 0 : 1;
  return candidateIds
    .map((id, index) => ({ id, index, rank: rank(id) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((item) => item.id);
};

/**
 * 按「主选 + 检索时给出的备用音源」取完整歌曲。
 *
 * 每个候选按自己的平台租号，只有 QQ 候选才可能要求会员号。已知候选全部失败后，
 * 才回落到聚合器原来的「按歌名+歌手跨平台搜索」兜底；客户端没带备用源时保持
 * 改造前的单次调用，不额外多打一次主源。
 */
export const loadSongWithSources = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  songId: string,
  sources?: readonly string[],
  requiresVip?: boolean
): Promise<{ song: SongDetails; alternateSongIds: string[] }> => {
  const candidates = prioritizeCandidatesByRoomAccounts(ctx, room, [songId, ...(sources ?? [])])
    .filter((id, index, list) => list.indexOf(id) === index)
    .slice(0, 6);
  const requireVipFor = (candidateId: string) =>
    requiresVip === true && candidateId.startsWith("qq:");

  if (candidates.length === 1) {
    const song = await withSongAccount(
      ctx,
      room,
      songId,
      (cookie) => ctx.options.musicProvider.getSong(songId, cookie),
      { requireVip: requireVipFor(songId) }
    );
    return { song, alternateSongIds: [] };
  }

  for (const candidateId of candidates) {
    try {
      const song = await withSongAccount(
        ctx,
        room,
        candidateId,
        (cookie) =>
          ctx.options.musicProvider.getSong(candidateId, cookie, { allowFailover: false }),
        { requireVip: requireVipFor(candidateId) }
      );
      return {
        song,
        alternateSongIds: candidates.filter((id) => id !== candidateId),
      };
    } catch {
      // 换下一个已知候选；单平台失效或限流不该直接判整首不可用。
    }
  }

  // 已知候选都放不出来时，保留原有的跨平台按歌名兜底。
  const song = await withSongAccount(
    ctx,
    room,
    songId,
    (cookie) => ctx.options.musicProvider.getSong(songId, cookie),
    { requireVip: requireVipFor(songId) }
  );
  return { song, alternateSongIds: candidates.filter((id) => id !== songId) };
};

// 票据与上游播放地址归回合所有。同一批播放器同时报错时只回源一次，失败不缓存。
const audioRefreshes = new WeakMap<SonGuessrRoundRecord, Promise<string>>();
const recoveredRounds = new WeakSet<SonGuessrRoundRecord>();

/** 换线优先于重连预刷。正在换线或已换过的回合，后续过期仍由播放器主动报错刷新。 */
export const keepRecoveredAudio = (round: SonGuessrRoundRecord) =>
  audioRefreshes.has(round) || recoveredRounds.has(round);

export const refreshRoundAudio = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  round: SonGuessrRoundRecord,
  refresh: NonNullable<MusicProvider["refreshSongAudio"]>
): Promise<string> => {
  const pending = audioRefreshes.get(round);
  if (pending) return pending;
  const request = loadFreshAudio(ctx, room, round, refresh);
  audioRefreshes.set(round, request);
  try {
    const url = await request;
    if (url !== round.song.audioUrl) recoveredRounds.add(round);
    return url;
  } finally {
    audioRefreshes.delete(round);
  }
};

// 一首歌只补查一次其他平台，避免点击重试、多人报错把检索放大。
const changedAudioHost = new WeakSet<SonGuessrRoundRecord>();
const searchedAlternate = new WeakSet<SonGuessrRoundRecord>();
const ALTERNATE_WAIT_MS = 2_500;

async function findAlternateRecording(
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  round: SonGuessrRoundRecord,
  failedHost: string | undefined
): Promise<string | undefined> {
  const provider = ctx.options.musicProvider;
  const find = provider.findAlternateAudio?.bind(provider);
  if (!find || searchedAlternate.has(round) || room.currentRound !== round) return;
  searchedAlternate.add(round);
  const { id, title, artist, durationMs } = round.song;
  const target = id.startsWith("qq:") ? "netease" : "qq";
  const task = withPlatformAccount(ctx, room, target, (cookie) =>
    find(id, { title, artist, durationMs }, cookie ? { [target]: cookie } : undefined)
  );
  // 上游慢或没有可信的同录音时，已刷新的原地址仍可用于处理签名过期。
  const url = await raceWithTimeout(task, ALTERNATE_WAIT_MS, () => undefined).catch(
    () => undefined
  );
  const parsed = url && URL.parse(url);
  return parsed && parsed.protocol === "https:" && parsed.host !== failedHost ? url : undefined;
}

/** 已知线路优先。换节点仍报错或只换了签名时，用同录音检索补足歌单没有备用编号的情形。 */
const loadFreshAudio = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  round: SonGuessrRoundRecord,
  refresh: NonNullable<MusicProvider["refreshSongAudio"]>
): Promise<string> => {
  const candidateIds = prioritizeCandidatesByRoomAccounts(ctx, room, [
    round.song.id,
    ...(round.alternateSongIds ?? []),
  ]).filter((id, index, list) => list.indexOf(id) === index);
  let lastError: unknown;
  const failedHost = URL.parse(round.song.audioUrl)?.host;
  let sameHost: string | undefined;
  let otherHost: string | undefined;
  for (const candidateId of candidateIds) {
    try {
      const url = await withSongAccount(
        ctx,
        room,
        candidateId,
        (cookie) => refresh(candidateId, cookie, failedHost),
        {
          requireVip:
            candidateId === round.song.id &&
            candidateId.startsWith("qq:") &&
            round.song.requiresVip === true,
        }
      );
      // 更新签名能解决过期，解决不了听众到该主机的网络故障。有其他线路时优先换线路。
      if (URL.parse(url)?.host !== failedHost) {
        // 已知多条同曲线路时，直接用不同的节点，不重复检索已有的备用平台。
        if (candidateIds.length > 1) return url;
        if (!changedAudioHost.has(round)) {
          changedAudioHost.add(round);
          return url;
        }
        otherHost ??= url;
        continue;
      }
      if (!sameHost || sameHost === round.song.audioUrl) sameHost = url;
    } catch (error) {
      lastError = error;
    }
  }
  const fresh = otherHost ?? sameHost;
  if (fresh) return (await findAlternateRecording(ctx, room, round, failedHost)) ?? fresh;
  throw lastError instanceof Error
    ? lastError
    : new AppError("SONG_UNAVAILABLE", "无法刷新播放地址");
};
