import type { Database } from "bun:sqlite";
import type { BangumiSearchIndex } from "../BangumiSearchIndex";
import type { CEECharacterSupplement } from "../CEEEnrichment";
import type { SubjectUpdaterLogger } from "./UpdaterLogger";

/** 索引待同步的失败次数上限：超过就丢弃（下一轮刷新会重新入队）。 */
const MAX_INDEX_ATTEMPTS = 5;

/** 一类待同步文档：队列表、库里的源表与写索引的方式。 */
type ReadProfile = (id: number) => CEECharacterSupplement;
interface PendingKind {
  label: string;
  table: string;
  key: string;
  select: string;
  write(
    search: BangumiSearchIndex,
    rows: Array<Record<string, unknown>>,
    readProfile?: ReadProfile
  ): Promise<void>;
}

const SUBJECTS: PendingKind = {
  label: "作品",
  table: "bangumi_index_pending",
  key: "subject_id",
  select:
    "SELECT id,name,name_cn,aliases,tags,meta_tags,date,score,rating_count,heat,rank,type FROM subjects",
  write: (search, rows) => search.updateSubjects(rows.map((row) => search.toSubjectDocument(row))),
};

/** 角色：更新器给近期作品补进来的新角色，进 CEE 的角色搜索。 */
const CHARACTERS: PendingKind = {
  label: "角色",
  table: "bangumi_character_index_pending",
  key: "character_id",
  select: "SELECT id,name,name_cn,aliases,comments,collects FROM characters",
  write: (search, rows, readProfile) =>
    search.updateCharacters(
      rows.map((row) => search.toCharacterDocument(row, readProfile?.(Number(row.id))))
    ),
};

/**
 * 索引待同步队列：更新器落库后只登记编号，轮末批量写进搜索索引。
 * 队列表建在数据集里（与它描述的数据同生共死），建表由更新器统一初始化。
 */
export class IndexQueue {
  constructor(
    private readonly db: Database,
    private readonly search: BangumiSearchIndex | undefined,
    private readonly logger: SubjectUpdaterLogger | undefined,
    private readonly readProfile?: ReadProfile
  ) {}

  /**
   * 登记一个待同步作品。没有配置索引时队列根本不该存在，直接忽略；重复登记时
   * 登记时刻严格递增，让「读到的那一版」与之后的重新登记分得清先后。
   */
  enqueue(subjectId: number, now: number): void {
    this.add(SUBJECTS, subjectId, now);
  }

  /** 登记一个待同步角色，口径同作品。 */
  enqueueCharacter(characterId: number, now: number): void {
    this.add(CHARACTERS, characterId, now);
  }

  /** 把两类队列批量写进索引；失败计数，超过上限就丢弃。返回写入的文档数。 */
  async flush(limit: number): Promise<number> {
    return (await this.flushKind(SUBJECTS, limit)) + (await this.flushKind(CHARACTERS, limit));
  }

  private add(kind: PendingKind, id: number, now: number): void {
    if (!this.search) return;
    this.db
      .query<never, [number, number]>(
        `INSERT INTO ${kind.table} (${kind.key}, queued_at, attempts) VALUES (?,?,0)` +
          ` ON CONFLICT(${kind.key}) DO UPDATE SET queued_at = max(excluded.queued_at, queued_at + 1), attempts = 0`
      )
      .run(id, now);
  }

  private async flushKind(kind: PendingKind, limit: number): Promise<number> {
    const pending = this.db
      .query<{ id: number; attempts: number; queued_at: number }, [number]>(
        `SELECT ${kind.key} AS id, attempts, queued_at FROM ${kind.table} ORDER BY queued_at ASC LIMIT ?`
      )
      .all(limit);
    if (!pending.length) return 0;
    // 没有配置索引时队列根本不该存在（入队处已挡），这里只兜底清理。
    if (!this.search) {
      this.db.exec(`DELETE FROM ${kind.table}`);
      return 0;
    }
    const ids = pending.map((row) => Number(row.id));
    const rows = this.db
      .query(`${kind.select} WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as Array<Record<string, unknown>>;
    try {
      await kind.write(this.search, rows, this.readProfile);
      // 只清掉「读到时的那一版」：等索引任务期间条目可能被重新入队（`queued_at` 严格递增），
      // 按编号清会抹掉它，新内容就永远进不了索引。队列里已不在库中的条目随这批一并清掉。
      const clear = this.db.query<never, [number, number]>(
        `DELETE FROM ${kind.table} WHERE ${kind.key} = ? AND queued_at = ?`
      );
      this.db.transaction(() => {
        for (const row of pending) clear.run(Number(row.id), Number(row.queued_at));
      })();
      return rows.length;
    } catch (error) {
      this.logger?.warn?.(
        `${kind.label}索引同步失败：${error instanceof Error ? error.message : String(error)}`
      );
      const version = `${kind.key} = ? AND queued_at = ?`;
      const drop = this.db.query(`DELETE FROM ${kind.table} WHERE ${version}`);
      const bump = this.db.query(`UPDATE ${kind.table} SET attempts = ? WHERE ${version}`);
      this.db.transaction(() => {
        for (const row of pending) {
          const attempts = Number(row.attempts) + 1;
          if (attempts >= MAX_INDEX_ATTEMPTS) drop.run(row.id, row.queued_at);
          else bump.run(attempts, row.id, row.queued_at);
        }
      })();
      return 0;
    }
  }
}
