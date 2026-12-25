import type { ComponentType } from "react";
import type { GameId, GameReplayRound } from "@bakagame/shared";
import { loadChunk } from "@/lib/ChunkRecovery";
import type { ReplayStep } from "@/lib/replay/Timeline";
import type { ReplayStageProps } from "./stages/ReplayRoom";

/** 一款游戏接进放映要给的东西：怎么把一回合排成步骤，怎么画出某一步。 */
interface ReplayKitOf<Round, Replay> {
  /** 「看答案」开关的名字。 */
  spoilerLabel: string;
  build: (round: Round) => Replay;
  Stage: ComponentType<ReplayStageProps<Replay>>;
}

/** 排好的一回合。具体形状只有这款游戏自己的舞台认得。 */
export interface BuiltReplay {
  moments: readonly ReplayStep[];
}

export type ReplayKit = ReplayKitOf<GameReplayRound, BuiltReplay>;

/** 接口按 `game` 发回对应游戏的回合，推导与舞台又总是成对取用，类型在这一处收口。 */
const kit = <Round extends GameReplayRound, Replay extends BuiltReplay>(
  parts: ReplayKitOf<Round, Replay>
) => parts as unknown as ReplayKit;

/** 三款游戏的舞台各带各的对局组件，看哪一款才取哪一款。 */
const loaders: Record<GameId, () => Promise<ReplayKit>> = {
  faker: async () => {
    const [{ buildFakerReplay }, { FakerReplayStage }] = await Promise.all([
      loadChunk(() => import("@/lib/replay/FakerReplay")),
      loadChunk(() => import("./stages/FakerReplayStage")),
    ]);
    return kit({
      spoilerLabel: "看身份",
      build: buildFakerReplay,
      Stage: FakerReplayStage,
    });
  },
  song: async () => {
    const [{ buildSongReplay }, { SongReplayStage }] = await Promise.all([
      loadChunk(() => import("@/lib/replay/SongReplay")),
      loadChunk(() => import("./stages/SongReplayStage")),
    ]);
    return kit({
      spoilerLabel: "看答案",
      build: buildSongReplay,
      Stage: SongReplayStage,
    });
  },
  cee: async () => {
    const [{ buildCEEReplay }, { CEEReplayStage }] = await Promise.all([
      loadChunk(() => import("@/lib/replay/CEEReplay")),
      loadChunk(() => import("./stages/CEEReplayStage")),
    ]);
    return kit({
      spoilerLabel: "看答案",
      build: buildCEEReplay,
      Stage: CEEReplayStage,
    });
  },
};

export const loadReplayKit = (game: GameId): Promise<ReplayKit> => loaders[game]();
