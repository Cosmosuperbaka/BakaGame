import { TEST_ROOM_ID } from "@/config/Constants";
import { sessionStore } from "@/lib/SafeStorage";
import { CEE_SESSION_PREFIX } from "@/lib/Storage";
import type { CEEPhase, CEEPlayer, CEERoomSnapshot, CEESource } from "@bakagame/shared";

/**
 * 统一房号目录保证同一时刻一个 4 位号只属于一个房间（增强房或原版房），
 * 因此会话凭据只按房号存储；上游来源与配置标识都由服务端会话表判定。
 */
export function normalizeCEERoomId(roomId: string): string {
  const trimmed = roomId.trim();
  return trimmed.toLowerCase() === TEST_ROOM_ID.toLowerCase() ? TEST_ROOM_ID : trimmed;
}

const sessionKey = (roomId: string) =>
  `${CEE_SESSION_PREFIX}${encodeURIComponent(normalizeCEERoomId(roomId))}`;
export function readCEESession(roomId: string): string | null {
  return sessionStore.get(sessionKey(roomId));
}

/** 标签页存储不可用时仍允许本次连接游玩，只是刷新后接不回座位。 */
export function writeCEESession(roomId: string, token: string) {
  sessionStore.set(sessionKey(roomId), token);
}

export function removeCEESession(roomId: string) {
  sessionStore.remove(sessionKey(roomId));
}

export const ceeRoomPath = (roomId: string) =>
  `/cee/room/${encodeURIComponent(normalizeCEERoomId(roomId))}`;

export const CEE_SOURCE_LABELS: Record<CEESource, string> = {
  native: "增强房",
  original: "原版房",
};

/**
 * 顶栏显示的局数。两种来源的 `roundNumber` 都在进入猜测时才递增，
 * 选出题人、准备与出题阶段属于即将开始的下一局；其余阶段显示最近开始的一局，0 表示尚未开局。
 */
export function ceeDisplayRound(phase: CEEPhase, roundNumber: number): number {
  return phase === "choosingSetter" || phase === "preparing" || phase === "answering"
    ? roundNumber + 1
    : roundNumber;
}

/**
 * 随机出题时开局要等谁准备。增强房只等房主以外的正式玩家；原版房的上游连旁观者和局中加入的人也要等，只放过掉线的人。
 * 会挡住开局的人都得有准备按钮，所以两处按钮与进度都以这份名单为准。
 */
export function ceeStartWaitsFor(
  snapshot: Pick<CEERoomSnapshot, "source" | "players" | "hostPlayerId">
): CEEPlayer[] {
  return snapshot.players.filter(
    (player) =>
      player.id !== snapshot.hostPlayerId &&
      (snapshot.source === "original" ? player.online : player.membership === "active")
  );
}

/** 原版兼容房不能单人开局：房主之外至少要有一名在线玩家。 */
export function ceeOriginalSoloBlocked(
  snapshot: Pick<CEERoomSnapshot, "source" | "players" | "hostPlayerId">
): boolean {
  return snapshot.source === "original" && ceeStartWaitsFor(snapshot).length === 0;
}

/**
 * 顶栏视角徽章，口径与玩家栏一致：出题人看得到答案，旁观者不参与本局。
 * 出题人在出题阶段状态仍是 `waiting`，只能按 `setterPlayerId` 判定且优先；其队友、中途加入者本局记为 `observing`。
 * 等待与选出题人阶段还没开局，玩家栏只显示准备状态，残留的出题人与观战标记不作数，只看旁观分组。
 */
export function ceePerspective(
  snapshot: Pick<CEERoomSnapshot, "phase" | "players" | "setterPlayerId">,
  playerId: string
): "setter" | "observer" | null {
  const me = snapshot.players.find((player) => player.id === playerId);
  if (!me) return null;
  const inRound = snapshot.phase !== "waiting" && snapshot.phase !== "choosingSetter";
  if (inRound && snapshot.setterPlayerId === me.id) return "setter";
  return me.membership === "spectator" || (inRound && me.status === "observing")
    ? "observer"
    : null;
}
