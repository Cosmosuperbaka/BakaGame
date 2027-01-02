import type { Database } from "bun:sqlite";
import { isAppError } from "../domain/Errors";
import type { BangumiSearchIndex } from "./BangumiSearchIndex";
import { BangumiUpstream } from "./BangumiUpstream";
import { recordSubjectAccess } from "./cee/CEESubjectAccess";

/**
 * 作品在线更新器：让数据集自己保持新鲜，不再依赖「下次构建」。
 *
 * 数据集从 CI 周更的只读产物改成**后端自己更新的可写库**之后，必须有人负责
 * 把上游的变化搬进来，否则评分、热度、标签永远停在构建那一刻。更新量与节奏
 * 由两件事决定：
 *
 * - **三层**：按热度排名分位划分刷新间隔（热 2 天 / 温 7 天 / 冷 30 天）。
 *   分位**每轮按当前热度分布重算**，所以作品变热会自动被刷得更勤，凉了就自动
 *   减少打扰 —— 这就是「智能调整数量」。
 * - **按玩家数限速**：没人玩的时候只跑 10 req/s（字面意义上的慢慢更新），
 *   在线玩家越多跑得越快，到 20 人封顶 100 req/s。上游是公益性质的 Bangumi
 *   API，玩家的请求永远优先，后台更新只吃空闲带宽。
 *
 * 整套逻辑跑在数据 Worker 里：SQLite 的写收口在单一线程，
 * 不需要额外的锁或队列（见 BangumiDataWorker 的注释）。
 */

import {
  isBangumiSubjectType,
  subjectColumnsFromApi,
  type ApiSubject,
  type ApiCharacter,
} from "./BangumiApiTypes";
import {
  fetchRelationDetails,
  fetchRelationLists,
  writeRelations,
  type FetchJson,
  type RelationDetails,
  type RelationLists,
} from "./SubjectRelations";
import type { EnrichmentStore } from "./EnrichmentStore";
import type { CEECharacterSupplement } from "./CEEEnrichment";
import { CharacterImageSync } from "./updater/CharacterImageSync";
import { CharacterCatalogSync, type CharacterCatalogOptions } from "./updater/CharacterCatalogSync";
import { importBangumiSubject } from "./SubjectDiscovery";
import { IndexQueue } from "./updater/IndexQueue";
import {
  DAY_MS,
  DEFAULT_REFRESH_TIERS,
  RefreshPlanner,
  type RefreshTier,
} from "./updater/RefreshPlanner";
import type { SubjectUpdaterLogger } from "./updater/UpdaterLogger";
import { UpdaterReport } from "./updater/UpdaterReport";
import {
  readDatasetStatus,
  readMaintenanceRuns,
  type BangumiDatasetStatus,
  type MaintenanceRun,
} from "./BangumiMirrorStatus";

/** 单轮刷新上限：一轮跑太久会让按需更新排不到。 */
const DEFAULT_ROUND_LIMIT = 1_000;
/** 错误摘要的长度上限：给后台看个大概，完整上下文在日志里。 */
const MAX_ERROR_SUMMARY = 200;
/** 两轮之间的间隔。 */
const DEFAULT_ROUND_DELAY_MS = 60_000;
/** 按需队列上限：异常流量下不能让内存无限涨。 */
const MANUAL_QUEUE_LIMIT = 512;
/**
 * 长期不必再问的条目（上游标为 nsfw、或已 404）：数据集构建期就剔除了 nsfw，上游删条目也不会
 * 很快恢复。按普通失败退避的话，封顶一周后每周都会再撞一次。
 */
const LONG_RETRY_MS = 30 * DAY_MS;
/** 单次回源超时。 */
const UPSTREAM_TIMEOUT_MS = 8_000;
/** 角色的作品/配音清单可能很长，单独放宽后台核对，不延长玩家的等待。 */
const CATALOG_TIMEOUT_MS = 18_000;
/**
 * 首播在这个时长之内（以及尚未首播、日期未定）的作品，刷新时一并核对角色与主题曲。
 * 当季番往往先建条目，开播前后才陆续补角色与 OP/ED；只刷作品字段的话，入库那一刻缺的就永远缺着。
 */
