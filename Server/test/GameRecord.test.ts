import { describe, expect, test } from "bun:test";

import { GameRecordService } from "../src/application/GameRecordService";
import { GameReplayService } from "../src/application/GameReplayService";
import {
  skipTestRooms,
  type GameRecorder,
  type GameRoomEnd,
  type GameRoomIdentity,
  type RecordedGame,
  type GameRoundRecord,
} from "../src/domain/GameRecord";
import { SonGuessrService } from "../src/application/SonGuessrService";
import { createTestRoomPolicy } from "../src/domain/TestRooms";
import {
  ROOM_ID_TEST_MODE,
  type SonGuessrPrivateState,
  type WhoIsFakerRoomSnapshot,
} from "../src/shared/Index";
import { EventLogger } from "../src/infrastructure/EventLogger";
import { noReplaySongs } from "./support/ReplaySongStub";
import type {
  GameDailyCount,
  GameRecordFilter,
  GameRecordListItem,
  GameRecordRepository,
  GameReplayFilter,
  GameReplayRepository,
  StoredGameRecord,
  StoredGameRecordDetail,
  StoredGameRecordRound,
} from "../src/infrastructure/db/GameRecordRepository";
import { ceeTestHarness } from "./CEENativeFixtures";
import { createConnection, createTestContext, execute, getLastEventPayload } from "./Helpers";
import { TEST_ROOMS_ON } from "./TestRoomPolicy";
import {
  connection as songConnection,
  createRoom as createSongRoom,
  execute as songExecute,
  lastEvent as songLastEvent,
  provider as songProvider,
} from "./songuessr/Fixtures";

/** 仅测试使用的内存仓储：按房间聚合行 + 回合行还原真实读写。 */
class MemoryGameRecordRepository implements GameRecordRepository, GameReplayRepository {
  readonly rows = new Map<string, StoredGameRecordDetail>();
  readonly pending = new Set<string>();
  failNext = false;

  async reconcileReplays(games: readonly RecordedGame[], before: Date, rooms: GameRoomIdentity[]) {
    for (const row of this.rows.values()) {
      if (!games.includes(row.game) || row.startedAt >= before) continue;
      if (rooms.some((room) => this.sameRoom(row, room))) this.pending.add(row.id);
      else this.pending.delete(row.id);
    }
  }

  async finishRestoredRoom(room: GameRoomEnd) {
    for (const row of this.rows.values()) {
      if (!this.sameRoom(row, room) || !this.pending.delete(row.id)) continue;
      row.endedAt = new Date(room.endedAt);
    }
  }

  async loadRestoredRoom(room: GameRoomIdentity) {
    const row = [...this.rows.values()].find((item) => this.sameRoom(item, room));
    return row ? structuredClone(row) : null;
  }

  private sameRoom(row: StoredGameRecordDetail, room: GameRoomIdentity) {
    return (
      row.game === room.game &&
      row.roomId === room.roomId &&
      row.startedAt.getTime() === room.roomCreatedAt
    );
  }

  async save(record: StoredGameRecord, round?: StoredGameRecordRound): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("db down");
    }
    const existing = this.rows.get(record.id);
    const detail: StoredGameRecordDetail = {
      ...structuredClone(record),
      rounds: existing ? existing.rounds : [],
    };
    this.rows.set(record.id, detail);
    if (!round) {
      this.pending.delete(record.id);
      return;
    }
    this.pending.add(record.id);
    const copy = structuredClone(round);
    const index = detail.rounds.findIndex((item) => item.number === round.number);
    if (index >= 0) detail.rounds[index] = copy;
    else detail.rounds.push(copy);
    detail.rounds.sort((left, right) => left.number - right.number);
  }

  async list(filter: GameRecordFilter): Promise<{ items: GameRecordListItem[]; total: number }> {
    const matched = [...this.rows.values()]
      .filter((row) => !filter.game || row.game === filter.game)
      .sort((left, right) => right.endedAt.getTime() - left.endedAt.getTime());
    return {
      items: matched.slice(filter.offset, filter.offset + filter.limit),
      total: matched.length,
    };
  }

  async get(id: string): Promise<StoredGameRecordDetail | null> {
    return this.rows.get(id) ?? null;
  }

  async dailyCounts(): Promise<GameDailyCount[]> {
    return [];
  }

  /** 与真实仓储同一条路：按累计玩家行找到是哪几局，再只留本人打过的回合。 */
  async listReplays({ userId, limit, offset }: GameReplayFilter) {
    const matched = [...this.rows.values()].filter(
      ({ id, players }) =>
        !this.pending.has(id) && players.some((player) => player.userId === userId)
    );
    const items = matched.slice(offset, offset + limit).map((row) => ({
      ...row,
      rounds: this.ownRounds(row, userId),
    }));
    return { items: items.filter(({ rounds }) => rounds.length > 0), total: matched.length };
  }

  async listReplayRounds(id: string, userId: string) {
    if (this.pending.has(id)) return null;
    const row = this.rows.get(id);
    const rounds = row ? this.ownRounds(row, userId) : [];
    return row && rounds.length > 0
      ? {
          game: row.game,
          roomId: row.roomId,
          rounds: rounds.map((item) => ({ ...item, playerCount: item.players.length })),
        }
      : null;
  }

  async getReplayRound(id: string, userId: string, number: number) {
    const row = this.rows.get(id);
    if (!row || this.pending.has(id)) return null;
    const own = this.ownRounds(row, userId).find((round) => round.number === number);
    return own ? { game: row.game, round: own } : null;
  }

  private ownRounds({ rounds }: StoredGameRecordDetail, userId: string) {
    return rounds.filter(({ players }) => players.some((player) => player.userId === userId));
  }
}

