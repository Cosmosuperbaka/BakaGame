import { and, desc, eq, gte, inArray, isNull, lt, not, or, sql, type SQL } from "drizzle-orm";

import type {
  GameRecordEvent,
  GameRecordPlayer,
  GameRoomEnd,
  GameRoomIdentity,
  RecordedGame,
} from "../../domain/GameRecord";
import { DEFAULT_DEPLOYMENT_ENVIRONMENT } from "../../config/env/Observability";
import type { Database } from "./Database";
import { beijingDayOf } from "./SqlHelpers";
import { gameRecord, gameRecordPlayer, gameRecordRound } from "./Schema";

/** 一局：一个房间从创建到销毁。玩家行是本局累计总分。 */
export interface StoredGameRecord {
  id: string;
  game: RecordedGame;
  roomId: string;
  roundCount: number;
  startedAt: Date;
  endedAt: Date;
  players: GameRecordPlayer[];
}

/** 局内一个回合：玩家行为本回合得分增量。 */
export interface StoredGameRecordRound {
  number: number;
  startedAt: Date;
  endedAt: Date;
  players: GameRecordPlayer[];
  summary: Record<string, unknown>;
  timeline: GameRecordEvent[];
}

export interface StoredGameRecordDetail extends StoredGameRecord {
  rounds: StoredGameRecordRound[];
}

/** 一局里本人参加过的回合，不带摘要与时间线。 */
export interface GameReplayListItem {
  id: string;
  game: RecordedGame;
  roomId: string;
  rounds: Array<Pick<StoredGameRecordRound, "startedAt" | "endedAt" | "players">>;
}

export interface GameReplayFilter {
  userId: string;
  game?: RecordedGame;
  limit: number;
  offset: number;
}

/** 玩家回放只读到本人参加过的回合；没有任何一回合可看时与记录不存在同样返回 null。 */
export interface GameReplayRepository {
  /** 最近结束的房间在前。回合没写进去的局（写入失败）没有可看的内容，那一页会少一条。 */
  listReplays(filter: GameReplayFilter): Promise<{ items: GameReplayListItem[]; total: number }>;
  listReplayRounds(
    id: string,
    userId: string
  ): Promise<{
    game: RecordedGame;
    roomId: string;
    rounds: Array<{ number: number; startedAt: Date; endedAt: Date; playerCount: number }>;
  } | null>;
  getReplayRound(
    id: string,
    userId: string,
    number: number
  ): Promise<{ game: RecordedGame; round: StoredGameRecordRound } | null>;
}

export type GameRecordListItem = StoredGameRecord;

export interface GameRecordFilter {
  game?: RecordedGame;
  roomId?: string;
  /** 只看某个账号参与过的对局。 */
  userId?: string;
  since?: Date;
  limit: number;
  offset: number;
}

/** 北京时间自然日（`YYYY-MM-DD`）× 游戏的对局量。 */
export interface GameDailyCount {
  day: string;
  game: RecordedGame;
  /** 一局数：一个房间从创建到销毁算一局。 */
  games: number;
  /** 参与人次：每局按去重玩家数累加。 */
  players: number;
  /** 去重后的登录玩家数。 */
  accounts: number;
}

export interface GameRecordRepository {
  /**
   * 写入一局的最新聚合状态。`round` 非空时在同一事务里落这一回合：
   * 先保证房间行存在，再写回合，避免外键悬空。
   */
  save(record: StoredGameRecord, round?: StoredGameRecordRound): Promise<void>;
  list(filter: GameRecordFilter): Promise<{ items: GameRecordListItem[]; total: number }>;
  get(id: string): Promise<StoredGameRecordDetail | null>;
  dailyCounts(since: Date): Promise<GameDailyCount[]>;
}

/** 重启后，快照接续的房间仍须等真正关房才能公开上个进程写下的回合。 */
export interface GameRecordRecovery {
  /** 快照房间继续结算前只需读原局及累计分，不带可能很长的回合记录。 */
  loadRestoredRoom(
    room: GameRoomIdentity
  ): Promise<Pick<StoredGameRecord, "id" | "roundCount" | "endedAt" | "players"> | null>;
  reconcileReplays(
    games: readonly RecordedGame[],
    since: Date,
    active: GameRoomIdentity[]
  ): Promise<void>;
  finishRestoredRoom(room: GameRoomEnd): Promise<void>;
}

