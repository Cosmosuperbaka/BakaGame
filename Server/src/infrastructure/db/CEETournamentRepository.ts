// ==================== 赛事的 MySQL 存储 ====================
import { and, asc, count, desc, eq, exists, like, lt, or, sql, type SQL } from "drizzle-orm";
import type {
  CEETournamentCard,
  CEETournamentRow,
} from "../../application/tournament/CEETournamentListing";
import type {
  CEETournamentArchiveQuery,
  CEETournamentBatch,
  CEETournamentFolder,
  CEETournamentSaved,
  CEETournamentSearch,
  CEETournamentStore,
} from "../../application/tournament/CEETournamentStore";
import type { CEETournamentEvent } from "../../domain/tournament/CEETournamentEvents";
import type { CEETournamentRecord } from "../../domain/tournament/CEETournamentRecord";
import type { CEETournamentDuty } from "../../shared/CEETournament";
import {
  checkCEETournamentEvent,
  checkCEETournamentRecord,
  checkCEETournamentStats,
  checkCEETournamentWallet,
  readCEETournament,
  readCEETournamentEvents,
  readCEETournaments,
  unpackCEETournamentEvents,
  type CEETournamentRawRow,
} from "./CEETournamentCodec";
import type { Database } from "./Database";
import { escapeLike } from "./FtsQuery";
import {
  ceeTournament,
  ceeTournamentEvent,
  ceeTournamentStat,
  ceeTournamentWallet,
} from "./Schema";
import { inBatches } from "./SqlHelpers";