const capture = () => {
  const records: GameRoundRecord[] = [];
  const finishes: GameRoomEnd[] = [];
  const recorder: GameRecorder = {
    record: (round) => records.push(structuredClone(round)),
    finishRoom: (room) => finishes.push(structuredClone(room)),
  };
  return { records, finishes, recorder };
};

const ROOM_CREATED_AT = 500;
const round = (overrides: Partial<GameRoundRecord> = {}): GameRoundRecord => ({
  game: "faker",
  roomId: "1234",
  roomCreatedAt: ROOM_CREATED_AT,
  roundNumber: 1,
  startedAt: 1_000,
  endedAt: 2_000,
  players: [{ playerId: "p1", userId: null, name: "玩家", score: 1 }],
  summary: { winner: "good" },
  timeline: [],
  ...overrides,
});

const only = (repository: MemoryGameRecordRepository) => [...repository.rows.values()][0]!;

describe("GameRecordService", () => {
  test("同一房间的回合聚合成一局，玩家分数累计", async () => {
    const repository = new MemoryGameRecordRepository();
    const service = new GameRecordService({ repository, logger: new EventLogger(() => {}) });
    service.record(
      round({ players: [{ playerId: "p1", userId: null, name: "甲".repeat(80), score: 3 }] })
    );
    service.record(
      round({
        roundNumber: 2,
        endedAt: 3_000,
        players: [
          { playerId: "p1", userId: "u-1", name: "甲".repeat(80), score: 2 },
          { playerId: "p2", userId: null, name: "乙", score: 1 },
        ],
      })
    );
    service.finishRoom({
      game: "faker",
      roomId: "1234",
      roomCreatedAt: ROOM_CREATED_AT,
      endedAt: 5_000,
    });
    await service.close();

    expect(repository.rows.size).toBe(1);
    const stored = only(repository);
    expect(stored.roundCount).toBe(2);
    expect(stored.startedAt.getTime()).toBe(ROOM_CREATED_AT);
    expect(stored.endedAt.getTime()).toBe(5_000);
    expect(stored.rounds.map((item) => item.number)).toEqual([1, 2]);
    expect(stored.rounds[1]!.players.map((player) => player.score)).toEqual([2, 1]);
    const players = new Map(stored.players.map((player) => [player.playerId, player]));
    expect(players.get("p1")).toMatchObject({ name: "甲".repeat(64), score: 5, userId: "u-1" });
    expect(players.get("p2")).toMatchObject({ score: 1 });
  });

  test("写入失败只记日志不抛出，后续回合照常落库", async () => {
    const repository = new MemoryGameRecordRepository();
    const logs: string[] = [];
    const service = new GameRecordService({
      repository,
      logger: new EventLogger((message) => logs.push(message)),
    });
    repository.failNext = true;
    expect(() => service.record(round())).not.toThrow();
    service.record(
      round({
        roundNumber: 2,
        players: [{ playerId: "p1", userId: "u1", name: "名".repeat(80), score: 0 }],
      })
    );
    await service.close();

    expect(repository.rows.size).toBe(1);
    expect(only(repository).rounds.map((item) => item.number)).toEqual([2]);
    expect([...only(repository).players[0]!.name]).toHaveLength(64);
    expect(logs.some((message) => message.includes("对局记录写入失败"))).toBe(true);
  });

  test("单回合时间线超长时保留前段并追加截断标记", async () => {
    const repository = new MemoryGameRecordRepository();
    const service = new GameRecordService({ repository, logger: new EventLogger(() => {}) });
    const timeline = Array.from({ length: 2_000 }, (_, index) => ({
      at: index,
      type: "description",
      text: "字".repeat(30),
    }));
    service.record(round({ timeline }));
    await service.close();

    const stored = only(repository).rounds[0]!.timeline;
    expect(new TextEncoder().encode(JSON.stringify(stored)).byteLength).toBeLessThanOrEqual(
      64 * 1024
    );
    expect(stored.at(-1)).toMatchObject({
      type: "truncated",
      omitted: 2_000 - (stored.length - 1),
    });
    expect(stored[0]).toEqual(timeline[0]!);
  });

  test("房间销毁后迟到的回合不会再开一局，重复回合只记一次", async () => {
    const repository = new MemoryGameRecordRepository();
    const logs: string[] = [];
    const service = new GameRecordService({
      repository,
      logger: new EventLogger((message) => logs.push(message)),
    });
    service.record(round());
    service.record(round());
    service.finishRoom({
      game: "faker",
      roomId: "1234",
      roomCreatedAt: ROOM_CREATED_AT,
      endedAt: 3_000,
    });
    await service.close();
    service.record(round({ roundNumber: 2, endedAt: 4_000 }));
    await service.close();

    expect(repository.rows.size).toBe(1);
    expect(only(repository).rounds).toHaveLength(1);
    expect(only(repository).endedAt.getTime()).toBe(3_000);
    expect(logs.some((message) => message.includes("重复的回合记录"))).toBe(true);
    expect(logs.some((message) => message.includes("房间已结束"))).toBe(true);
  });

  describe("我的对局", () => {
    for (const game of ["faker", "song", "cee"] as const)
      test(`${game} 两次重启仍是同一局，重复回合不再累计，换号只开放本人的回合`, async () => {
        const repository = new MemoryGameRecordRepository();
        const options = { repository, logger: new EventLogger(() => {}) };
        const room = { game, roomId: "1234", roomCreatedAt: ROOM_CREATED_AT };
        const play = (roundNumber: number, userId: string, score: number) =>
          round({
            ...room,
            roundNumber,
            startedAt: roundNumber * 1_000,
            endedAt: roundNumber * 1_000 + 500,
            players: [{ playerId: "p", userId, name: userId, score }],
          });
        const original = new GameRecordService(options);
        original.record(play(1, "a", 1));
        await original.close();
        const { id } = only(repository);
        const middle = new GameRecordService(options);
        middle.restoreRoom(room);
        middle.reconcileReplays([game], 2_000);
        middle.record(play(1, "a", 100));
        middle.record(play(2, "b", 2));
        await middle.close();
        expect(repository.rows.size).toBe(1);
        expect(only(repository).rounds.map(({ number }) => number)).toEqual([1, 2]);
        expect(await repository.listReplayRounds(id, "a")).toBeNull();
        const current = new GameRecordService(options);
        current.restoreRoom(room);
        current.reconcileReplays([game], 3_000);
        current.record(play(3, "a", 4));
        current.record(play(4, "b", 8));
        current.finishRoom({ ...room, endedAt: 5_000 });
        current.record(play(5, "b", 100));
        await current.close();
        expect(repository.rows.size).toBe(1);
        expect(only(repository)).toMatchObject({ id, roundCount: 4, endedAt: new Date(5_000) });
        expect(only(repository).players).toEqual(
          expect.arrayContaining([
            { playerId: "p", userId: "a", name: "a", score: 5 },
            { playerId: "p#2", userId: "b", name: "b", score: 10 },
          ])
        );
        expect(only(repository).players).toHaveLength(2);
        const visible = async (userId: string) =>
          (await repository.listReplayRounds(id, userId))?.rounds.map(({ number }) => number);
        expect(await visible("a")).toEqual([1, 3]);
        expect(await visible("b")).toEqual([2, 4]);
      });

    test("恢复读取挂起期间连续结算再关房，先按序累计，等核对完成才解封", async () => {
      const repository = new MemoryGameRecordRepository();
      const options = { repository, logger: new EventLogger(() => {}) };
      const old = new GameRecordService(options);
      const room = round();
      old.record(room);
      await old.close();
      const { id } = only(repository);
      const current = new GameRecordService(options);
      const read = Promise.withResolvers<void>();
      const checked = Promise.withResolvers<void>();
      const saved = Promise.withResolvers<void>();
      const load = repository.loadRestoredRoom.bind(repository);
      const save = repository.save.bind(repository);
      const snapshots: number[][] = [];
      let reads = 0;
      repository.loadRestoredRoom = async (identity) => {
        reads++;
        await read.promise;
        return load(identity);
      };
      repository.save = async (record, item) => {
        await save(record, item);
        if (item)
          snapshots.push([record.roundCount, record.players[0]!.score, record.endedAt.getTime()]);
        if (item?.number === 3) saved.resolve();
      };
      repository.reconcileReplays = () => checked.promise;
      current.restoreRoom(room);
      current.reconcileReplays(["faker"], 3_000);
      current.record(round({ roundNumber: 2, endedAt: 4_000 }));
      current.record(round({ roundNumber: 3, endedAt: 5_000 }));
      expect(current.unreconciledRooms()).toHaveLength(1);
      current.finishRoom({ ...room, endedAt: 9_000 });
      expect(reads).toBe(1);
      expect(snapshots).toEqual([]);
      read.resolve();
      await saved.promise;
      expect(snapshots).toEqual([
        [2, 2, 4_000],
        [3, 3, 5_000],
      ]);
      expect(repository.pending.has(id)).toBe(true);
      checked.resolve();
      await current.close();
      expect(repository.pending.size).toBe(0);
      expect(only(repository).endedAt.getTime()).toBe(9_000);
      expect(reads).toBe(1);
    });

    test("恢复读取失败不会另起一局，下一回合重新接续，重用房号仍是新局", async () => {
      const repository = new MemoryGameRecordRepository();
      const logs: string[] = [];
      const options = { repository, logger: new EventLogger((message) => logs.push(message)) };
      const before = new GameRecordService(options);
      before.record(round());
      await before.close();
      const { id } = only(repository);
      const after = new GameRecordService(options);
      after.restoreRoom(round());
      after.reconcileReplays(["faker"], 3_000);
      const load = repository.loadRestoredRoom.bind(repository);
      repository.loadRestoredRoom = async () => {
        throw new Error("记录读不到");
      };
      after.record(round({ roundNumber: 2 }));
      await after.close();
      expect(repository.rows.size).toBe(1);
      expect(logs.some((message) => message.includes("对局记录写入失败"))).toBe(true);
      repository.loadRestoredRoom = load;
      after.record(round({ roundNumber: 3 }));
      after.finishRoom({ ...round(), endedAt: 7_000 });
      after.record(round({ roomCreatedAt: 8_000, startedAt: 9_000, endedAt: 10_000 }));
      await after.close();
      expect(repository.rows.size).toBe(2);
      expect(repository.rows.get(id)?.rounds.map(({ number }) => number)).toEqual([1, 3]);
      expect(repository.pending.has(id)).toBe(false);
      expect(repository.pending.size).toBe(1);
    });

    test("快照恢复前还没结算过，接续时新建记录，关房时释放", async () => {
      const repository = new MemoryGameRecordRepository();
      const service = new GameRecordService({ repository, logger: new EventLogger(() => {}) });
      service.restoreRoom(round());
      service.reconcileReplays(["faker"], 800);
      service.record(round());
      service.finishRoom({ ...round(), endedAt: 4_000 });
      await service.close();
      expect(repository.rows.size).toBe(1);
      expect(only(repository).rounds.map(({ number }) => number)).toEqual([1]);
      expect(repository.pending.size).toBe(0);
    });

    test("结算、进程排空和同号新房都不公开回放，恢复后无新回合仍在关房时开放", async () => {
      const repository = new MemoryGameRecordRepository();
      const options = { repository, logger: new EventLogger(() => {}) };
      const old = new GameRecordService(options);
      const room = round({ players: [{ playerId: "p1", userId: "u", name: "玩家", score: 1 }] });
      old.record(room);
      await old.close();
      const id = only(repository).id;
      const page = { userId: "u", limit: 10, offset: 0 };
      expect(await repository.get(id)).not.toBeNull();
      expect(await repository.listReplays(page)).toEqual({ items: [], total: 0 });
      expect(await repository.listReplayRounds(id, "u")).toBeNull();
      expect(await repository.getReplayRound(id, "u", 1)).toBeNull();
      const restored = new GameRecordService(options);
      restored.restoreRoom(room);
      restored.reconcileReplays(["faker"], 4_000);
      expect(restored.unreconciledRooms()).toEqual([room]);
      restored.finishRoom({ ...room, roomCreatedAt: 5_000, endedAt: 6_000 });
      await restored.close();
      expect(restored.unreconciledRooms()).toEqual([]);
      expect(await repository.listReplays(page)).toEqual({ items: [], total: 0 });
      restored.finishRoom({ ...room, endedAt: 7_000 });
      await restored.close();
      expect((await repository.listReplays(page)).total).toBe(1);
      expect(await repository.listReplayRounds(id, "u")).not.toBeNull();
      expect(await repository.getReplayRound(id, "u", 1)).not.toBeNull();
      expect(await repository.getReplayRound(id, "other", 1)).toBeNull();
    });

    test("升级核对失败仍按快照挡住旧回放，直到对应房间真的关闭", async () => {
      const repository = new MemoryGameRecordRepository();
      repository.reconcileReplays = async () => {
        throw new Error("补记封存失败");
      };
      const service = new GameRecordService({ repository, logger: new EventLogger(() => {}) });
      const room = { game: "cee", roomId: "1234", roomCreatedAt: 1000 } as const;
      service.restoreRoom(room);
      service.reconcileReplays(["cee"], 4_000);
      await service.close();
      expect(service.unreconciledRooms()).toEqual([room]);
      service.finishRoom({ ...room, endedAt: 7000 });
      expect(service.unreconciledRooms()).toEqual([]);
      await service.close();
    });

    test("未恢复的上次房间只由负责该游戏的进程收尾，不影响本次新建的房间", async () => {
      const repository = new MemoryGameRecordRepository();
      const service = new GameRecordService({ repository, logger: new EventLogger(() => {}) });
      service.record(round());
      service.record(round({ roomCreatedAt: 6_000, startedAt: 7_000, endedAt: 8_000 }));
      await service.close();
      service.reconcileReplays(["cee"], 4_000);
      await service.close();
      expect(repository.pending.size).toBe(2);
      service.reconcileReplays(["faker"], 4_000);
      await service.close();
      expect(repository.pending.size).toBe(1);
      expect(repository.pending.has(only(repository).id)).toBe(false);
    });

    const seat = (playerId: string, userId: string | null, name: string, score: number) => ({
      playerId,
      userId,
      name,
      score,
    });
    /** 依次打完几个回合，返回按账号看的列表与点进去的回合。 */
    const play = async (rounds: Array<GameRoundRecord["players"]>) => {
      const repository = new MemoryGameRecordRepository();
      const service = new GameRecordService({ repository, logger: new EventLogger(() => {}) });
      rounds.forEach((players, index) =>
        service.record(
          round({
            roundNumber: index + 1,
            startedAt: (index + 1) * 1_000,
            endedAt: (index + 1) * 1_000 + 500,
            players,
          })
        )
      );
      service.finishRoom({
        game: "faker",
        roomId: "1234",
        roomCreatedAt: ROOM_CREATED_AT,
        endedAt: 10_000,
      });
      await service.close();
      const replays = new GameReplayService({
        records: repository,
        ranked: { getSeriesAudit: async () => null },
        characters: {
          getCharacters: () => Promise.reject(new Error("用不到")),
          resolveCharacterImage: async () => undefined,
        },
        songs: noReplaySongs,
      });
      return async (userId: string) => {
        const { items } = await replays.list(userId, { limit: 20, offset: 0 });
        const opened = await replays.get(userId, only(repository).id);
        return { items, opened: opened.rounds.map(({ number }) => number) };
      };
    };

    test("中途加入的人只看得到自己在场的回合：回合数、时间、同场的人与得分都不含之前的", async () => {
      const see = await play([
        [seat("a", "ua", "老玩家", 3), seat("b", "ub", "早就走了的人", 5)],
        [seat("a", "ua", "老玩家", 3), seat("b", "ub", "早就走了的人", 5)],
        [seat("a", "ua", "老玩家", 4), seat("c", "uc", "后来的人", 1)],
        [seat("a", "ua", "老玩家", 2), seat("c", "uc", "后来的人", 8)],
      ]);
      const { items, opened } = await see("uc");
      expect(items).toMatchObject([{ roundCount: 2, startedAt: 3_000, endedAt: 4_500 }]);
      expect(items[0]?.players).toEqual([
        { name: "后来的人", score: 9, self: true },
        { name: "老玩家", score: 6, self: false },
      ]);
      expect(opened).toEqual([3, 4]);
      expect((await see("ua")).items[0]?.roundCount).toBe(4);
    });

    test("同一席位换了账号，前后两个账号各自看到自己打的那几回合", async () => {
      const see = await play([
        [seat("a", null, "还没登录", 1)],
        [seat("a", "ua", "先来的", 3)],
        [seat("a", "ub", "后来的", 5)],
        [seat("a", "ua", "先来的", 7)],
      ]);
      const first = await see("ua");
      expect(first.items).toMatchObject([
        { roundCount: 2, players: [{ name: "先来的", score: 10, self: true }] },
      ]);
      expect(first.opened).toEqual([2, 4]);
      const second = await see("ub");
      expect(second.items).toMatchObject([
        { roundCount: 1, players: [{ name: "后来的", score: 5, self: true }] },
      ]);
      expect(second.opened).toEqual([3]);
    });
  });

  test("一回合都没打的房间不落空记录", async () => {
    const repository = new MemoryGameRecordRepository();
    const service = new GameRecordService({ repository, logger: new EventLogger(() => {}) });
    service.finishRoom({ game: "song", roomId: "9999", roomCreatedAt: 100, endedAt: 200 });
    await service.close();
    expect(repository.rows.size).toBe(0);
  });
});