const sameRoom = (room: GameRoomIdentity) =>
  and(
    eq(gameRecord.game, room.game),
    eq(gameRecord.roomId, room.roomId),
    eq(gameRecord.startedAt, new Date(room.roomCreatedAt))
  )!;

/** UTC 落库时间 → 北京时间自然日；与站点访问统计同一口径。 */
const beijingDay = beijingDayOf(gameRecord.endedAt);

const toStoredRound = (round: typeof gameRecordRound.$inferSelect): StoredGameRecordRound => ({
  number: round.number,
  startedAt: round.startedAt,
  endedAt: round.endedAt,
  players: round.players as GameRecordPlayer[],
  summary: round.summary as Record<string, unknown>,
  timeline: round.timeline as GameRecordEvent[],
});

/** 本人打过的回合。同一席位可在回合间换账号，整局的累计玩家行不能证明某个回合的参与资格。 */
const playedRound = (ids: string[], userId: string): SQL =>
  and(
    inArray(gameRecordRound.recordId, ids),
    sql`JSON_CONTAINS(${gameRecordRound.players}, JSON_OBJECT('userId', ${userId}))`
  )!;

export class DatabaseGameRecordRepository
  implements GameRecordRepository, GameReplayRepository, GameRecordRecovery
{
  constructor(
    private readonly database: Database,
    private readonly environment = DEFAULT_DEPLOYMENT_ENVIRONMENT,
    private readonly unreconciledRooms: () => readonly GameRoomIdentity[] = () => []
  ) {}

  private replayVisible(): SQL {
    const recovering = or(...this.unreconciledRooms().map(sameRoom));
    return and(isNull(gameRecord.replayPending), recovering && not(recovering))!;
  }

  async loadRestoredRoom(room: GameRoomIdentity) {
    const db = await this.database.client();
    // 首次升级的核对可能尚未完成。仍按与补记封存完全相同的房间身份接续旧行。
    const [row] = await db
      .select({ id: gameRecord.id, roundCount: gameRecord.roundCount, endedAt: gameRecord.endedAt })
      .from(gameRecord)
      .where(
        and(
          sameRoom(room),
          or(eq(gameRecord.replayPending, this.environment), isNull(gameRecord.replayPending))
        )
      )
      .orderBy(desc(gameRecord.roundCount))
      .limit(1);
    if (!row) return null;
    return { ...row, players: (await this.playersOf([row.id])).get(row.id) ?? [] };
  }

  async reconcileReplays(
    games: readonly RecordedGame[],
    since: Date,
    active: GameRoomIdentity[]
  ): Promise<void> {
    if (!games.length) return;
    const db = await this.database.client();
    const restored = or(...active.filter((room) => games.includes(room.game)).map(sameRoom));
    // 首次升级时，旧版结算写下的行还没有封存标记。精确命中已恢复的那一间才补记。
    if (restored) {
      await db
        .update(gameRecord)
        .set({ replayPending: this.environment })
        .where(and(isNull(gameRecord.replayPending), restored));
    }
    // 仅收尾本环境、本进程承载的游戏中，上次停机后未恢复的房间。数据库可能迟于监听就绪。
    await db
      .update(gameRecord)
      .set({ replayPending: null })
      .where(
        and(
          eq(gameRecord.replayPending, this.environment),
          inArray(gameRecord.game, [...games]),
          lt(gameRecord.startedAt, since),
          restored && not(restored)
        )
      );
  }

  async finishRestoredRoom(room: GameRoomEnd): Promise<void> {
    const db = await this.database.client();
    await db
      .update(gameRecord)
      .set({ replayPending: null, endedAt: new Date(room.endedAt) })
      .where(and(eq(gameRecord.replayPending, this.environment), sameRoom(room)));
  }

  async save(record: StoredGameRecord, round?: StoredGameRecordRound): Promise<void> {
    const db = await this.database.client();
    const replayPending = round ? this.environment : null;
    await db.transaction(async (tx) => {
      await tx
        .insert(gameRecord)
        .values({
          id: record.id,
          game: record.game,
          roomId: record.roomId,
          roundCount: record.roundCount,
          startedAt: record.startedAt,
          endedAt: record.endedAt,
          playerCount: record.players.length,
          replayPending,
        })
        .onDuplicateKeyUpdate({
          // 会话身份（id / game / room_id / started_at）不随回合变化，只更新聚合态。
          set: {
            roundCount: record.roundCount,
            endedAt: record.endedAt,
            playerCount: record.players.length,
            replayPending,
          },
        });
      await tx.delete(gameRecordPlayer).where(eq(gameRecordPlayer.recordId, record.id));
      if (record.players.length) {
        await tx
          .insert(gameRecordPlayer)
          .values(record.players.map((player) => ({ recordId: record.id, ...player })));
      }
      if (round) {
        const values = {
          recordId: record.id,
          number: round.number,
          startedAt: round.startedAt,
          endedAt: round.endedAt,
          playerCount: round.players.length,
          players: round.players,
          summary: round.summary,
          timeline: round.timeline,
        };
        await tx
          .insert(gameRecordRound)
          .values(values)
          .onDuplicateKeyUpdate({
            set: {
              startedAt: values.startedAt,
              endedAt: values.endedAt,
              playerCount: values.playerCount,
              players: values.players,
              summary: values.summary,
              timeline: values.timeline,
            },
          });
      }
    });
  }

  /** 一页对局的聚合行与总数。 */
  private async recordPage(filter: GameRecordFilter, closedOnly = false) {
    const db = await this.database.client();
    const conditions: SQL[] = [];
    if (closedOnly) conditions.push(this.replayVisible());
    if (filter.game) conditions.push(eq(gameRecord.game, filter.game));
    if (filter.roomId) conditions.push(eq(gameRecord.roomId, filter.roomId));
    if (filter.since) conditions.push(gte(gameRecord.endedAt, filter.since));
    if (filter.userId) {
      conditions.push(
        inArray(
          gameRecord.id,
          db
            .select({ id: gameRecordPlayer.recordId })
            .from(gameRecordPlayer)
            .where(eq(gameRecordPlayer.userId, filter.userId))
        )
      );
    }
    const where = conditions.length ? and(...conditions) : undefined;
    const columns = {
      id: gameRecord.id,
      game: gameRecord.game,
      roomId: gameRecord.roomId,
      roundCount: gameRecord.roundCount,
      startedAt: gameRecord.startedAt,
      endedAt: gameRecord.endedAt,
    };
    const [rows, [count]] = await Promise.all([
      db
        .select(columns)
        .from(gameRecord)
        .where(where)
        .orderBy(desc(gameRecord.endedAt))
        .limit(filter.limit)
        .offset(filter.offset),
      db
        .select({ total: sql<number>`count(*)` })
        .from(gameRecord)
        .where(where),
    ]);
    return { rows, total: Number(count?.total ?? 0) };
  }

  async list(filter: GameRecordFilter): Promise<{ items: GameRecordListItem[]; total: number }> {
    const { rows, total } = await this.recordPage(filter);
    const players = await this.playersOf(rows.map((row) => row.id));
    return {
      items: rows.map((row) => ({
        ...row,
        game: row.game as RecordedGame,
        players: players.get(row.id) ?? [],
      })),
      total,
    };
  }

  async get(id: string): Promise<StoredGameRecordDetail | null> {
    const db = await this.database.client();
    const [row] = await db.select().from(gameRecord).where(eq(gameRecord.id, id)).limit(1);
    if (!row) return null;
    const rounds = await db
      .select()
      .from(gameRecordRound)
      .where(eq(gameRecordRound.recordId, id))
      .orderBy(gameRecordRound.number);
    return {
      id: row.id,
      game: row.game as RecordedGame,
      roomId: row.roomId,
      roundCount: row.roundCount,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      players: (await this.playersOf([id])).get(id) ?? [],
      rounds: rounds.map(toStoredRound),
    };
  }

  /**
   * 先按累计玩家行（账号上有索引）翻出这一页是哪几局，再只取这几局里本人打过的回合：
   * 直接按回合筛要把整张回合表的大字段读一遍。
   */
  async listReplays({ userId, ...page }: GameReplayFilter) {
    const { rows, total } = await this.recordPage({ ...page, userId }, true);
    if (!rows.length) return { items: [], total };
    const db = await this.database.client();
    const rounds = await db
      .select({
        recordId: gameRecordRound.recordId,
        startedAt: gameRecordRound.startedAt,
        endedAt: gameRecordRound.endedAt,
        players: gameRecordRound.players,
      })
      .from(gameRecordRound)
      .where(
        playedRound(
          rows.map(({ id }) => id),
          userId
        )
      )
      .orderBy(gameRecordRound.recordId, gameRecordRound.number);
    const items = rows.flatMap(({ id, game, roomId }) => {
      const own = rounds
        .filter(({ recordId }) => recordId === id)
        .map(({ startedAt, endedAt, players }) => ({
          startedAt,
          endedAt,
          players: players as GameRecordPlayer[],
        }));
      return own.length ? [{ id, game: game as RecordedGame, roomId, rounds: own }] : [];
    });
    return { items, total };
  }

  async listReplayRounds(id: string, userId: string) {
    const db = await this.database.client();
    const rows = await db
      .select({
        game: gameRecord.game,
        roomId: gameRecord.roomId,
        number: gameRecordRound.number,
        startedAt: gameRecordRound.startedAt,
        endedAt: gameRecordRound.endedAt,
        playerCount: gameRecordRound.playerCount,
      })
      .from(gameRecordRound)
      .innerJoin(gameRecord, eq(gameRecord.id, gameRecordRound.recordId))
      .where(and(this.replayVisible(), playedRound([id], userId)))
      .orderBy(gameRecordRound.number);
    const first = rows[0];
    if (!first) return null;
    return {
      game: first.game as RecordedGame,
      roomId: first.roomId,
      rounds: rows.map(({ game: _game, roomId: _roomId, ...round }) => round),
    };
  }

  async getReplayRound(id: string, userId: string, number: number) {
    const db = await this.database.client();
    const [row] = await db
      .select({ game: gameRecord.game, round: gameRecordRound })
      .from(gameRecordRound)
      .innerJoin(gameRecord, eq(gameRecord.id, gameRecordRound.recordId))
      .where(
        and(this.replayVisible(), playedRound([id], userId), eq(gameRecordRound.number, number))
      )
      .limit(1);
    return row ? { game: row.game as RecordedGame, round: toStoredRound(row.round) } : null;
  }

  async dailyCounts(since: Date): Promise<GameDailyCount[]> {
    const db = await this.database.client();
    const rows = await db
      .select({
        day: beijingDay,
        game: gameRecord.game,
        games: sql<number>`count(distinct ${gameRecord.id})`,
        players: sql<number>`count(${gameRecordPlayer.playerId})`,
        accounts: sql<number>`count(distinct ${gameRecordPlayer.userId})`,
      })
      .from(gameRecord)
      .leftJoin(gameRecordPlayer, eq(gameRecordPlayer.recordId, gameRecord.id))
      .where(gte(gameRecord.endedAt, since))
      .groupBy(beijingDay, gameRecord.game)
      .orderBy(beijingDay);
    return rows.map((row) => ({
      day: row.day,
      game: row.game as RecordedGame,
      games: Number(row.games),
      players: Number(row.players),
      accounts: Number(row.accounts),
    }));
  }

  private async playersOf(ids: string[]): Promise<Map<string, GameRecordPlayer[]>> {
    const result = new Map<string, GameRecordPlayer[]>();
    if (!ids.length) return result;
    const db = await this.database.client();
    const rows = await db
      .select()
      .from(gameRecordPlayer)
      .where(inArray(gameRecordPlayer.recordId, ids));
    for (const { recordId, ...player } of rows) {
      const list = result.get(recordId) ?? [];
      list.push(player);
      result.set(recordId, list);
    }
    for (const list of result.values()) list.sort((a, b) => b.score - a.score);
    return result;
  }
}
