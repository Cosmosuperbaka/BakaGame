import type { GameId } from "@bakagame/shared";

/** 三款游戏在列表、筛选与标题里的中文叫法。 */
export const GAME_LABELS: Record<GameId, string> = {
  faker: "谁是卧底",
  song: "猜歌",
  cee: "那个游戏",
};

export const GAME_OPTIONS: Array<{ value: GameId; label: string }> = [
  { value: "faker", label: GAME_LABELS.faker },
  { value: "song", label: GAME_LABELS.song },
  { value: "cee", label: GAME_LABELS.cee },
];

/** 一回合在各游戏里的叫法。 */
export const ROUND_UNITS: Record<GameId, string> = { faker: "局", song: "轮", cee: "局" };
