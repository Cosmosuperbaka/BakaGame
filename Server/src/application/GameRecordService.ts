import { randomUUID } from "node:crypto";

import type {
  GameRecordEvent,
  GameRecordPlayer,
  GameRecorder,
  GameRoomEnd,
  GameRoomIdentity,
  GameRoundRecord,
  RecordedGame,
} from "../domain/GameRecord";
import { describeError, type EventLogger } from "../infrastructure/EventLogger";
import type {
  GameRecordRepository,
  GameRecordRecovery,
  StoredGameRecord,
  StoredGameRecordRound,
} from "../infrastructure/db/GameRecordRepository";

/** 单个回合的时间线序列化上限：超出时保留前段并追加截断标记，避免异常长回撑爆单行。 */
const GAME_ROUND_TIMELINE_MAX_BYTES = 64 * 1024;
/** 数据库不可用时最多积压的待写回合数，超出直接丢弃并告警，保护进程内存。 */
const MAX_QUEUED_ROUNDS = 1_000;
const NAME_MAX_LENGTH = 64;
/** 已收尾房间的记忆条数：只用于挡住迟到回合，不需要永久保留。 */
const CLOSED_KEY_MEMORY = 1_000;

export interface GameRecordServiceOptions {
  repository: GameRecordRepository & GameRecordRecovery;
  logger: EventLogger;
}

const byteLength = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** 二分找出能放进上限的最长前缀，末尾补一条截断标记。 */
export const capTimeline = (
  timeline: GameRecordEvent[],
  maxBytes = GAME_ROUND_TIMELINE_MAX_BYTES
): GameRecordEvent[] => {
  if (byteLength(timeline) <= maxBytes) return timeline;
  let low = 0;
  let high = timeline.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (byteLength(timeline.slice(0, middle)) <= maxBytes - 128) low = middle;
    else high = middle - 1;
  }
  const kept = timeline.slice(0, low);
  return [...kept, { at: kept.at(-1)?.at ?? 0, type: "truncated", omitted: timeline.length - low }];
};

const truncateName = (name: string) => [...name].slice(0, NAME_MAX_LENGTH).join("");

/** 关房也按顺序入队，不把销毁时间提前写进前面尚未提交的回合。 */
type RoomWrite = StoredGameRecordRound | { closedAt: number };

/** 一局（一个房间）在内存里的聚合状态；房间销毁后清出。 */
interface RoomSession extends GameRoomIdentity {
  id: string;
  restored: boolean;
  endedAt: number;
  roundCount: number;
  players: Map<string, GameRecordPlayer>;
  queue: RoomWrite[];
  closed: boolean;
  writing?: Promise<void>;
}

const sessionKey = (room: GameRoomIdentity) => `${room.game}:${room.roomId}:${room.roomCreatedAt}`;

/**
 * 对局记录的落库实现：按房间聚合回合，异步串行写入，失败只记日志。
 *
 * 一局从房间创建开始，回合按结算顺序追加；房间销毁时由 `finishRoom` 收尾。
 * 记录永久保留，不再按时间清理。
 */
export class GameRecordService implements GameRecorder {
  private readonly sessions = new Map<string, RoomSession>();
  private readonly pending = new Set<Promise<void>>();
  private readonly restored = new Map<string, GameRoomIdentity>();
  private recovery = Promise.resolve();
  private recoveryComplete = false;
  /** 已收尾的房间：迟到的回合不能重新开一局；只留最近一批，避免常驻内存无上限。 */
  private readonly closedKeys = new Set<string>();
  private readonly closedOrder: string[] = [];

  constructor(private readonly options: GameRecordServiceOptions) {}

  restoreRoom(room: GameRoomIdentity): void {
    this.restored.set(sessionKey(room), room);
  }

  /** 首次升级时旧行还没有封存标记。核对未完成或失败时，查询端仍按快照排除存活的那一间。 */
  unreconciledRooms(): GameRoomIdentity[] {
    return this.recoveryComplete ? [] : [...this.restored.values()];
  }

  /** 数据库首次就绪时，按此时仍存在的房间核对上个进程留下的记录。 */
  reconcileReplays(games: readonly RecordedGame[], startedAt: number): void {
    this.recovery = this.trackRecovery(
      this.options.repository
        .reconcileReplays(games, new Date(startedAt), [...this.restored.values()])
        .then(() => {
          this.recoveryComplete = true;
        })
    );
  }

  private trackRecovery(task: Promise<void>): Promise<void> {
    const write = task.catch((error: unknown) => {
      this.options.logger.warn("房间回放收尾失败", describeError(error));
    });
    this.pending.add(write);
    void write.finally(() => this.pending.delete(write));
    return write;
  }

  record(round: GameRoundRecord): void {
    const key = sessionKey(round);
    const current = this.sessions.get(key);
    if (this.closedKeys.has(key) || current?.closed) {
      this.options.logger.warn("房间已结束，忽略迟到的回合记录", {
        game: round.game,
        roomId: round.roomId,
      });
      return;
    }
    if (this.queuedRounds() >= MAX_QUEUED_ROUNDS) {
      this.options.logger.warn("对局记录积压过多，已丢弃", {
        game: round.game,
        roomId: round.roomId,
        roundNumber: round.roundNumber,
      });
      return;
    }
    const session = current ?? this.createSession(round);
    session.queue.push({
      number: round.roundNumber,
      startedAt: new Date(round.startedAt),
      endedAt: new Date(round.endedAt),
      players: round.players.map((player) => ({ ...player, name: truncateName(player.name) })),
      summary: round.summary,
      timeline: capTimeline(round.timeline),
    });
    this.flush(key, session);
  }

