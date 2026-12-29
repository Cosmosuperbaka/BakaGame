import { ORPCError } from "@orpc/client";
import type { GameReplay } from "@bakagame/shared";
import type { MatchReplay } from "@/components/replay/MatchReplay";
import { loadReplayKit, type ReplayKit } from "@/components/replay/ReplayKits";
import { HTTP_JSON_TIMEOUT_MS } from "@/config/Constants";
import { api } from "@/lib/Api";
import { loadChunk } from "@/lib/ChunkRecovery";

/** 打开一份回放要的三样：概览、这款游戏的舞台，以及放映本身。都齐了再开场，中途不闪占位。 */
export interface OpenedReplay {
  replay: GameReplay;
  kit: ReplayKit;
  Theater: typeof MatchReplay;
}

const ROOM_OPEN_CODES = new Set([
  "ROOM_NOT_CLOSED",
  "ROOM_STILL_OPEN",
  "REPLAY_NOT_READY",
  "REPLAY_ROOM_OPEN",
]);

/** 房间尚未关闭：服务端用 409（或对应业务码）告知参与者暂时还不能看回放。 */
export const isReplayRoomOpen = (cause: unknown): boolean =>
  cause instanceof ORPCError && (cause.status === 409 || ROOM_OPEN_CODES.has(cause.code));

/** 没有这份记录、不是本人参加过的，或房间未关闭时服务端统一按不存在答复。 */
export const isReplayMissing = (cause: unknown): boolean =>
  cause instanceof ORPCError && (cause.status === 404 || cause.status === 400);

export const isSignedOut = (cause: unknown): boolean =>
  cause instanceof ORPCError && cause.status === 401;

const readReplay = (id: string, signal: AbortSignal) =>
  api.replays.get(
    { id },
    { signal: AbortSignal.any([signal, AbortSignal.timeout(HTTP_JSON_TIMEOUT_MS)]) }
  );

const loadTheater = () => loadChunk(() => import("@/components/replay/MatchReplay"));

export async function openReplay(id: string, signal: AbortSignal): Promise<OpenedReplay> {
  const [replay, { MatchReplay: Theater }] = await Promise.all([
    readReplay(id, signal),
    loadTheater(),
  ]);
  return { replay, Theater, kit: await loadReplayKit(replay.game) };
}