const RELATION_SYNC_WINDOW_MS = 180 * DAY_MS;
/**
 * 老动画隔多久核对一次关联：曲目在基线之后仍会陆续补上（老角色也偶尔被关联过来），猜歌只读
 * 动画的曲目，所以只给动画核对，每部每个周期多两个请求。老作品后补的新角色另由新条目发现的
 * 角色编号扫描补上，其余类型的老作品不在这里核对。
 */
const OLD_ANIME_RELATION_SYNC_MS = 30 * DAY_MS;
const ANIME_SUBJECT_TYPE = 2;

const confirmedType = (id: number, subject: ApiSubject): number | null =>
  subject.id === id &&
  subject.name?.trim() &&
  subject.nsfw === false &&
  subject.locked === false &&
  isBangumiSubjectType(subject.type)
    ? subject.type
    : null;

/** 可跨线程传递的更新器参数（只含可结构化克隆的值）。 */
export interface SubjectUpdaterInit {
  base: string;
  minRate?: number;
  maxRate?: number;
  playerScale?: number;
}

export interface SubjectUpdaterOptions extends SubjectUpdaterInit {
  /** 数据集连接（Worker 内可写）。 */
  db: Database;
  search?: BangumiSearchIndex;
  /** 回填表：配上就在每轮末尾成批补齐角色图片地址。 */
  enrichment?: EnrichmentStore;
  catalog?: Pick<CharacterCatalogOptions, "checklistPath"> & {
    readProfile: (id: number) => CEECharacterSupplement;
    acceptProfile: (id: number, raw: unknown) => Promise<boolean>;
  };
  tiers?: RefreshTier[];
  roundLimit?: number;
  roundDelayMs?: number;
  fetcher?: typeof fetch;
  /** 已构造好的上游出站部件；注入后不再按 `fetcher` 另建，让各处出站共用冷却与限速时隙。 */
  upstream?: BangumiUpstream;
  logger?: SubjectUpdaterLogger;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** 循环自身的状态：只含内存里的量，后台状态页跨线程读。 */
export interface UpdaterRuntimeStatus {
  running: boolean;
  paused: boolean;
  rate: number;
  players: number;
  startedAt: number | null;
  lastRound: { at: number; refreshed: number; error: string | null } | null;
}

/** 摘要会展示给管理员：抹掉上游地址与本机路径，排障细节留在日志里。 */
const redactError = (message: string): string =>
  message
    .replace(/https?:\/\/\S+|(?:[A-Za-z]:)?[\\/][^\s：]+/g, "<已隐藏>")
    .slice(0, MAX_ERROR_SUMMARY);

export class SubjectUpdater {
  private readonly db: Database;
  private readonly base: string;
  private readonly search?: BangumiSearchIndex;
  private readonly minRate: number;
  private readonly maxRate: number;
  private readonly playerScale: number;
  private readonly planner: RefreshPlanner;
  private readonly indexQueue: IndexQueue;
  private readonly images?: CharacterImageSync;
  private readonly catalog?: CharacterCatalogSync;
  private catalogController = new AbortController();
  private readonly roundLimit: number;
  private readonly roundDelayMs: number;
  private readonly upstream: BangumiUpstream;
  private readonly logger?: SubjectUpdaterLogger;
  private readonly report: UpdaterReport;
  private readonly now: () => number;

  private players = 0;
  private running = false;
  private paused = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** 玩家看过的条目：下一轮优先刷新。 */
  private readonly manual = new Set<number>();
  private lastRound: { at: number; refreshed: number; error: string | null } | undefined;
  private startedAt: number | null = null;