  /** 房间销毁：补一次聚合行，把结束时刻推进到销毁时刻。 */
  finishRoom(room: GameRoomEnd): void {
    const key = sessionKey(room);
    const session = this.sessions.get(key);
    this.rememberClosed(key);
    // 恢复后没再结算过，仍要释放重启前的回合。有新回合的交给该房间的写入队列收尾。
    if (this.restored.delete(key) && !session) {
      void this.trackRecovery(
        this.recovery.then(() => this.options.repository.finishRestoredRoom(room))
      );
    }
    // 一回合都没打的房间不是一局，不落空记录。
    if (!session || session.closed) return;
    session.closed = true;
    session.queue.push({ closedAt: room.endedAt });
    this.flush(key, session);
  }

  /** 等待所有在途写入完成（进程退出前调用）。 */
  async close(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private createSession(round: GameRoundRecord): RoomSession {
    const session: RoomSession = {
      id: randomUUID(),
      game: round.game,
      roomId: round.roomId,
      // 重启前后的记录按实际创建时刻匹配，同号的下一间房单独收尾。
      roomCreatedAt: round.roomCreatedAt,
      restored: this.restored.has(sessionKey(round)),
      endedAt: round.roomCreatedAt,
      roundCount: 0,
      players: new Map(),
      queue: [],
      closed: false,
    };
    this.sessions.set(sessionKey(round), session);
    return session;
  }

  /**
   * 累计到这个人的玩家行上。同一席位先后坐过两个账号时各记一行：按账号找对局靠的就是这些行，
   * 合在一起后来的账号就查不到自己打过的局。主键是「局 + 席位」，后来的行在席位编号后加序号。
   */
  private mergePlayer(session: RoomSession, player: GameRecordPlayer): void {
    const name = truncateName(player.name);
    for (let turn = 1; ; turn += 1) {
      const playerId = turn === 1 ? player.playerId : `${player.playerId}#${turn}`;
      const existing = session.players.get(playerId);
      if (!existing) {
        session.players.set(playerId, { ...player, playerId, name });
        return;
      }
      if (existing.userId && player.userId && existing.userId !== player.userId) continue;
      existing.score += player.score;
      existing.name = name;
      // 游客先到、登录后再结算的回合要把账号补上。
      existing.userId ??= player.userId;
      return;
    }
  }

  /** 读回原局、累计与关房共用同一条队列；读失败时不能把新回合另存成一局。 */
  private async write(session: RoomSession, round: RoomWrite): Promise<void> {
    const { repository, logger } = this.options;
    if ("closedAt" in round) {
      session.endedAt = Math.max(session.endedAt, round.closedAt);
      if (session.restored) {
        // 避免关房解封后，较晚完成的启动核对或在途回合再次封存。
        await this.recovery;
        return repository.finishRestoredRoom(session);
      }
      if (session.roundCount > 0) await repository.save(this.snapshot(session));
      return;
    }
    if (session.restored && session.roundCount === 0) {
      const previous = await repository.loadRestoredRoom(session);
      if (previous) {
        session.id = previous.id;
        session.roundCount = previous.roundCount;
        session.endedAt = Math.max(session.endedAt, previous.endedAt.getTime());
        for (const player of previous.players) session.players.set(player.playerId, player);
      }
    }
    // 在原局读回后再去重，快照里的旧结算不能重复累计。
    if (round.number <= session.roundCount) {
      logger.warn("忽略重复的回合记录", {
        game: session.game,
        roomId: session.roomId,
        roundNumber: round.number,
      });
      return;
    }
    session.roundCount = round.number;
    session.endedAt = Math.max(session.endedAt, round.endedAt.getTime());
    for (const player of round.players) this.mergePlayer(session, player);
    await repository.save(this.snapshot(session), round);
  }

  /** 同一局的写入串行执行：回合按结算顺序落库，房间聚合行不会互相覆盖。 */
  private flush(key: string, session: RoomSession): void {
    if (session.writing) return;
    const write = (async () => {
      while (session.queue.length) {
        const round = session.queue.shift()!;
        try {
          await this.write(session, round);
        } catch (error) {
          this.options.logger.warn("对局记录写入失败", {
            game: session.game,
            roomId: session.roomId,
            roundNumber: "number" in round ? round.number : null,
            ...describeError(error),
          });
        }
      }
    })().finally(() => {
      session.writing = undefined;
      if (session.queue.length) {
        this.flush(key, session);
        return;
      }
      if (session.closed) this.sessions.delete(key);
    });
    session.writing = write;
    this.pending.add(write);
    void write.finally(() => this.pending.delete(write));
  }

  /** 玩家累计与回合序号都只包含当前出队的这一轮及之前的回合。 */
  private snapshot(session: RoomSession): StoredGameRecord {
    return {
      id: session.id,
      game: session.game,
      roomId: session.roomId,
      roundCount: session.roundCount,
      startedAt: new Date(session.roomCreatedAt),
      endedAt: new Date(session.endedAt),
      players: [...session.players.values()].map((player) => ({ ...player })),
    };
  }

  private queuedRounds(): number {
    let total = 0;
    for (const session of this.sessions.values()) total += session.queue.length;
    return total;
  }

  private rememberClosed(key: string): void {
    if (this.closedKeys.has(key)) return;
    this.closedKeys.add(key);
    this.closedOrder.push(key);
    if (this.closedOrder.length > CLOSED_KEY_MEMORY)
      this.closedKeys.delete(this.closedOrder.shift()!);
  }
}