/** 一条语句最多写几行：平时一次一两行，连不上库时攒下的分批发。 */
const SAVE_BATCH = 200;
/** 整场只读一个快照，按序号分块使每块压缩前的大小不随场长增长。 */
const EVENT_BLOCK_SIZE = 64;
/** 删除赛事时一条语句最多清几行：托管库限制单个事务的大小，不能一口气删完。 */
const PURGE_BATCH = 1_000;
/** 已经有这一行就换成这次要写的。上一次可能已经写成、只是没收到回音，重写一遍结果不变。 */
const incoming = (column: string) => sql`values(${sql.raw(`\`${column}\``)})`;

/** 摘抄的各列都从同一份记录来；写之前按读取时的格式核对，写得进去的就一定读得出来。 */
const columnsOf = ({ record, card, people }: CEETournamentRow) => ({
  title: card.title,
  ownerUserId: record.ownerAccountId,
  finished: card.phase === "finished",
  official: card.official,
  listed: card.visibility === "public",
  endAt: new Date(card.endAt),
  record: checkCEETournamentRecord(record),
  card,
  people,
});

export class CEETournamentRepository implements CEETournamentStore {
  constructor(
    private readonly database: Database,
    /** 只读写自己部署环境的赛事。 */
    private readonly environment: string
  ) {
    if (!environment.trim()) throw new Error("赛事部署环境不能为空");
  }

  private own(tournamentId: string) {
    return and(eq(ceeTournament.id, tournamentId), eq(ceeTournament.environment, this.environment));
  }

  /** 选出来的赛事，连同它们的选手数据与钱包。 */
  private async read(chosen: SQL | undefined): Promise<CEETournamentRawRow[]> {
    const db = await this.database.client();
    const [rows, stats, wallets] = await Promise.all([
      db
        .select({ id: ceeTournament.id, record: ceeTournament.record })
        .from(ceeTournament)
        .where(chosen),
      db
        .select({ tournamentId: ceeTournamentStat.tournamentId, stats: ceeTournamentStat.stats })
        .from(ceeTournamentStat)
        .innerJoin(ceeTournament, eq(ceeTournament.id, ceeTournamentStat.tournamentId))
        .where(chosen),
      db
        .select({
          tournamentId: ceeTournamentWallet.tournamentId,
          userId: ceeTournamentWallet.userId,
          wallet: ceeTournamentWallet.wallet,
        })
        .from(ceeTournamentWallet)
        .innerJoin(ceeTournament, eq(ceeTournament.id, ceeTournamentWallet.tournamentId))
        .where(chosen),
    ]);
    return rows.map((row) => ({
      ...row,
      stats: stats.filter((entry) => entry.tournamentId === row.id).map((entry) => entry.stats),
      wallets: wallets.filter((entry) => entry.tournamentId === row.id),
    }));
  }

  async loadActive() {
    return readCEETournaments(
      await this.read(
        and(eq(ceeTournament.environment, this.environment), eq(ceeTournament.finished, false))
      )
    );
  }

  async load(tournamentId: string): Promise<CEETournamentSaved | null> {
    const [row] = await this.read(this.own(tournamentId));
    return row ? readCEETournament(row) : null;
  }

  check(record: CEETournamentRecord): void {
    checkCEETournamentRecord(record);
  }

  async insert(row: CEETournamentRow): Promise<void> {
    const db = await this.database.client();
    await db.insert(ceeTournament).values({
      id: row.record.id,
      environment: this.environment,
      createdAt: new Date(row.record.createdAt),
      ...columnsOf(row),
    });
  }

  async save(
    tournamentId: string,
    { row, events, stats, wallets }: CEETournamentBatch
  ): Promise<void> {
    const columns = row && columnsOf(row);
    const log = events.map(({ matchId, seq, event }) => ({
      matchId,
      seq,
      tournamentId,
      event: checkCEETournamentEvent(event),
    }));
    const played = stats.map((entry) => ({
      matchId: entry.matchId,
      tournamentId,
      stats: checkCEETournamentStats(entry),
    }));
    const purses = [...wallets].map(([userId, wallet]) => ({
      tournamentId,
      userId,
      wallet: checkCEETournamentWallet(wallet),
    }));
    const db = await this.database.client();
    await db.transaction(async (tx) => {
      if (columns) {
        const [{ affectedRows }] = await tx
          .update(ceeTournament)
          .set(columns)
          .where(this.own(tournamentId));
        if (affectedRows !== 1) throw new Error("赛事已经不在库里，没有写入");
      }
      for (const batch of inBatches(log, SAVE_BATCH))
        await tx
          .insert(ceeTournamentEvent)
          .values(batch)
          .onDuplicateKeyUpdate({ set: { event: incoming("event") } });
      for (const batch of inBatches(played, SAVE_BATCH))
        await tx
          .insert(ceeTournamentStat)
          .values(batch)
          .onDuplicateKeyUpdate({ set: { stats: incoming("stats") } });
      for (const batch of inBatches(purses, SAVE_BATCH))
        await tx
          .insert(ceeTournamentWallet)
          .values(batch)
          .onDuplicateKeyUpdate({ set: { wallet: incoming("wallet") } });
    });
  }

  async remove(tournamentId: string): Promise<void> {
    const db = await this.database.client();
    // 空环境永远不是可用的部署环境。单条语句抹掉正文和名册、退出所有正常查询，
    // 仍占着全局唯一编号，重启后也能确认剩余三张表里的数据归谁清理。
    await db
      .update(ceeTournament)
      .set({
        environment: "",
        title: "",
        ownerUserId: "",
        listed: false,
        finished: true,
        record: { removedFrom: this.environment },
        card: {},
        people: {},
      })
      .where(this.own(tournamentId));
  }

  async purgeRemoved(stopping: () => boolean): Promise<void> {
    const db = await this.database.client();
    const removed = and(
      eq(ceeTournament.environment, ""),
      sql`json_unquote(json_extract(${ceeTournament.record}, '$.removedFrom')) = ${this.environment}`
    );
    const rows = await db.select({ id: ceeTournament.id }).from(ceeTournament).where(removed);
    for (const { id } of rows) {
      const marked = and(eq(ceeTournament.id, id), removed);
      const owned = exists(db.select({ id: ceeTournament.id }).from(ceeTournament).where(marked));
      for (const table of [ceeTournamentEvent, ceeTournamentStat, ceeTournamentWallet]) {
        let purged = PURGE_BATCH;
        while (purged === PURGE_BATCH) {
          if (stopping()) return;
          const [result] = await db
            .delete(table)
            .where(and(eq(table.tournamentId, id), owned))
            .limit(PURGE_BATCH);
          purged = result.affectedRows;
        }
      }
      if (stopping()) return;
      await db.delete(ceeTournament).where(marked);
    }
  }

  async events(matchId: string): Promise<CEETournamentEvent[]> {
    const db = await this.database.client();
    const { seq, event } = ceeTournamentEvent;
    const chosen = eq(ceeTournamentEvent.matchId, matchId);
    const blocks = await db
      .select({
        size: count(),
        packed: sql<unknown>`compress(cast(json_arrayagg(json_array(${seq}, ${event})) as char character set utf8mb4))`,
      })
      .from(ceeTournamentEvent)
      .where(chosen)
      .groupBy(sql`${seq} div ${EVENT_BLOCK_SIZE}`);
    // 不支持压缩的库会返回 NULL。只在解包失败时整场改读原行，查询超时交给统一的语句守卫。
    const rows =
      unpackCEETournamentEvents(blocks) ??
      (await db.select({ seq, event }).from(ceeTournamentEvent).where(chosen).orderBy(asc(seq)));
    return readCEETournamentEvents(rows);
  }

  async archive({ official, accountId, before, limit }: CEETournamentArchiveQuery) {
    const { id, card, people, listed, endAt } = ceeTournament;
    // 键要加引号：账号编号里可能有路径语法里有含义的字符。
    const mine = accountId === null ? null : `$.${JSON.stringify(accountId)}`;
    const db = await this.database.client();
    const rows = await db
      .select({
        card,
        duties:
          mine === null
            ? sql<null>`null`
            : sql<CEETournamentDuty[] | null>`json_extract(${people}, ${mine})`,
      })
      .from(ceeTournament)
      .where(
        and(
          eq(ceeTournament.environment, this.environment),
          eq(ceeTournament.finished, true),
          official ? eq(ceeTournament.official, true) : undefined,
          mine === null
            ? eq(listed, true)
            : or(eq(listed, true), sql`json_contains_path(${people}, 'one', ${mine})`),
          before
            ? or(
                lt(endAt, new Date(before.endAt)),
                and(eq(endAt, new Date(before.endAt)), lt(id, before.id))
              )
            : undefined
        )
      )
      .orderBy(desc(endAt), desc(id))
      .limit(limit);
    return rows.map((row) => ({ card: row.card as CEETournamentCard, duties: row.duties ?? [] }));
  }

  async search({ query, finished, official, offset, limit }: CEETournamentSearch) {
    const chosen = and(
      eq(ceeTournament.environment, this.environment),
      query === null
        ? undefined
        : or(eq(ceeTournament.id, query), like(ceeTournament.title, `%${escapeLike(query)}%`)),
      finished === null ? undefined : eq(ceeTournament.finished, finished),
      official === null ? undefined : eq(ceeTournament.official, official)
    );
    const db = await this.database.client();
    const [items, [counted]] = await Promise.all([
      this.folders(db, chosen, offset, limit),
      db.select({ total: count() }).from(ceeTournament).where(chosen),
    ]);
    return { items, total: counted?.total ?? 0 };
  }

  async find(tournamentId: string): Promise<CEETournamentFolder | null> {
    const db = await this.database.client();
    const [folder] = await this.folders(db, this.own(tournamentId), 0, 1);
    return folder ?? null;
  }

  private async folders(
    db: Awaited<ReturnType<Database["client"]>>,
    chosen: SQL | undefined,
    offset: number,
    limit: number
  ): Promise<CEETournamentFolder[]> {
    const { id, card, ownerUserId, createdAt } = ceeTournament;
    const rows = await db
      .select({ card, ownerUserId, createdAt })
      .from(ceeTournament)
      .where(chosen)
      .orderBy(desc(createdAt), desc(id))
      .limit(limit)
      .offset(offset);
    return rows.map((row) => ({
      card: row.card as CEETournamentCard,
      ownerAccountId: row.ownerUserId,
      createdAt: row.createdAt.getTime(),
    }));
  }
}
