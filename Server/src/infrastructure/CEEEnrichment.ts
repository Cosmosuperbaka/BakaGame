import type { Database } from "bun:sqlite";
import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { LRUCache } from "lru-cache";
import PQueue from "p-queue";
import { AppError, isAppError } from "../domain/Errors";
import { bangumiImageUrl } from "./BangumiImagePaths";
import { EnrichmentStore, pickBangumiImages, type EnrichmentEntity } from "./EnrichmentStore";
import { BangumiUpstream } from "./BangumiUpstream";
import type { CEEDirectoryResult, CEEImageSize } from "../shared/CEE";
import type { CEEDataOptions, CEEImageLookupMetric } from "./CEEData";

const CharacterResponse = Type.Object({
  id: Type.Optional(Type.Integer({ minimum: 1 })),
  name: Type.Optional(Type.String()),
  summary: Type.Optional(Type.String()),
  gender: Type.Optional(Type.Union([Type.String(), Type.Number(), Type.Null()])),
  images: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()]))),
  stat: Type.Optional(
    Type.Object({ collects: Type.Optional(Type.Number()), comments: Type.Optional(Type.Number()) })
  ),
  infobox: Type.Optional(Type.Array(Type.Object({ key: Type.String(), value: Type.Unknown() }))),
});
const SubjectResponse = Type.Object({
  images: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()]))),
});
const DirectoryPage = Type.Object({
  total: Type.Integer({ minimum: 0 }),
  data: Type.Array(Type.Object({ id: Type.Integer({ minimum: 1 }) }), { maxItems: 100 }),
});

const MISS_TTL_MS = 300_000;
const REQUEST_BUDGET_MS = 5_000;

export interface CEECharacterSupplement {
  name?: string;
  nameCn?: string;
  aliases?: string[];
  summary?: string;
  gender?: "male" | "female" | "?";
  popularity?: number;
}

/**
 * 把一次角色响应里的有效字段合进已有补充资料：缺失或空字段不覆盖已有值。
 * 纯函数，不碰存储。
 */
const mergeCharacterSupplement = (
  previous: CEECharacterSupplement,
  raw: Static<typeof CharacterResponse>
): CEECharacterSupplement => {
  const next: CEECharacterSupplement = { ...previous };
  if (raw.name?.trim()) next.name = raw.name.trim();
  if (raw.summary?.trim()) next.summary = raw.summary;
  if (raw.gender === "male" || raw.gender === "female") next.gender = raw.gender;
  // 完整角色详情的 null 是原版明确的未知性别。字段省略或残缺响应不改旧值。
  else if (raw.gender === null && raw.id && raw.name?.trim()) next.gender = "?";
  if (raw.stat?.collects !== undefined && raw.stat.comments !== undefined)
    next.popularity = Math.max(0, raw.stat.collects + raw.stat.comments);
  for (const entry of raw.infobox ?? []) {
    if (entry.key === "简体中文名" && typeof entry.value === "string" && entry.value.trim())
      next.nameCn = entry.value.trim();
    if (entry.key === "别名" && Array.isArray(entry.value)) {
      const aliases = entry.value.flatMap((value: unknown) => {
        if (typeof value === "string") return value.trim() ? [value.trim()] : [];
        if (value && typeof value === "object" && "v" in value && typeof value.v === "string")
          return value.v.trim() ? [value.v.trim()] : [];
        return [];
      });
      if (aliases.length) next.aliases = [...new Set(aliases)];
    }
  }
  return next;
};

/** 与 LocalBangumiProvider 共用图片表；可变角色资料与目录有各自的版本表。 */
export class CEEEnrichment {
  readonly db: Database;
  private readonly store: EnrichmentStore;
  /** 回填缓存是自己打开的才由自己关闭。 */
  private readonly ownsStore: boolean;
  private readonly queue = new PQueue({ concurrency: 3 });
  /** 键为 `实体:编号`：角色立绘与作品封面各自合并、各自负缓存 */
  private readonly inFlight = new Map<string, Promise<string | undefined>>();
  private readonly misses = new LRUCache<string, number>({ max: 1024 });
  private readonly now: () => number;
  /** 与新条目发现共用，所以对外可见。 */
  readonly upstream: BangumiUpstream;
  private readonly apiBase: string;
  private readonly imageBase: string;
  private readonly onImageLookup?: CEEDataOptions["onImageLookup"];
  private closed = false;

  private hasProfileVersions = false;

