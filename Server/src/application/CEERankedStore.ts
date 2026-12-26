import { CEE_RANKED_RULESET } from "../shared/CEERanked";
import type { CEEGuessClientType } from "./CEEAntiCheatSignals";
import { ceeRankedHandicapAccepts, type CEERankedBotSample } from "./CEERankedHandicap";

/**
 * 排位审计的存储端口：一场系列赛（三局两胜）结算后的全部流水。
 *
 * 与通用对局记录分开，只写不改不删；只有评级一行是 upsert。写失败一律抛出，
 * 由调用方重试——审计缺一条比多一条更难解释。
 */

export interface CEERankedRatingRecord {
  userId: string;
  rating: number;
  rd: number;
  seriesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  lastPlayedAt: number | null;
}

export type CEERankedSeriesEndReasonRecord = "completed" | "exit" | "offline";
export type CEERankedGameEndReasonRecord = "solved" | "surrender" | "draw";

export interface CEERankedSeriesRecord {
  id: string;
  ruleset: string;
  tier: string;
  answerIds: number[];
  startedAt: number;
  endedAt: number;
  endReason: CEERankedSeriesEndReasonRecord;
  rated: boolean;
  /** 不计分的原因；计分为 null。现行规则下排位一律计分，历史记录里可能留有旧原因。 */
  unratedReason: string | null;
  bot: boolean;
  /** placement：定级期直开的人机；manual/auto：排队后主动或兜底进人机。 */
  botEntry: "manual" | "auto" | "placement" | null;
}

export interface CEERankedSeriesPlayerRecord {
  seat: 0 | 1;
  /** 人机席位为 null；真人账号注销后也置空，行本身保留。 */
  userId: string | null;
  name: string;
  clientType: CEEGuessClientType | null;
  clientVersion: string | null;
  botPersona: string | null;
  botTargetRating: number | null;
  /** 生成人机强度（爱噶则含思考时长）时真正用的分数；与计分的 botTargetRating 可差一个校准偏差。 */
  botStrengthRating: number | null;
  queueWaitMs: number | null;
  points: number;
  score: 0 | 0.5 | 1;
  placement: boolean;
  ratingBefore: number | null;
  ratingAfter: number | null;
  rdBefore: number | null;
  rdAfter: number | null;
}

export interface CEERankedGameRecord {
  number: number;
  answerCharacterId: number;
  answerName: string;
  /** 平局或未完成的一局没有胜方。 */
  winnerSeat: 0 | 1 | null;
  endReason: CEERankedGameEndReasonRecord;
  /** 两个席位各自的出手次数。 */
  attempts: [number, number];
  overtime: boolean;
  startedAt: number;
  endedAt: number;
}

export interface CEERankedGuessRecord {
  gameNumber: number;
  seat: 0 | 1;
  attempt: number;
  characterId: number;
  characterName: string;
  correct: boolean;
  createdAt: number;
  clientType: CEEGuessClientType | null;
  /** 提交时的检索证据。真人未检索时刻为 null、命中为 false，人机两者均为 null。 */
  searchedAt: number | null;
  searchMatched: boolean | null;
}

export interface CEERankedSettlementRecord {
  series: CEERankedSeriesRecord;
  players: [CEERankedSeriesPlayerRecord, CEERankedSeriesPlayerRecord];
  games: CEERankedGameRecord[];
  guesses: CEERankedGuessRecord[];
  /** 需要写回的真人评级（0～2 行）。 */
  ratings: CEERankedRatingRecord[];
}

export interface CEERankedHistoryRecord {
  seriesId: string;
  endedAt: number;
  tier: string;
  rated: boolean;
  opponentName: string;
  opponentIsBot: boolean;
  selfPoints: number;
  opponentPoints: number;
  score: 0 | 0.5 | 1;
  placement: boolean;
  ratingBefore: number | null;
  ratingAfter: number | null;
}

/** 排行榜一行：名字取账号当前昵称。 */
export interface CEERankedLeaderboardRecord {
  userId: string;
  name: string;
  rating: number;
  wins: number;
  losses: number;
  seriesPlayed: number;
}

export interface CEERankedSeriesAudit {
  series: CEERankedSeriesRecord;
  players: CEERankedSeriesPlayerRecord[];
  games: CEERankedGameRecord[];
  guesses: CEERankedGuessRecord[];
}

