import { ORPCError } from "@orpc/client";
import type { GameId, GameReplay, RoundRecordRef } from "@bakagame/shared";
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

/** 没有这份记录，或者不是本人参加过的：接口对两者答复相同。 */
export const isReplayMissing = (cause: unknown): boolean =>
  cause instanceof ORPCError && (cause.status === 404 || cause.status === 400);

export const isSignedOut = (cause: unknown): boolean =>
  cause instanceof ORPCError && cause.status === 401;

/** 结算画面与落库是并行的，刚结算那一会儿记录可能还没写进去：查不到就隔一阵再问，总共等这么久。 */
const SETTLING_WAITS_MS = [0, 400, 800, 1_600, 3_200];

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason as Error);
      },
      { once: true }
    );
  });

const readReplay = (id: string, signal: AbortSignal) =>
  api.replays.get(
    { id },
    { signal: AbortSignal.any([signal, AbortSignal.timeout(HTTP_JSON_TIMEOUT_MS)]) }
  );

/**
 * 刚结算的那一回合写进记录了才算取到：同一间房前几回合的记录早就在，光有概览还不够。
 * 一直没等到就给 `null`。
 */
async function readSettledRound(id: string, round: number, signal: AbortSignal) {
  for (const wait of SETTLING_WAITS_MS) {
    if (wait) await pause(wait, signal);
    try {
      const replay = await readReplay(id, signal);
      if (replay.rounds.some(({ number }) => number === round)) return replay;
    } catch (cause) {
      if (!isReplayMissing(cause)) throw cause;
    }
  }
  return null;
}

const loadTheater = () => loadChunk(() => import("@/components/replay/MatchReplay"));

export async function openReplay(id: string, signal: AbortSignal): Promise<OpenedReplay> {
  const [replay, { MatchReplay: Theater }] = await Promise.all([
    readReplay(id, signal),
    loadTheater(),
  ]);
  return { replay, Theater, kit: await loadReplayKit(replay.game) };
}

/** 打开刚结算的那一回合；记录迟迟没有写好时给 `null`。 */
export async function openSettledReplay(
  game: GameId,
  { id, round }: RoundRecordRef,
  signal: AbortSignal
): Promise<OpenedReplay | null> {
  const [replay, { MatchReplay: Theater }, kit] = await Promise.all([
    readSettledRound(id, round, signal),
    loadTheater(),
    loadReplayKit(game),
  ]);
  return replay && { replay, Theater, kit };
}