  constructor(options: SubjectUpdaterOptions) {
    this.db = options.db;
    this.base = options.base.replace(/\/+$/, "");
    this.search = options.search;
    this.minRate = Math.max(1, options.minRate ?? 10);
    this.maxRate = Math.max(this.minRate, options.maxRate ?? 100);
    this.playerScale = options.playerScale ?? 20;
    this.roundLimit = options.roundLimit ?? DEFAULT_ROUND_LIMIT;
    this.roundDelayMs = options.roundDelayMs ?? DEFAULT_ROUND_DELAY_MS;
    this.upstream =
      options.upstream ??
      new BangumiUpstream({
        fetcher: options.fetcher,
        now: options.now,
        sleep: options.sleep,
        rate: () => this.rate,
      });
    this.logger = options.logger;
    this.now = options.now ?? Date.now;
    this.report = new UpdaterReport(this.now, this.logger);
    this.planner = new RefreshPlanner(
      this.db,
      this.now,
      options.tiers ?? DEFAULT_REFRESH_TIERS,
      this.roundLimit
    );
    // 索引同步失败也进摘要：搜索服务故障时每轮都会失败，逐条告警会刷屏。
    this.indexQueue = new IndexQueue(
      this.db,
      this.search,
      {
        warn: (message) => this.report.problem("indexFailed", message),
      },
      options.catalog?.readProfile
    );
    this.ensureSchema();
    if (options.catalog) {
      const { checklistPath, acceptProfile } = options.catalog;
      this.catalog = new CharacterCatalogSync({
        checklistPath,
        acceptProfile: async (id, value) => {
          if (await acceptProfile(id, value)) this.indexQueue.enqueueCharacter(id, this.now());
        },
        db: this.db,
        getJson: this.getCatalogJson,
        redirectedProfile: (id) =>
          this.fetchJson<ApiCharacter>(
            `/v0/characters/${id}`,
            CATALOG_TIMEOUT_MS,
            this.catalogController.signal,
            true
          ),
        now: this.now,
        report: this.report,
        paused: () => this.paused || this.upstream.cooldownRemainingMs() > 0,
        refreshSubject: (id) => this.checkCatalogSubject(id),
      });
    }
    this.images =
      options.enrichment &&
      new CharacterImageSync({
        db: this.db,
        store: options.enrichment,
        getJson: this.getJson,
        report: this.report,
        now: this.now,
      });
  }

