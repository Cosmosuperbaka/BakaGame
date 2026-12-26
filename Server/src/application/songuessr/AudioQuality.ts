import { AppError } from "../../domain/Errors";
import type { SongAudioVariant } from "../../infrastructure/music/AudioQuality";
import type {
  SonGuessrAudioQualityAck,
  SonGuessrPayload,
  SongAudioQuality,
} from "../../shared/Index";
import { songAudioCandidates } from "../../shared/SonGuessrValues";
import { audioTicketUrl } from "./AudioTicket";
import type { SonGuessrContext } from "./Context";
import { withSongAccount } from "./MusicPool";
import type { SonGuessrRoomRecord, SonGuessrRoundRecord } from "./Records";
import type { SongCommandAt } from "./RoomAccess";

/**
 * 玩家自选的播放音质。
 *
 * 装题时服务端只取一档默认地址（公共快照里的站内地址跳转到它）；玩家选了别的档，客户端
 * 用本回合号来要这一档，服务端回一条带 `q` 参数的站内地址。音质是每个人自己的事：
 * 不改公共快照与私有态，也不影响别人听到的那一档。
 *
 * 取到的各档挂在回合对象上（WeakMap）：回合换了自然作废，不进房间记录也不随快照落盘
 * （上游地址会过期，恢复后客户端重新要）。同一档在一个回合里只向上游取一次、全房共用，
 * 拿不到也记下，本回合不再为它打上游。
 */
interface RoundAudioVariants {
  /** 请求过的档位，包括缺档和被上游降档的请求。瞬态错误不在这里记。 */
  readonly attempted: Set<SongAudioQuality>;
  /** 同一档的并发请求合并成一次上游调用。 */
  readonly inFlight: Map<SongAudioQuality, Promise<void>>;
  /**
   * 按实际档位记：站内地址按它跳转（请求无损、实际拿到极高时，跳转键是极高）；
   * 之后有人直接要这一档也直接复用，不再打上游。
   */
  readonly byActual: Map<SongAudioQuality, SongAudioVariant>;
}

const roundVariants = new WeakMap<SonGuessrRoundRecord, RoundAudioVariants>();

const variantsOf = (round: SonGuessrRoundRecord): RoundAudioVariants => {
  let variants = roundVariants.get(round);
  if (!variants) {
    variants = { attempted: new Set(), inFlight: new Map(), byActual: new Map() };
    roundVariants.set(round, variants);
  }
  return variants;
};

/** 站内播放地址跳转用：本回合某一档的上游地址，没取过就是 undefined，由调用方回到默认地址。 */
export const roundAudioVariantUrl = (
  round: SonGuessrRoundRecord,
  quality: SongAudioQuality
): string | undefined => roundVariants.get(round)?.byActual.get(quality)?.url;

/** 回合的站内播放地址加上档位参数。档位只是跳转选择，凭据仍是票据本身。 */
const variantTicketUrl = (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  round: SonGuessrRoundRecord,
  quality: SongAudioQuality
) => `${audioTicketUrl(ctx.options.publicBaseUrl, room.id, round)}?q=${quality}`;

const loadVariant = async (
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  round: SonGuessrRoundRecord,
  quality: SongAudioQuality
): Promise<void> => {
  const provider = ctx.options.musicProvider;
  const load = provider.getSongAudioVariant?.bind(provider);
  if (!load) return;
  const variants = variantsOf(round);
  const songId = round.song.id;
  try {
    const variant = await withSongAccount(
      ctx,
      room,
      songId,
      (cookie) => load(songId, quality, cookie),
      {
        requireVip: songId.startsWith("qq:") && round.song.requiresVip === true,
        preferHigherTier: true,
      }
    );
    variants.byActual.set(variant.quality, variant);
  } catch (error) {
    // 限流、超时等瞬态错误不代表曲目缺档，也不能让一次失败触发整条链的重试。
    if (!(error instanceof AppError && error.code === "SONG_UNAVAILABLE")) throw error;
  }
  variants.attempted.add(quality);
};

/** 同一回合按文件复用在途请求，发起方才占用一次换档额度。 */
function ensureVariant(
  ctx: SonGuessrContext,
  room: SonGuessrRoomRecord,
  round: SonGuessrRoundRecord,
  candidate: SongAudioQuality,
  charge: () => void
) {
  const variants = variantsOf(round);
  if (variants.byActual.has(candidate) || variants.attempted.has(candidate)) return;
  const pending = variants.inFlight.get(candidate);
  if (pending) return pending;
  charge();
  const task = loadVariant(ctx, room, round, candidate).finally(() => {
    variants.inFlight.delete(candidate);
  });
  variants.inFlight.set(candidate, task);
  return task;
}

export async function audioQuality(
  ctx: SonGuessrContext,
  { room, connection }: SongCommandAt,
  { roundNumber, quality, exclude }: SonGuessrPayload<"song.game.audioQuality">
): Promise<SonGuessrAudioQualityAck> {
  const round = room.currentRound;
  if (
    !round ||
    round.number !== roundNumber ||
    (room.phase !== "playing" && room.phase !== "roundResult")
  ) {
    return { ignored: true };
  }
  if (!ctx.options.musicProvider.getSongAudioVariant) return { unavailable: true };

  const variants = variantsOf(round);
  let charged = false;
  const charge = () => {
    if (charged) return;
    if (!ctx.musicLimiter.allow(connection.id, ctx.now())) {
      throw new AppError("RATE_LIMITED", "音乐请求过于频繁，请稍后再试");
    }
    charged = true;
  };
  for (const candidate of songAudioCandidates(quality)) {
    if (exclude?.includes(candidate)) continue;
    const task = ensureVariant(ctx, room, round, candidate, charge);
    if (task) await task;
    if (room.currentRound !== round) return { ignored: true };

    // 上游可能直接给一档很低的普通音质。先存好它，排在它前面的空间制式和中间档仍要试。
    const variant = variants.byActual.get(candidate);
    if (variant) {
      return {
        quality: variant.quality,
        audioUrl: variantTicketUrl(ctx, room, round, variant.quality),
        ...(variant.format ? { format: variant.format } : {}),
      };
    }
  }
  return { unavailable: true };
}
