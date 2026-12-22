import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import type {
  CEEAntiCheatReview,
  CEEAntiCheatReviewBoard,
  CEEAntiCheatReviewItem,
  CEEAntiCheatReviewQuery,
  CEEAntiCheatReviewQueue,
  CEEAntiCheatReviewStatus,
  CEEUnitFeatures,
} from "../../application/CEEAntiCheatSignals";
import { CEE_ANTI_CHEAT_AGGREGATE_MAX_ITEMS } from "../../application/CEEAntiCheatSignals";
import type { Database } from "./Database";
import { ceeAntiCheatReview } from "./Schema";

/**
 * CEE 反作弊人工复核队列。
 *
 * 这张表存的是「值得人看一眼」的候选，不是结论：写入只由服务端可观测特征触发，
 * 是否处置全部由人在队列里判断。因此这里没有封禁、没有扣分，也没有任何自动动作。
 * 端口定义（写 / 读 / 状态）都在 `application/CEEAntiCheatSignals`，这里只是 MySQL 适配。
 */
export class AntiCheatReviewRepository implements CEEAntiCheatReviewQueue, CEEAntiCheatReviewBoard {
  constructor(
    private readonly database: Database,
    private readonly onWarn: (message: string, context?: Record<string, unknown>) => void = () => {}
  ) {}
  /** 与对局记录同口径：异步写入，失败只记日志，绝不影响对局本身。 */
  add(review: CEEAntiCheatReview): void {
    this.insert(review).catch((error: unknown) => {
      this.onWarn("反作弊复核条目写入失败", { roomId: review.roomId, error });
    });
  }
  private async insert(review: CEEAntiCheatReview): Promise<void> {
    const db = await this.database.client();
    await db.insert(ceeAntiCheatReview).values({
      id: crypto.randomUUID(),
      roomId: review.roomId,
      roomCreatedAt: new Date(review.roomCreatedAt),
      roundNumber: review.roundNumber,
      playerId: review.playerId,
      playerName: review.playerName,
      userId: review.userId,
      clientType: review.clientType,
      score: review.score,
      reasons: review.reasons,
      features: review.features,
      status: "open",
      createdAt: new Date(review.recordedAt),
    });
  }
  async list(
    options: CEEAntiCheatReviewQuery = {}
  ): Promise<{ items: CEEAntiCheatReviewItem[]; total: number }> {
    const db = await this.database.client();
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);
    const conditions = [];
    if (options.status) conditions.push(eq(ceeAntiCheatReview.status, options.status));
    if (options.since !== undefined)
      conditions.push(gte(ceeAntiCheatReview.createdAt, new Date(options.since)));
    const where = conditions.length ? and(...conditions) : undefined;
    const [rows, totals] = await Promise.all([
      db
        .select()
        .from(ceeAntiCheatReview)
        .where(where)
        .orderBy(desc(ceeAntiCheatReview.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)` })
        .from(ceeAntiCheatReview)
        .where(where),
    ]);
    return {
      items: rows.map((row) => this.toItem(row)),
      total: Number(totals[0]?.total ?? 0),
    };
  }
  async countOpen(): Promise<number> {
    const db = await this.database.client();
    const [row] = await db
      .select({ total: sql<number>`count(*)` })
      .from(ceeAntiCheatReview)
      .where(eq(ceeAntiCheatReview.status, "open"));
    return Number(row?.total ?? 0);
  }
  /**
   * 按队列里已有条目的身份展开近窗条目。
   * 登录的用 `userId`，游客只与其它「同样没有 userId」的同昵称条目比——
   * 昵称撞上某个账号的游客不该被并进那个账号。
   */
  async aggregateFor(itemId: string, since: number): Promise<CEEAntiCheatReviewItem[]> {
    const db = await this.database.client();
    const [base] = await db
      .select({ userId: ceeAntiCheatReview.userId, playerName: ceeAntiCheatReview.playerName })
      .from(ceeAntiCheatReview)
      .where(eq(ceeAntiCheatReview.id, itemId))
      .limit(1);
    if (!base) return [];
    const identity =
      base.userId === null
        ? and(isNull(ceeAntiCheatReview.userId), eq(ceeAntiCheatReview.playerName, base.playerName))
        : eq(ceeAntiCheatReview.userId, base.userId);
    const rows = await db
      .select()
      .from(ceeAntiCheatReview)
      .where(and(identity, gte(ceeAntiCheatReview.createdAt, new Date(since))))
      .orderBy(desc(ceeAntiCheatReview.createdAt))
      .limit(CEE_ANTI_CHEAT_AGGREGATE_MAX_ITEMS);
    return rows.map((row) => this.toItem(row));
  }
  private toItem(row: typeof ceeAntiCheatReview.$inferSelect): CEEAntiCheatReviewItem {
    return {
      id: row.id,
      roomId: row.roomId,
      roomCreatedAt: row.roomCreatedAt.getTime(),
      roundNumber: row.roundNumber,
      playerId: row.playerId,
      playerName: row.playerName,
      userId: row.userId,
      clientType: row.clientType as CEEAntiCheatReviewItem["clientType"],
      recordedAt: row.createdAt.getTime(),
      score: row.score,
      reasons: row.reasons as string[],
      features: row.features as CEEUnitFeatures,
      status: row.status as CEEAntiCheatReviewStatus,
    };
  }
  async exists(id: string): Promise<boolean> {
    const db = await this.database.client();
    const rows = await db
      .select({ id: ceeAntiCheatReview.id })
      .from(ceeAntiCheatReview)
      .where(eq(ceeAntiCheatReview.id, id))
      .limit(1);
    return rows.length > 0;
  }
  async setStatus(id: string, status: CEEAntiCheatReviewStatus): Promise<void> {
    const db = await this.database.client();
    await db.update(ceeAntiCheatReview).set({ status }).where(eq(ceeAntiCheatReview.id, id));
  }
}