  constructor(
    options: CEEDataOptions,
    private readonly dataset?: Database
  ) {
    this.onImageLookup = options.onImageLookup;
    this.store = options.enrichment ?? new EnrichmentStore(options.enrichmentPath);
    this.ownsStore = !options.enrichment;
    this.db = this.store.db;
    this.renameLegacyTables();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cee_character_enrichment (
        id INTEGER PRIMARY KEY, schema_version INTEGER NOT NULL, payload TEXT NOT NULL, fetched_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cee_directories (
        id INTEGER PRIMARY KEY, payload TEXT NOT NULL, imported_at INTEGER NOT NULL);`);
    this.now = options.now ?? Date.now;
    this.upstream =
      options.upstream ?? new BangumiUpstream({ fetcher: options.fetcher, now: options.now });
    this.apiBase = (options.apiBase ?? "").replace(/\/+$/, "");
    this.imageBase = (options.imageBase ?? "").replace(/\/+$/, "");
  }

  /**
   * 搬迁改名前的 `ccb_*` 表。存量库只有旧前缀，直接建新表会被当成空库、
   * 让已回填的角色资料与目录全部重新回源；新库或已搬迁过时什么都不做。
   *
   * TODO：这是迁移垫片。所有环境都已用新版本启动过一次（旧表已改名）后，连同
   * 对应用例一起删除；仓库里没有任何环境搬迁情况的记录，所以暂不能判定可删。
   */
  private renameLegacyTables() {
    const legacy: Array<[string, string]> = [
      ["ccb_character_enrichment", "cee_character_enrichment"],
      ["ccb_directories", "cee_directories"],
    ];
    for (const [from, to] of legacy) {
      const hasTable = (name: string) =>
        Boolean(
          this.db.query("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name)
        );
      if (hasTable(from) && !hasTable(to)) this.db.exec(`ALTER TABLE ${from} RENAME TO ${to}`);
    }
  }

  /** 各片图片缓存独立，资料核对时间跟数据集走。先打开的只读片也要能发现后建的表。 */
  private profileVersion(id: number): number | undefined {
    if (!this.dataset) return;
    this.hasProfileVersions ||= Boolean(
      this.dataset
        .query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='cee_profile_versions'")
        .get()
    );
    if (!this.hasProfileVersions) return;
    return this.dataset
      .query<{ checked_at: number }, [number]>(
        "SELECT checked_at FROM cee_profile_versions WHERE character_id=?"
      )
      .get(id)?.checked_at;
  }

  currentProfile(id: number, fetchedAt: number): boolean {
    return fetchedAt >= (this.profileVersion(id) ?? 0);
  }

  readCharacter(id: number): CEECharacterSupplement {
    const row = this.db
      .query<{ payload: string; fetched_at: number }, [number]>(
        "SELECT payload,fetched_at FROM cee_character_enrichment WHERE id=? AND schema_version=1"
      )
      .get(id);
    if (!row || !this.currentProfile(id, row.fetched_at)) return {};
    return JSON.parse(row.payload) as CEECharacterSupplement;
  }

  /** 候选题池只取人气，避免逐个装配角色、作品和标签。失效的回填与单条查询一样跳过。 */
  readPopularityOverrides(ids: string): Map<number, number> {
    const rows = this.db
      .query<{ id: number; fetched_at: number; popularity: number | null }, [string]>(
        `SELECT id, fetched_at, json_extract(payload, '$.popularity') AS popularity
         FROM cee_character_enrichment
         WHERE schema_version=1 AND id IN (SELECT value FROM json_each(?))`
      )
      .all(ids);
    const overrides = new Map<number, number>();
    for (const row of rows) {
      if (row.popularity !== null && this.currentProfile(row.id, row.fetched_at))
        overrides.set(row.id, row.popularity);
    }
    return overrides;
  }

  /** 库里存的原始地址换成图床地址；没有图返回 `undefined`。 */
  imageUrl(raw: string | null | undefined): string | undefined {
    return bangumiImageUrl(raw, this.imageBase);
  }

  /**
   * 读已回填的图。`grid` 缺失时退回大图：存量缓存里只有一份 `image`，
   * 换尺寸不该让它们变成空白。
   */
  readImage(
    id: number,
    entity: EnrichmentEntity = "character",
    size: CEEImageSize = "large"
  ): string | undefined {
    const payload = this.store.read(entity, id);
    if (!payload) return undefined;
    const raw = size === "grid" ? (payload.grid ?? payload.image) : (payload.image ?? payload.grid);
    return this.imageUrl(raw);
  }

  /**
   * 头一次用到某个角色时，去问一次它眼下的资料，返回这次有没有问到。角色图是成批补的，不带性别、
   * 译名与人气，而刚入库的新角色这几样往往还没人填，不问就一直缺着。
   * 只趁没有别的请求时问，不跟等着图的玩家抢位置；没轮到、没问成的，下次用到再问。
   */
  async loadProfileOnce(id: number): Promise<boolean> {
    const key = `character:${id}`;
    const busy = this.queue.pending + this.queue.size > 0;
    const held =
      this.upstream.cooldownRemainingMs() > 0 || (this.misses.get(key) ?? 0) > this.now();
    if (!this.apiBase || this.closed || busy || held || this.hasProfile(id)) return false;
    await this.track(key, this.loadCharacter(id, "large"));
    return this.hasProfile(id);
  }

  private hasProfile(id: number): boolean {
    return (
      this.db
        .query("SELECT 1 FROM cee_character_enrichment WHERE id=? AND schema_version=1")
        .get(id) !== null || this.profileVersion(id) !== undefined
    );
  }

  resolveCharacterImage(id: number, size: CEEImageSize = "large"): Promise<string | undefined> {
    return this.resolveImage("character", id, size, () => this.loadCharacter(id, size));
  }

  /** 作品封面：与猜歌的 `LocalBangumiProvider` 共用回填表的 `subject` 实体，同样只存上游原始地址。 */
  resolveSubjectImage(id: number, size: CEEImageSize = "large"): Promise<string | undefined> {
    return this.resolveImage("subject", id, size, () => this.loadSubject(id, size));
  }

  /**
   * 尺寸只决定「这次返回哪一份」：缺失才回源，且一次回源会把两个尺寸都写进去。
   * 所以在途请求按 `实体:编号` 合并即可，不必按尺寸拆成两个上游请求。
   */
  private async resolveImage(
    entity: EnrichmentEntity,
    id: number,
    size: CEEImageSize,
    load: () => Promise<string | undefined>
  ): Promise<string | undefined> {
    if (!Number.isSafeInteger(id) || id <= 0 || this.closed) return undefined;
    const startedAt = performance.now();
    let source: CEEImageLookupMetric["source"] = "cache";
    let outcome: CEEImageLookupMetric["outcome"] = "error";
    try {
      const lookup = this.lookupImage(entity, id, size, load);
      source = lookup.source;
      const image = await lookup.value;
      outcome = image ? "found" : "empty";
      return image;
    } finally {
      this.onImageLookup?.({ entity, source, outcome, durationMs: performance.now() - startedAt });
    }
  }

  private lookupImage(
    entity: EnrichmentEntity,
    id: number,
    size: CEEImageSize,
    load: () => Promise<string | undefined>
  ): {
    source: CEEImageLookupMetric["source"];
    value: string | undefined | Promise<string | undefined>;
  } {
    const persisted = this.readImage(id, entity, size);
    if (persisted || this.store.isBlank(entity, id, this.now()))
      return { source: "cache", value: persisted };
    const key = `${entity}:${id}`;
    if (!this.apiBase) return { source: "offline", value: undefined };
    if ((this.misses.get(key) ?? 0) > this.now())
      return { source: "negative_cache", value: undefined };
    const running = this.inFlight.get(key);
    // 搭别人的便车：那次回源写完后两个尺寸都在表里，这里按自己的尺寸重读。
    if (running)
      return { source: "shared", value: running.then(() => this.readImage(id, entity, size)) };
    return { source: "upstream", value: this.track(key, load()) };
  }

  /** 记下正在回源的一项，同一项的后来者搭它的便车。 */
  private track(key: string, loading: Promise<string | undefined>): Promise<string | undefined> {
    const request = loading.finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  /** 上游 404 记作缺图（短期负缓存）；其余失败原样抛出，不固化。 */
  private async fetchEntity(entity: EnrichmentEntity, id: number): Promise<unknown> {
    try {
      return await this.request(`/v0/${entity === "character" ? "characters" : "subjects"}/${id}`);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "CEE_DATA_NOT_FOUND") throw error;
      this.misses.set(`${entity}:${id}`, this.now() + MISS_TTL_MS);
      return undefined;
    }
  }

  private async loadSubject(id: number, size: CEEImageSize): Promise<string | undefined> {
    const raw = await this.fetchEntity("subject", id);
    if (raw === undefined) return undefined;
    if (!Value.Check(SubjectResponse, raw))
      throw new AppError("CEE_DATA_INVALID", "作品资料格式无效");
    const picked = pickBangumiImages(raw.images, "subject");
    const chosen = size === "grid" ? (picked.grid ?? picked.image) : (picked.image ?? picked.grid);
    if (!chosen) {
      this.misses.set(`subject:${id}`, this.now() + MISS_TTL_MS);
      return undefined;
    }
    this.store.merge("subject", id, picked, this.now());
    return this.imageUrl(chosen);
  }

  private async loadCharacter(id: number, size: CEEImageSize): Promise<string | undefined> {
    const raw = await this.fetchEntity("character", id);
    if (raw === undefined) return undefined;
    const picked = this.acceptCharacter(id, raw);
    const chosen = size === "grid" ? (picked.grid ?? picked.image) : (picked.image ?? picked.grid);
    if (!chosen) this.misses.set(`character:${id}`, this.now() + MISS_TTL_MS);
    return this.imageUrl(chosen);
  }

  /** 定期核对与玩家请求共用同一份字段白名单、图像选择和合并逻辑。 */
  acceptCharacter(id: number, raw: unknown, cacheProfile = true) {
    if (!Value.Check(CharacterResponse, raw) || (raw.id !== undefined && raw.id !== id))
      throw new AppError("CEE_DATA_INVALID", "角色补充资料格式无效");
    const next = mergeCharacterSupplement(this.readCharacter(id), raw);
    const picked = pickBangumiImages(raw.images, "character");
    const fetchedAt = this.now();
    this.db.transaction(() => {
      if (cacheProfile && Object.keys(next).length)
        this.db
          .query(
            "INSERT INTO cee_character_enrichment VALUES (?,1,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,schema_version=1,fetched_at=excluded.fetched_at"
          )
          .run(id, JSON.stringify(next), fetchedAt);
      if (picked.image || picked.grid) this.store.merge("character", id, picked, fetchedAt);
    })();
    return { ...picked, profile: next, fetchedAt, stat: raw.stat };
  }

  async fetchDirectory(indexId: number): Promise<number[]> {
    if (!this.apiBase) throw new AppError("CEE_IMPORT_UNAVAILABLE", "未配置目录导入服务");
    const ids = new Set<number>();
    for (let offset = 0; offset < 1000;) {
      const raw = await this.request(`/v0/indices/${indexId}/subjects?limit=100&offset=${offset}`);
      if (!Value.Check(DirectoryPage, raw))
        throw new AppError("CEE_DATA_INVALID", "目录数据格式无效");
      if (raw.total > 1000)
        throw new AppError("CEE_DIRECTORY_TOO_LARGE", "目录最多支持一千部作品，请拆分目录");
      if (offset + raw.data.length > raw.total)
        throw new AppError("CEE_DATA_INVALID", "目录分页数量无效");
      for (const item of raw.data) ids.add(item.id);
      if (offset + raw.data.length >= raw.total) return [...ids];
      if (!raw.data.length) throw new AppError("CEE_DATA_INVALID", "目录分页数据不完整");
      offset += raw.data.length;
    }
    return [...ids];
  }

  getDirectory(id: number): CEEDirectoryResult | undefined {
    const row = this.db
      .query<{ payload: string }, [number]>("SELECT payload FROM cee_directories WHERE id=?")
      .get(id);
    return row ? (JSON.parse(row.payload) as CEEDirectoryResult) : undefined;
  }

  saveDirectory(result: CEEDirectoryResult): void {
    this.db
      .query(
        "INSERT INTO cee_directories VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,imported_at=excluded.imported_at"
      )
      .run(result.id, JSON.stringify(result), result.importedAt);
  }

  private async request(path: string): Promise<unknown> {
    if (this.closed) throw new AppError("CEE_DATA_UNAVAILABLE", "角色资料服务已关闭");
    // 冷却由所有出站共享：别处收到限流时这里也不发请求。
    if (this.queue.size >= 6 || this.upstream.cooldownRemainingMs() > 0)
      throw new AppError("BANGUMI_RATE_LIMITED", "资料请求过多，请稍后重试");
    // 排队、等待共享限速时隙、读取响应共用一份预算。过期任务不能在玩家离开后继续回源。
    const signal = AbortSignal.timeout(REQUEST_BUDGET_MS);
    try {
      return await this.queue.add(() => this.fetchJson(path, signal), { signal });
    } catch (error) {
      if (signal.aborted) throw new AppError("CEE_UPSTREAM_UNAVAILABLE", "读取 Bangumi 资料超时");
      throw error;
    }
  }

  private async fetchJson(path: string, signal: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await this.upstream.fetch(`${this.apiBase}${path}`, {
        headers: { Accept: "application/json" },
        signal,
        timeoutMs: REQUEST_BUDGET_MS,
        priority: "interactive",
      });
    } catch (error) {
      if (isAppError(error) && error.code === "BANGUMI_RATE_LIMITED")
        throw new AppError("BANGUMI_RATE_LIMITED", "资料请求过多，请稍后重试");
      throw new AppError("CEE_UPSTREAM_UNAVAILABLE", "暂时无法连接 Bangumi 资料服务");
    }
    if (response.status === 404) throw new AppError("CEE_DATA_NOT_FOUND", "Bangumi 资料不存在");
    if (!response.ok) throw new AppError("CEE_IMPORT_FAILED", "读取 Bangumi 资料失败");
    try {
      return await response.json();
    } catch {
      throw new AppError("CEE_DATA_INVALID", "Bangumi 资料格式无效");
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await Promise.allSettled(this.inFlight.values());
    await this.queue.onIdle();
    if (this.ownsStore) this.store.close();
  }
}
