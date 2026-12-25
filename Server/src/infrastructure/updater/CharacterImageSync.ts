import type { Database } from "bun:sqlite";
import { BANGUMI_DISCOVERY_CONCURRENCY } from "../../config/Constants";
import { isAppError } from "../../domain/Errors";
import type { ApiCharacter } from "../BangumiApiTypes";
import { IMAGE_RECHECK_MS, pickBangumiImages, type EnrichmentStore } from "../EnrichmentStore";
import type { FetchJson } from "../SubjectRelations";
import type { UpdaterReport } from "./UpdaterReport";

/** 一轮最多问几部作品：玩家点开的条目还等着下一轮，别让一轮拖得太久。 */
const ROUND_LIMIT = 300;
/** 一轮里失败到这个数就先停：多半是上游出了故障。 */
const MAX_FAILURES = 5;
/** 没问成的作品隔多久再问；到期的都问完之后也隔这么久才再去挑。 */
const RETRY_MS = 60 * 60 * 1_000;

/**
 * 成批补齐角色图片地址。作品的角色清单每行自带图片地址，一个请求就是一整部作品的角色，
 * 不必等有人要看时再逐个去问：资料接口慢起来能卡上几分钟，出题正好等着它。
 * 热门作品在前；每部隔一段时间重问一次，换过的图也就跟着更新。
 */
export class CharacterImageSync {
  private idleUntil = 0;

  constructor(
    private readonly options: {
      /** 数据集连接；问到哪了记在这里，与它描述的作品同生共死。 */
      db: Database;
      store: EnrichmentStore;
      getJson: FetchJson;
      report: UpdaterReport;
      now: () => number;
      roundLimit?: number;
    }
  ) {
    options.db.exec(`CREATE TABLE IF NOT EXISTS bangumi_image_sync (
      subject_id INTEGER PRIMARY KEY,
      next_at INTEGER NOT NULL
    )`);
  }

  /** 记下一部作品的角色清单。没有图的角色也留一条空记录，到期之前不再为它去问上游。 */
  save(subjectId: number, rows: readonly ApiCharacter[]): void {
    const { store, report } = this.options;
    const now = this.options.now();
    let found = 0;
    store.db.transaction(() => {
      for (const row of rows) {
        const id = Number(row.id);
        if (!Number.isInteger(id) || id <= 0) continue;
        const images = pickBangumiImages(row.images, "character");
        if (images.image) found += 1;
        store.merge("character", id, images, now);
      }
    })();
    this.scheduleNext(subjectId, now + IMAGE_RECHECK_MS);
    report.count("characterImages", found);
  }

  /** 补一轮：到期的作品从热到冷各问一次角色清单。 */
  async run(isPaused: () => boolean): Promise<void> {
    const { now, roundLimit = ROUND_LIMIT } = this.options;
    if (now() < this.idleUntil) return;
    const due = this.selectDue(roundLimit);
    if (due.length < roundLimit) this.idleUntil = now() + RETRY_MS;
    let failures = 0;
    const drain = async () => {
      while (due.length > 0 && failures < MAX_FAILURES && !isPaused())
        if (!(await this.ask(due.shift()!))) failures += 1;
    };
    await Promise.all(Array.from({ length: BANGUMI_DISCOVERY_CONCURRENCY }, drain));
  }

  private async ask(subjectId: number): Promise<boolean> {
    const { getJson, report, now } = this.options;
    try {
      const rows = await getJson<ApiCharacter[]>(`/v0/subjects/${subjectId}/characters`);
      this.save(subjectId, Array.isArray(rows) ? rows : []);
      return true;
    } catch (error) {
      // 上游限流是全局状态，不是这部作品的错：留在到期集合里，下轮再来。
      if (isAppError(error) && error.code === "BANGUMI_RATE_LIMITED") {
        report.count("rateLimited");
        return false;
      }
      const reason = error instanceof Error ? error.message : String(error);
      report.problem("imageFailed", `作品 ${subjectId} 的角色图：${reason}`);
      this.scheduleNext(subjectId, now() + RETRY_MS);
      return false;
    }
  }

  /**
   * 先筛到期的，再看有没有角色。写在同一层时 SQLite 先查角色关联，问过的作品越多越慢，
   * 全都问过之后一次要扫半秒，期间在线对局的题库查询都得等着；`LIMIT -1` 让子查询不被并回外层。
   */
  private selectDue(limit: number): number[] {
    return this.options.db
      .query<{ id: number }, [number, number]>(
        "SELECT id FROM (SELECT s.id FROM subjects s" +
          " LEFT JOIN bangumi_image_sync i ON i.subject_id = s.id" +
          " WHERE i.next_at IS NULL OR i.next_at <= ? ORDER BY s.heat DESC LIMIT -1) due" +
          " WHERE EXISTS (SELECT 1 FROM character_subject_relations r WHERE r.subject_id = due.id)" +
          " LIMIT ?"
      )
      .all(this.options.now(), limit)
      .map((row) => Number(row.id));
  }

  private scheduleNext(subjectId: number, nextAt: number): void {
    this.options.db
      .query("INSERT OR REPLACE INTO bangumi_image_sync (subject_id, next_at) VALUES (?,?)")
      .run(subjectId, nextAt);
  }
}