  /**
   * 状态表建在数据集里：状态必须与它描述的数据同生共死，独立文件会在
   * 换库（重新构建、回滚备份）后指向一批已经不存在的条目。
   */
  private ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS bangumi_refresh (
        subject_id INTEGER PRIMARY KEY,
        tier INTEGER NOT NULL,
        refreshed_at INTEGER NOT NULL,
        failures INTEGER NOT NULL,
        next_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bangumi_index_pending (
        subject_id INTEGER PRIMARY KEY,
        queued_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bangumi_character_index_pending (
        character_id INTEGER PRIMARY KEY,
        queued_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bangumi_relation_sync (
        subject_id INTEGER PRIMARY KEY,
        synced_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bangumi_maintenance_runs (
        task TEXT PRIMARY KEY,
        finished_at INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        summary TEXT NOT NULL,
        error TEXT
      );
    `);
  }

  /** 当前速率（req/s）：没人玩跑最慢，玩家越多越快，到 `playerScale` 封顶。 */
  get rate(): number {
    if (this.playerScale <= 0) return this.maxRate;
    const ratio = Math.min(1, Math.max(0, this.players / this.playerScale));
    return this.minRate + (this.maxRate - this.minRate) * ratio;
  }

  /** 上报在线玩家数：更新器据此调整速率。 */
  reportLoad(players: number): void {
    this.players = Number.isFinite(players) ? Math.max(0, Math.floor(players)) : 0;
  }

  /** 备份期间暂停写库：VACUUM INTO 与持续写入互相拖累，先让备份跑完。 */
  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.startedAt = this.now();
    this.report.start();
    if (this.catalogController.signal.aborted) this.catalogController = new AbortController();
    this.catalog?.start();
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.catalogController.abort();
    if (this.catalog) await this.catalog.stop();
    this.report.stop();
  }

  /** 立刻写出当前积攒的运行摘要（停机与测试用；平时按间隔自动写）。 */
  flushReport(): void {
    this.report.flush();
  }

  private schedule(delay: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      void this.tick();
    }, delay);
  }

  private async tick(): Promise<void> {
    if (!this.running) return;
    // 暂停期间保持 1s 心跳：备份一结束就能立刻接着跑，不用等满一轮。
    if (this.paused) {
      this.schedule(1_000);
      return;
    }
    try {
      const refreshed = await this.runRound();
      this.lastRound = { at: this.now(), refreshed, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.lastRound = { at: this.now(), refreshed: 0, error: redactError(message) };
      // 整轮失败是循环自身出了问题（读库、索引之外的异常），不并进摘要，立刻告警。
      this.logger?.warn?.(`作品刷新轮次失败：${message}`);
    }
    this.schedule(this.roundDelayMs);
  }

  /**
   * 跑一轮：先按三层挑出到期的条目，再补玩家刚看过的条目，然后统一 flush 索引，末尾补一批角色图片地址。
   * 返回本轮成功刷新的条数。
   *
   * 只认 `paused`（备份期间）：`running` 是循环开关，由 `tick` 负责 ——
   * 否则「跑一轮」这个动作在没 `start()` 时会被静默吃掉，测试与按需调用都没法用。
   */
  async runRound(): Promise<number> {
    let refreshed = 0;
    for (const item of this.planner.selectDue()) {
      if (this.paused) break;
      if (await this.refresh(Number(item.id), item.tier)) refreshed += 1;
    }
    const manual = [...this.manual];
    this.manual.clear();
    for (const subjectId of manual) {
      if (this.paused) break;
      // 按需只对「确实过期」的条目发请求：玩家翻目录会连续点开一批作品，
      // 不做这道闸门的话，热门条目会被重复刷新，白耗上游配额。
      if (!this.planner.isStale(subjectId)) continue;
      if (await this.refresh(subjectId)) refreshed += 1;
    }
    await this.flushIndex();
    await this.images?.run(() => this.paused);
    return refreshed;
  }

  /** 把库里现有作品登记为「此刻已刷新」，细则见刷新计划。 */
  markDatasetFresh(): number {
    return this.planner.markDatasetFresh();
  }

  /** 新条目发现刚入库的作品：数据是这一刻从上游拿全的，登记为已刷新。 */
  markImported(subjectIds: number[]): void {
    if (!subjectIds.length) return;
    const now = this.now();
    this.db.transaction(() => {
      for (const subjectId of subjectIds) {
        this.planner.markRefreshed(subjectId, now, 0);
        if (this.catalog) {
          const rows = this.db
            .query<{ character_id: number }, [number]>(
              "SELECT character_id FROM character_subject_relations WHERE subject_id=?"
            )
            .all(subjectId);
          for (const row of rows) this.requestCharacter(row.character_id);
        }
      }
    })();
  }

  /** 把待同步队列里的条目批量写进索引。 */
  flushIndex(limit = DEFAULT_ROUND_LIMIT): Promise<number> {
    return this.indexQueue.flush(limit);
  }

  /** 玩家请求触发的按需更新：只登记，真正的请求排在下一轮（异步、不挡查询）。 */
  requestRefresh(subjectId: number): void {
    if (!Number.isInteger(subjectId) || subjectId <= 0) return;
    if (this.manual.size >= MANUAL_QUEUE_LIMIT) return;
    this.manual.add(subjectId);
  }

  requestCharacter(id: number, appearances: ReadonlyArray<{ id: number }> = []): void {
    this.catalog?.requestCharacter(id);
    // 已读到的作品也按玩家访问处理，避免冷门作品的票数只能等整月周期。
    for (const item of appearances) this.requestRefresh(item.id);
  }

  requestCast(subjectId: number): void {
    this.catalog?.requestCast(subjectId);
  }

  /** 角色侧发现的老作品也走完整的入库和索引流程，已有作品强制核对角色清单。 */
  private async checkCatalogSubject(id: number): Promise<boolean> {
    if (this.db.query("SELECT 1 FROM subjects WHERE id=?").get(id))
      return this.refresh(id, 0, true);
    const characters = await importBangumiSubject(this.getCatalogJson, this.db, id);
    if (!characters) return false;
    const now = this.now();
    this.db.transaction(() => {
      this.markImported([id]);
      this.indexQueue.enqueue(id, now);
      for (const character of characters) {
        this.indexQueue.enqueueCharacter(character, now);
      }
    })();
    return true;
  }

  private readonly getJson: FetchJson = <T>(path: string) =>
    this.fetchJson<T>(path, UPSTREAM_TIMEOUT_MS);
  private readonly getCatalogJson: FetchJson = <T>(path: string) =>
    this.fetchJson<T>(path, CATALOG_TIMEOUT_MS, this.catalogController.signal);

  /** 回源取 JSON：404 返回 null，其余失败抛出（与新条目发现同一口径）。 */
  private async fetchJson<T>(
    path: string,
    timeoutMs: number,
    signal?: AbortSignal,
    requireRedirect = false
  ): Promise<T | null> {
    const response = await this.upstream.fetch(`${this.base}${path}`, {
      headers: { Accept: "application/json" },
      timeoutMs,
      signal,
      priority: "background",
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (requireRedirect && !response.redirected) {
      await response.body?.cancel();
      return null;
    }
    return (await response.json()) as T;
  }

  /** 不可用记录只影响公开范围，保留原始关系，恢复后可原地解禁。 */
  private available(
    subject: ApiSubject | null,
    id: number,
    tier: number,
    now: number
  ): subject is ApiSubject {
    if (subject?.id !== undefined && subject.id !== id) throw new Error("作品编号不匹配");
    if (subject && !subject.nsfw && !subject.locked) return true;
    const reason = !subject ? "missing" : subject.nsfw ? "nsfw" : "locked";
    if (reason !== "locked") this.report.count(reason === "missing" ? "gone" : "nsfw");
    recordSubjectAccess(this.db, id, reason);
    this.planner.markFailed(id, tier, 0, now + (reason === "locked" ? DAY_MS : LONG_RETRY_MS));
    return false;
  }

  /**
   * 刷新单个作品：拉详情（近期作品再拉角色与主题曲）→ 一个事务里覆盖落库 → 入索引待同步队列。
   * 抓取途中任何一次失败都整体放弃，作品字段与关联不会只更新一半。返回是否成功。
   */
  async refresh(subjectId: number, tier = 0, forceRelations = false): Promise<boolean> {
    if (!Number.isInteger(subjectId) || subjectId <= 0) return false;
    const now = this.now();
    let ok = false;
    try {
      const getJson = forceRelations ? this.getCatalogJson : this.getJson;
      const subject = await getJson<ApiSubject>(`/v0/subjects/${subjectId}`);
      if (!this.available(subject, subjectId, tier, now)) return false;
      if (
        forceRelations &&
        (subject.id !== subjectId || !subject.name?.trim() || !isBangumiSubjectType(subject.type))
      )
        throw new Error("作品详情不完整");
      const syncType = this.relationSyncType(subjectId, subject, now, forceRelations);
      const relations =
        syncType === null ? undefined : await this.fetchRelations(subjectId, syncType, getJson);
      this.db.transaction(() => {
        const exists = this.applySubject(subjectId, subject, now);
        if (exists && subject.name && subject.locked === false && subject.nsfw === false)
          recordSubjectAccess(this.db, subjectId, null);
        if (exists && relations) this.applyRelations(subjectId, relations, now);
      })();
      ok = true;
    } catch (error) {
      // 强制核对由独立的角色待办退避，不能把限流、取消或临时错误记作永久缺失。
      if (forceRelations) throw error;
      // 上游限流是全局状态，不是这个条目的错：不记失败、不推退避，条目留在到期集合里下轮再来。
      if (isAppError(error) && error.code === "BANGUMI_RATE_LIMITED") {
        this.report.count("rateLimited");
        return false;
      }
      this.report.problem(
        "failed",
        `作品 ${subjectId}：${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (ok) {
      this.report.count("refreshed");
      this.planner.markRefreshed(subjectId, now, tier);
    } else {
      const failures = this.planner.failuresOf(subjectId) + 1;
      this.planner.markFailed(subjectId, tier, failures, now + this.planner.backoffFor(failures));
    }
    return ok;
  }

  /**
   * 这次刷新要不要核对关联（只核对确实在库里的作品）：近期作品每次都核对，窗口见
   * `RELATION_SYNC_WINDOW_MS`；老动画距上次核对满 `OLD_ANIME_RELATION_SYNC_MS` 才核对；其余不核对。
   * 完整公开详情明确更改类别时，按新类别重新核对关联。残缺响应沿用库里的裁剪依据。
   */
  private relationSyncType(
    subjectId: number,
    subject: ApiSubject,
    now: number,
    force: boolean
  ): number | null {
    const row = this.db
      .query<{ date: string; type: number }, [number]>(
        "SELECT date, type FROM subjects WHERE id = ?"
      )
      .get(subjectId);
    if (!row) return null;
    // 上游没给日期时退回库里的：两边都没有才算「日期未定」。
    const date = String(subject.date || row.date || "").trim();
    const aired = date ? Date.parse(date) : Number.NaN;
    // 日期未定或认不出的形态按「近期」处理：多两个请求，好过漏掉一部新番。
    const recent = !Number.isFinite(aired) || aired >= now - RELATION_SYNC_WINDOW_MS;
    const type = confirmedType(subjectId, subject) ?? Number(row.type);
    if (recent || force || type !== row.type) return type;
    if (type !== ANIME_SUBJECT_TYPE) return null;
    // 没有核对记录（上线前入库的作品）按到期处理：首轮多出的请求同样受限速时隙约束。
    const last = this.db
      .query<{ synced_at: number }, [number]>(
        "SELECT synced_at FROM bangumi_relation_sync WHERE subject_id = ?"
      )
      .get(subjectId);
    return !last || Number(last.synced_at) <= now - OLD_ANIME_RELATION_SYNC_MS ? type : null;
  }

  private async fetchRelations(
    subjectId: number,
    type: number,
    getJson: FetchJson
  ): Promise<{ lists: RelationLists; details: RelationDetails }> {
    const lists = await fetchRelationLists(getJson, subjectId);
    const details = await fetchRelationDetails(getJson, this.db, { id: subjectId, type }, lists);
    return { lists, details };
  }

  /** 补新角色与主题曲、纠正明确的角色关系变更，新角色排进角色索引。 */
  private applyRelations(
    subjectId: number,
    relations: { lists: RelationLists; details: RelationDetails },
    now: number
  ): void {
    const written = writeRelations(this.db, subjectId, relations.lists, relations.details);
    this.images?.save(subjectId, relations.lists.characterRows);
    this.db
      .query("INSERT OR REPLACE INTO bangumi_relation_sync (subject_id, synced_at) VALUES (?,?)")
      .run(subjectId, now);
    this.report.count("relationSynced");
    this.report.count("characters", written.insertedCharacterIds.length);
    this.report.count("characterLinks", written.characterLinks);
    this.report.count("music", written.musicLinks);
    for (const characterId of written.insertedCharacterIds) {
      this.indexQueue.enqueueCharacter(characterId, now);
      this.requestCharacter(characterId);
    }
  }

  /**
   * 公开作品以详情为准。可选字段缺省时保留旧值，类别变更要求完整确认。
   * 返回库里是否有这一条（被裁剪或已删除的作品不在库里，也就不必写关联）。
   */
  private applySubject(subjectId: number, subject: ApiSubject, now: number): boolean {
    const columns = subjectColumnsFromApi(subject);

    // 上游没给的字段保持原值：匿名接口偶尔缺 collection / images，拿 0 或空串覆盖
    // 会把一条热门作品的封面和热度抹掉 —— 比不更新更糟。
    const current = this.db
      .query<{ heat: number; image: string }, [number]>(
        "SELECT heat, image FROM subjects WHERE id = ?"
      )
      .get(subjectId);
    const result = this.db
      .query<
        never,
        [
          number | null,
          string | null,
          string | null,
          string | null,
          string | null,
          string | null,
          string | null,
          string | null,
          string | null,
          number,
          number,
          number,
          number,
          string,
          number,
        ]
      >(
        "UPDATE subjects SET type=COALESCE(?,type), name=COALESCE(?,name), name_cn=COALESCE(?,name_cn), infobox=COALESCE(?,infobox), summary=COALESCE(?,summary), date=COALESCE(?,date), tags=COALESCE(?,tags), raw_tags=COALESCE(?,raw_tags), meta_tags=COALESCE(?,meta_tags)," +
          " score=?, rating_count=?, heat=?, rank=?, image=? WHERE id=?"
      )
      .run(
        confirmedType(subjectId, subject),
        columns.name || null,
        subject.name_cn === undefined ? null : columns.nameCn,
        subject.infobox === undefined ? null : columns.infobox,
        subject.summary === undefined ? null : columns.summary,
        subject.date === undefined ? null : columns.date,
        Array.isArray(subject.tags) ? JSON.stringify(columns.tagNames) : null,
        Array.isArray(subject.tags) ? JSON.stringify(columns.rawTags) : null,
        Array.isArray(subject.meta_tags) ? JSON.stringify(columns.metaTags) : null,
        columns.score,
        columns.ratingCount,
        columns.heat || Number(current?.heat ?? 0),
        columns.rank,
        columns.image || String(current?.image ?? ""),
        subjectId
      );
    // 更新 0 行 = 库里没有这个条目（被裁剪或已删除）：不算失败，但也不必排队索引。
    if (!result.changes) return false;
    this.indexQueue.enqueue(subjectId, now);
    return true;
  }

  /**
   * 记下维护任务的结果。存进数据集而不是内存：每日任务只在固定时刻跑，部署重启后
   * 内存里的结果就没了，后台会一直显示「从未运行」。留痕失败不影响任务本身。
   */
  recordMaintenanceRun(run: Omit<MaintenanceRun, "finishedAt">): void {
    try {
      this.db
        .query<never, [string, number, number, string, string | null]>(
          "INSERT INTO bangumi_maintenance_runs (task, finished_at, ok, summary, error) VALUES (?,?,?,?,?)" +
            " ON CONFLICT(task) DO UPDATE SET finished_at = excluded.finished_at, ok = excluded.ok," +
            " summary = excluded.summary, error = excluded.error"
        )
        .run(
          run.task,
          this.now(),
          run.ok ? 1 : 0,
          run.summary,
          run.error === null ? null : redactError(run.error)
        );
    } catch (error) {
      this.logger?.warn?.(
        `维护结果留痕失败：${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /** 某项维护任务上一次的结果；还没有记录时返回 `undefined`。 */
  lastMaintenanceRun(task: MaintenanceRun["task"]): MaintenanceRun | undefined {
    return readMaintenanceRuns(this.db).find((run) => run.task === task);
  }

  /** 循环自身的状态，给后台状态页。 */
  runtime(): UpdaterRuntimeStatus {
    return {
      running: this.running,
      paused: this.paused,
      rate: this.rate,
      players: this.players,
      startedAt: this.startedAt,
      lastRound: this.lastRound ?? null,
    };
  }

  /** 运维视角的快照：排障时最想知道的就是「现在跑多快、有没有停」。 */
  stats(): UpdaterRuntimeStatus & BangumiDatasetStatus {
    return { ...this.runtime(), ...readDatasetStatus(this.db, this.now()) };
  }
}
