import { GAME_IDS, type GameId } from "../shared/Protocol";
import type { TestRoomPolicy } from "./TestRooms";

/**
 * 对局记录端口：一款游戏的一个房间从创建到销毁记为一局，局内每次结算上交一个回合，
 * 房间销毁时收尾。由基础设施异步落库，记录永久保留。
 *
 * 记录供后台统计与赛后回放读取，写入失败只记日志，绝不影响对局本身。
 */
/** 记录口径与协议的游戏标识同一份：新增玩法时不会有一处静默漏算。 */
export type RecordedGame = GameId;

export const RECORDED_GAMES: readonly RecordedGame[] = GAME_IDS;

export interface GameRecordPlayer {
  playerId: string;
  /** 登录玩家的账号 ID；游客为空。 */
  userId: string | null;
  name: string;
  /** 本回合得分（增量），不是房间累计分。 */
  score: number;
}

/** 关键事件：`at` 为毫秒时间戳，`type` 按游戏自定，其余字段只放复盘需要的最小信息。 */
export interface GameRecordEvent {
  at: number;
  type: string;
  [field: string]: unknown;
}

/** 一局里的一个回合：摘要与关键事件时间线都按回合提交。 */
export interface GameRoundRecord {
  game: RecordedGame;
  roomId: string;
  /**
   * 房间创建时刻。房间号会复用，同一房间号的不同生命周期靠它区分；
   * 同时它也是一局的开局时间。
   */
  roomCreatedAt: number;
  /** 房间内的回合序号，从 1 开始。 */
  roundNumber: number;
  startedAt: number;
  endedAt: number;
  players: GameRecordPlayer[];
  summary: Record<string, unknown>;
  timeline: GameRecordEvent[];
}

/** 房间号可复用，必须和游戏、创建时刻一起定位同一间房。 */
export interface GameRoomIdentity {
  game: RecordedGame;
  roomId: string;
  roomCreatedAt: number;
}

/** 房间生命周期结束：把这一局从「进行中」收尾到「已销毁」。 */
export interface GameRoomEnd extends GameRoomIdentity {
  endedAt: number;
}

export interface GameRecorder {
  /** 只交记录。玩家回放在房间关闭后由账号历史提供。 */
  record(round: GameRoundRecord): void;
  restoreRoom?(room: GameRoomIdentity): void;
  finishRoom(room: GameRoomEnd): void;
}

/** 未配置数据库或隔离测试时使用：丢弃记录。 */
export const NOOP_GAME_RECORDER: GameRecorder = { record() {}, finishRoom() {} };

/**
 * 测试房的记录与关房收尾直接丢弃：测试房用于手动调试，局面不代表真实对局，
 * 写进永久保留的复盘与统计只会污染数据。每次现问策略，开关的开合立即生效。
 */
export const skipTestRooms = (recorder: GameRecorder, policy: TestRoomPolicy): GameRecorder => ({
  restoreRoom(room) {
    if (!policy.isTestRoom(room.roomId)) recorder.restoreRoom?.(room);
  },
  record(round) {
    if (policy.isTestRoom(round.roomId)) return;
    recorder.record(round);
  },
  finishRoom(room) {
    if (policy.isTestRoom(room.roomId)) return;
    recorder.finishRoom(room);
  },
});