export interface CEERankedStore {
  getRating(userId: string): Promise<CEERankedRatingRecord | null>;
  /** 单事务写入一场系列赛的全部审计行并 upsert 评级；失败抛出。 */
  saveSettlement(record: CEERankedSettlementRecord): Promise<void>;
  /** 本账号的系列赛，按结束时间倒序；before 给定时只取结束时间早于它的；limit 夹到 [1, 50]。 */
  listHistory(userId: string, limit: number, before?: number): Promise<CEERankedHistoryRecord[]>;
  /**
   * 全服排行：只取场数达到 minSeries（打满定级赛）且未被封禁的账号，按分数倒序、同分按场数倒序；
   * limit 夹到 [1, 100]。
   */
  listLeaderboard(minSeries: number, limit: number): Promise<CEERankedLeaderboardRecord[]>;
  /**
   * 与 listLeaderboard 同口径的总人数，以及分数严格高于 rating 的人数（用来给榜外的本人算名次）；
   * 不给 rating 时 above 为 0。
   */
  countLeaderboard(minSeries: number, rating?: number): Promise<{ above: number; total: number }>;
  /** 审计：本账号参与过的系列赛，按结束时间倒序；before 给定时只取结束时间早于它的；limit 夹到 [1, 100]。 */
  listSeriesByUser(
    userId: string,
    limit: number,
    before?: number
  ): Promise<CEERankedSeriesRecord[]>;
  /** 审计：一场系列赛的全部行；不存在为 null。games 按局号、guesses 按 (局号, 出手时刻, 席位, 第几次) 排序。 */
  getSeriesAudit(seriesId: string): Promise<CEERankedSeriesAudit | null>;
  /** 人机校准样本：只取计分时的人机系列赛，按结束时间倒序；limit 夹到 [1, 1000]。 */
  listRecentBotSamples(limit: number): Promise<CEERankedBotSample[]>;
}

/** 测试与无库夹具用的内存实现，语义与 MySQL 适配一致（含 upsert 与历史推导）。 */
export class InMemoryCEERankedStore implements CEERankedStore {
  private readonly ratings = new Map<string, CEERankedRatingRecord>();
  private readonly settled: CEERankedSettlementRecord[] = [];

  async getRating(userId: string): Promise<CEERankedRatingRecord | null> {
    const rating = this.ratings.get(userId);
    return rating ? { ...rating } : null;
  }

  async saveSettlement(record: CEERankedSettlementRecord): Promise<void> {
    // 与 MySQL 适配同口径：系列赛主键重复即整笔失败，不重复追加。
    if (this.settled.some((item) => item.series.id === record.series.id))
      throw new Error(`系列赛 ${record.series.id} 已经结算过`);
    this.settled.push(copySettlement(record));
    for (const rating of record.ratings) this.ratings.set(rating.userId, { ...rating });
  }

  async listHistory(
    userId: string,
    limit: number,
    before?: number
  ): Promise<CEERankedHistoryRecord[]> {
    const capped = Math.min(Math.max(limit, 1), 50);
    const rows: CEERankedHistoryRecord[] = [];
    for (const item of this.byEndedAtDesc()) {
      if (before !== undefined && item.series.endedAt >= before) continue;
      const self = item.players.find((player) => player.userId === userId);
      const opponent = item.players.find(
        (player) => self !== undefined && player.seat !== self.seat
      );
      if (!self || !opponent) continue;
      rows.push({
        seriesId: item.series.id,
        endedAt: item.series.endedAt,
        tier: item.series.tier,
        rated: item.series.rated,
        opponentName: opponent.name,
        opponentIsBot: opponent.userId === null && opponent.botPersona !== null,
        selfPoints: self.points,
        opponentPoints: opponent.points,
        score: self.score,
        placement: self.placement,
        ratingBefore: self.ratingBefore,
        ratingAfter: self.ratingAfter,
      });
      if (rows.length === capped) break;
    }
    return rows;
  }

  async listLeaderboard(minSeries: number, limit: number): Promise<CEERankedLeaderboardRecord[]> {
    const capped = Math.min(Math.max(limit, 1), 100);
    return this.leaderboardRows(minSeries).slice(0, capped);
  }

  async countLeaderboard(
    minSeries: number,
    rating?: number
  ): Promise<{ above: number; total: number }> {
    const rows = this.leaderboardRows(minSeries);
    const above = rating === undefined ? 0 : rows.filter((row) => row.rating > rating).length;
    return { above, total: rows.length };
  }