describe("各游戏结算写入对局记录", () => {
  test("谁是卧底：结算一次记一个回合，带胜负、词对与本回合得分；关房时收尾同一局", async () => {
    const { records, finishes, recorder } = capture();
    const { service, advanceTime } = createTestContext({ gameRecorder: recorder });
    const roomId = "8920";
    const host = createConnection(service, "record-host");
    await execute(service, host, {
      id: "create",
      type: "room.create",
      payload: {
        roomId,
        name: "记录房",
        visibility: "public",
        allowSpectators: true,
        userName: "房主",
      },
    });
    // 普通房走真实开局：房主出题，其余四人参赛，出题人中止离场时当场结算。
    const players = [];
    for (let index = 0; index < 4; index += 1) {
      const player = createConnection(service, `record-player-${index}`);
      await execute(service, player, {
        id: `join-${index}`,
        type: "room.join",
        roomId,
        payload: { userName: `玩家${index}` },
      });
      players.push(player);
    }
    for (const [index, player] of [host, ...players].entries()) {
      await execute(service, player, {
        id: `ready-${index}`,
        type: "player.setReady",
        payload: { ready: true },
      });
    }
    await execute(service, host, { id: "advance", type: "game.advancePhase", payload: {} });
    await execute(service, host, {
      id: "questioner",
      type: "game.assignQuestioner",
      payload: { playerId: host.record.playerId! },
    });
    await execute(service, host, {
      id: "words",
      type: "game.submitWords",
      payload: { words: ["苹果", "香蕉"] },
    });
    advanceTime(5_000);
    const questionerId = host.record.playerId;
    await execute(service, host, { id: "leave", type: "room.leave", payload: {} });

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record).toMatchObject({
      game: "faker",
      roomId,
      roundNumber: 1,
      roomCreatedAt: Date.UTC(2026, 3, 10),
    });
    expect(record!.players.length).toBeGreaterThanOrEqual(4);
    expect(record!.players.every((player) => player.userId === null)).toBe(true);
    expect(record!.endedAt).toBeGreaterThanOrEqual(record!.startedAt);
    const roles = record!.summary.roles as Array<{ playerId: string; role: string }>;
    expect(roles.map((item) => item.playerId).sort()).toEqual(
      record!.players.map((player) => player.playerId).sort()
    );
    expect(record!.summary.questionerId).toBe(questionerId);
    const settled = getLastEventPayload<WhoIsFakerRoomSnapshot>(players[0]!, "room.snapshot");
    expect(settled?.summary).not.toHaveProperty("record");

    await service.adminCloseRoom(roomId);
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toMatchObject({
      game: "faker",
      roomId,
      roomCreatedAt: Date.UTC(2026, 3, 10),
    });
    expect(finishes[0]!.endedAt).toBeGreaterThanOrEqual(record!.endedAt);
  });

  test("那个游戏增强房：结算后多次发布只记一个回合，记录登录玩家账号", async () => {
    const { records, recorder } = capture();
    const h = ceeTestHarness({}, undefined, { gameRecorder: recorder });
    const host = await h.create();
    const guest = h.connect("玩家");
    guest.record.account = { userId: "user-guest", image: null };
    await h.send(guest, "cee.room.join", { userName: "玩家" });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(guest, 2);
    await h.guess(host, 1);
    expect(h.snapshot(host).phase).toBe("settled");
    await h.send(host, "cee.chat.send", { text: "结算后聊天" });
    h.advance(1_000);

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record).toMatchObject({
      game: "cee",
      roomId: "1234",
      roundNumber: 1,
      summary: { answer: { id: 1 } },
    });
    expect(record!.roomCreatedAt).toBeLessThanOrEqual(record!.startedAt);
    expect(record!.players.find((player) => player.name === "玩家")?.userId).toBe("user-guest");
    expect(record!.timeline.map((event) => event.type)).toEqual(["guess", "guess"]);
    expect(record!.timeline.at(-1)).toMatchObject({ name: "房主", characterId: 1, correct: true });
    expect(h.snapshot(host).roundSummary).not.toHaveProperty("record");
    expect(record!.summary.seats).toHaveLength(2);
  });

  test("那个游戏增强房：停在结算页时重启几次都不再记一遍，下一回合照常记", async () => {
    const { records, recorder } = capture();
    let h = ceeTestHarness({}, undefined, { gameRecorder: recorder });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 1);
    expect(records).toHaveLength(1);

    const comeBack = async ({ token }: typeof host) => {
      const client = h.connect("回来的人");
      await h.send(client, "cee.room.reconnect", { roomId: "1234", sessionToken: token! });
      return client;
    };
    let back = host;
    for (let restart = 1; restart <= 3; restart += 1) {
      const rooms = structuredClone(h.service.exportSnapshots());
      const savedAt = h.now();
      h.service.close();
      h = ceeTestHarness({}, undefined, { gameRecorder: recorder });
      expect(h.service.restoreSnapshots(rooms, savedAt)).toBe(1);
      back = await comeBack(host);
      expect(h.snapshot(back).phase).toBe("settled");
      expect(records).toHaveLength(1);
      expect(h.snapshot(back).roundSummary).not.toHaveProperty("record");
    }

    const other = await comeBack(guest);
    await h.send(back, "cee.game.next", {});
    await h.ready(other);
    await h.send(back, "cee.game.start", {});
    await h.guess(back, 1);
    expect(records.map(({ roundNumber }) => roundNumber)).toEqual([1, 2]);
    h.service.close();
  });

  test("那个游戏增强房：放弃与超时没有对应的猜测，单独记进时间线", async () => {
    const { records, recorder } = capture();
    const h = ceeTestHarness({}, undefined, { gameRecorder: recorder });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { timeLimit: 30, maxAttempts: 5 });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    h.advance(31_000);
    await h.send(guest, "cee.game.surrender", {});
    await h.guess(host, 1);
    expect(h.snapshot(host).phase).toBe("settled");

    const [record] = records;
    const { timeline } = record!;
    expect(timeline.map((event) => event.type)).toEqual([
      "timeout",
      "timeout",
      "surrender",
      "guess",
    ]);
    expect(timeline[2]).toMatchObject({ playerIds: [guest.record.playerId], used: 0 });
    expect(timeline[0]!.used).toBeGreaterThan(0);
  });
});

