import type { RoundRecordRef } from "../shared/Model";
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

/** 房间生命周期结束：把这一局从「进行中」收尾到「已销毁」。 */
export interface GameRoomEnd {
  game: RecordedGame;
  roomId: string;
  roomCreatedAt: number;
  endedAt: number;
}

export interface GameRecorder {
  /**
   * 交一个回合，返回它记在哪份记录的第几回合，供结算画面引出回放；没有收下（测试房、未接数据库、
   * 重复或迟到的回合）返回 null。落库是异步的，拿到引用不代表已经读得到。
   */
  record(round: GameRoundRecord): RoundRecordRef | null;
  finishRoom(room: GameRoomEnd): void;
}

/** 未配置数据库或隔离测试时使用：丢弃记录。 */
export const NOOP_GAME_RECORDER: GameRecorder = { record: () => null, finishRoom() {} };

/**
 * 测试房的记录与关房收尾直接丢弃：测试房用于手动调试，局面不代表真实对局，
 * 写进永久保留的复盘与统计只会污染数据。每次现问策略，开关的开合立即生效。
 */
export const skipTestRooms = (recorder: GameRecorder, policy: TestRoomPolicy): GameRecorder => ({
  record(round) {
    if (policy.isTestRoom(round.roomId)) return null;
    return recorder.record(round);
  },
  finishRoom(room) {
    if (policy.isTestRoom(room.roomId)) return;
    recorder.finishRoom(room);
  },
});