  /** 内存实现没有账号表：名字取该账号最近一场结算时的席位名，封禁不在这里建模。 */
  private leaderboardRows(minSeries: number): CEERankedLeaderboardRecord[] {
    const names = new Map<string, string>();
    for (const item of [...this.byEndedAtDesc()].reverse())
      for (const player of item.players) if (player.userId) names.set(player.userId, player.name);
    return [...this.ratings.values()]
      .filter((rating) => rating.seriesPlayed >= minSeries)
      .sort((a, b) => b.rating - a.rating || b.seriesPlayed - a.seriesPlayed)
      .map((rating) => ({
        userId: rating.userId,
        name: names.get(rating.userId) ?? rating.userId,
        rating: rating.rating,
        wins: rating.wins,
        losses: rating.losses,
        seriesPlayed: rating.seriesPlayed,
      }));
  }

  async listSeriesByUser(
    userId: string,
    limit: number,
    before?: number
  ): Promise<CEERankedSeriesRecord[]> {
    const capped = Math.min(Math.max(limit, 1), 100);
    return this.byEndedAtDesc()
      .filter(
        (item) =>
          item.players.some((player) => player.userId === userId) &&
          (before === undefined || item.series.endedAt < before)
      )
      .slice(0, capped)
      .map((item) => item.series);
  }

  async getSeriesAudit(seriesId: string): Promise<CEERankedSeriesAudit | null> {
    const item = this.settled.find((entry) => entry.series.id === seriesId);
    if (!item) return null;
    return {
      series: item.series,
      players: item.players,
      games: [...item.games].sort((a, b) => a.number - b.number),
      guesses: [...item.guesses].sort(
        (a, b) =>
          a.gameNumber - b.gameNumber ||
          a.createdAt - b.createdAt ||
          a.seat - b.seat ||
          a.attempt - b.attempt
      ),
    };
  }

  async listRecentBotSamples(limit: number): Promise<CEERankedBotSample[]> {
    const capped = Math.min(Math.max(limit, 1), 1_000);
    const rows: CEERankedBotSample[] = [];
    for (const item of this.byEndedAtDesc()) {
      // 强度分的口径随规则版本变，旧版本的样本不能拿来推现在的偏差。
      if (!item.series.bot || !item.series.rated || item.series.ruleset !== CEE_RANKED_RULESET)
        continue;
      const sample = ceeRankedBotSampleOf(item.players);
      // 与 MySQL 适配同口径：校准窗口不收的样本先筛掉，再计入条数上限。
      if (!sample || !ceeRankedHandicapAccepts(sample)) continue;
      rows.push(sample);
      if (rows.length === capped) break;
    }
    return rows;
  }

  private byEndedAtDesc(): CEERankedSettlementRecord[] {
    return [...this.settled].sort((a, b) => b.series.endedAt - a.series.endedAt);
  }
}

/** 存副本：调用方复用同一个对象结算下一场时，不能改写已经落进去的历史。 */
const copySettlement = (record: CEERankedSettlementRecord): CEERankedSettlementRecord => ({
  series: { ...record.series, answerIds: [...record.series.answerIds] },
  players: [{ ...record.players[0] }, { ...record.players[1] }],
  games: record.games.map((game) => ({
    ...game,
    attempts: [game.attempts[0], game.attempts[1]],
  })),
  guesses: record.guesses.map((guess) => ({ ...guess })),
  ratings: record.ratings.map((rating) => ({ ...rating })),
});

/**
 * 从一场人机系列赛的两个席位还原校准样本。
 *
 * 校准要的是「赛前分 vs 实际战绩」，缺赛前 μ/φ、旧数据没有强度列或账号已注销的行一律不参与。
 * 定级与偏差的筛选在校准窗口里统一做（`ceeRankedHandicapAccepts`）。
 */
export function ceeRankedBotSampleOf(
  players: readonly CEERankedSeriesPlayerRecord[]
): CEERankedBotSample | null {
  const bot = players.find((player) => player.userId === null);
  const human = players.find((player) => player.userId !== null);
  if (!bot || !human || human.userId === null || bot.botPersona === null) return null;
  if (human.ratingBefore === null || human.rdBefore === null || bot.botStrengthRating === null)
    return null;
  return {
    group: bot.botPersona === "aiga" ? "aiga" : "regular",
    userId: human.userId,
    placement: human.placement,
    playerRating: human.ratingBefore,
    playerRd: human.rdBefore,
    strengthRating: bot.botStrengthRating,
    score: human.score,
  };
}