describe("测试房不写对局记录", () => {
  test("包装器：测试房的回合与关房收尾被丢弃，普通房原样透传，开关关闭后同号房照常记录", () => {
    const { records, finishes, recorder } = capture();
    let enabled = true;
    const wrapped = skipTestRooms(
      recorder,
      createTestRoomPolicy(() => enabled)
    );
    wrapped.record(round({ roomId: ROOM_ID_TEST_MODE }));
    wrapped.record(round({ roomId: ROOM_ID_TEST_MODE.toLowerCase() }));
    wrapped.finishRoom({ game: "song", roomId: ROOM_ID_TEST_MODE, roomCreatedAt: 1, endedAt: 2 });
    expect(records).toHaveLength(0);
    expect(finishes).toHaveLength(0);

    wrapped.record(round({ roomId: "1234" }));
    wrapped.finishRoom({ game: "song", roomId: "1234", roomCreatedAt: 1, endedAt: 2 });
    expect(records).toHaveLength(1);
    expect(finishes).toHaveLength(1);

    // 策略关闭时没有测试房，同号房按普通房记录。
    enabled = false;
    wrapped.record(round({ roomId: ROOM_ID_TEST_MODE }));
    expect(records).toHaveLength(2);
  });

  test("谁是卧底：测试房结算与关房后记录器没有被调用", async () => {
    const { records, finishes, recorder } = capture();
    const { service, advanceTime } = createTestContext({
      gameRecorder: skipTestRooms(recorder, TEST_ROOMS_ON),
    });
    const host = createConnection(service, "record-host");
    await execute(service, host, {
      id: "create",
      type: "room.create",
      payload: {
        roomId: ROOM_ID_TEST_MODE,
        name: "记录房",
        visibility: "public",
        allowSpectators: true,
        userName: "房主",
      },
    });
    await execute(service, host, { id: "bots", type: "test.addBot", payload: { count: 4 } });
    advanceTime(5_000);
    await execute(service, host, {
      id: "over",
      type: "test.jumpToPhase",
      payload: { phase: "gameOver" },
    });
    await service.adminCloseRoom(ROOM_ID_TEST_MODE);
    expect(records).toHaveLength(0);
    expect(finishes).toHaveLength(0);
  });

  test("猜歌：测试房结算与关房后记录器没有被调用，同一流程的普通房照常记录", async () => {
    const clip = { startTime: 12_000, endTime: 24_000 };
    const play = async (roomId: string) => {
      const { records, finishes, recorder } = capture();
      const service = new SonGuessrService({
        musicProvider: songProvider,
        random: { nextInt: () => 0 },
        gameRecorder: skipTestRooms(recorder, TEST_ROOMS_ON),
        testRooms: TEST_ROOMS_ON,
      });
      const host = songConnection(service, "host");
      await createSongRoom(service, host, { roomId });
      const hostId = songLastEvent<SonGuessrPrivateState>(host, "song.game.privateState").playerId;
      // 测试房的出题人自己猜，普通房由另一名玩家猜；都走到本回合结算。
      let guesser = host;
      if (roomId === ROOM_ID_TEST_MODE) {
        await songExecute(service, host, {
          id: "bot",
          type: "song.test.addBot",
          roomId,
          payload: { count: 1 },
        });
      } else {
        guesser = songConnection(service, "guest");
        await songExecute(service, guesser, {
          id: "join",
          type: "song.room.join",
          roomId,
          payload: { userName: "玩家" },
        });
        await songExecute(service, guesser, {
          id: "ready",
          type: "song.player.setReady",
          roomId,
          payload: { ready: true },
        });
      }
      await songExecute(service, host, {
        id: "start",
        type: "song.game.start",
        roomId,
        payload: {},
      });
      await songExecute(service, host, {
        id: "choose",
        type: "song.game.chooseSubmitter",
        roomId,
        payload: { playerId: hostId },
      });
      await songExecute(service, host, {
        id: "submit",
        type: "song.game.submitSong",
        roomId,
        payload: { songId: "answer", clip },
      });
      await songExecute(service, guesser, {
        id: "audio",
        type: "song.game.audioReady",
        roomId,
        payload: { roundNumber: 1 },
      });
      await songExecute(service, guesser, {
        id: "guess",
        type: "song.game.guess",
        roomId,
        payload: { songId: "answer" },
      });
      await service.adminCloseRoom(roomId);
      return { records, finishes };
    };

    const plain = await play("1234");
    expect(plain.records).toHaveLength(1);
    // 出题人切的是哪一段也记下来，回放放的就是它。
    expect(plain.records[0]).toMatchObject({
      game: "song",
      roomId: "1234",
      summary: { song: { clip } },
    });
    expect(plain.finishes).toHaveLength(1);

    const test = await play(ROOM_ID_TEST_MODE);
    expect(test.records).toHaveLength(0);
    expect(test.finishes).toHaveLength(0);
  });

  test("那个游戏增强房：测试房结算与关房后记录器没有被调用", async () => {
    const { records, finishes, recorder } = capture();
    const h = ceeTestHarness({}, undefined, {
      roomId: ROOM_ID_TEST_MODE,
      gameRecorder: skipTestRooms(recorder, TEST_ROOMS_ON),
    });
    try {
      const host = await h.create();
      await h.configure(host, {});
      await h.send(host, "cee.game.start", {});
      await h.guess(host, 1);
      expect(h.snapshot(host).phase).toBe("settled");
      h.advance(1_000);
      h.service.adminCloseRoom(ROOM_ID_TEST_MODE);
      expect(records).toHaveLength(0);
      expect(finishes).toHaveLength(0);
    } finally {
      h.service.close();
    }
  });
});
