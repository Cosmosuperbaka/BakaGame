import type { Database } from "bun:sqlite";
import { openDataset } from "./OpenDataset";
import {
  discoverNewSubjects,
  type DiscoveryOptions,
  type DiscoveryResult,
} from "./SubjectDiscovery";
import { AppError } from "../domain/Errors";
import type { CEERankedCandidate } from "../domain/CEERankedSolver";
import type {
  CEECharacterMatch,
  CEECharacterSummary,
  CEECharacterView,
  CEEDirectoryResult,
  CEEImageSize,
  CEESettings,
  CEESubjectSummary,
} from "../shared/CEE";
import type { CEETournamentAnswerPopularity } from "../shared/CEETournamentRules";
import type { CEEDataOptions, CEEDataProvider, CEERawCharacter } from "./CEEData";
import { CEEEnrichment } from "./CEEEnrichment";
import { BangumiSearchIndex } from "./BangumiSearchIndex";
import { CEESearch } from "./cee/CEECharacterSearch";
import { CEEIndexSync } from "./cee/CEEIndexSync";
import { writeCheckedProfile } from "./cee/CEEProfileStore";
import { CEEQuestionPicker } from "./cee/CEEQuestionPicker";
import { CEERawCharacterReader } from "./cee/CEERawCharacterReader";
import { CEETagStore, type TagSnapshot } from "./cee/CEETagStore";
import { positiveId, type CEEContext } from "./cee/Rows";
import { ceeSubjects } from "./cee/CEESubjectAccess";

/**
 * 生产环境由数据线程独占：SQLite 同步查询不会占用游戏主循环。
 *
 * 门面只持有两条连接（数据集与补全层）与生命周期，查询、抽样、标签与索引同步分在
 * `cee/` 下的各模块里。关闭顺序必须由门面统一：先排空在途资料请求，再关补全层，最后关数据集。
 */
export class CEECharacterRepository implements CEEDataProvider {
  private readonly db: Database;
  private readonly enrichment: CEEEnrichment;
  private readonly now: () => number;
  private readonly directoryImports = new Map<number, Promise<CEEDirectoryResult>>();
  private readonly search?: BangumiSearchIndex;
  private readonly ready: Promise<void>;
  private readonly searcher: CEESearch;
  private readonly reader: CEERawCharacterReader;
  private readonly picker: CEEQuestionPicker;
  private readonly tags: CEETagStore;
  private readonly indexSync: CEEIndexSync;
  private readonly onBackgroundError?: (message: string, error: unknown) => void;
  private closed = false;

  constructor(options: CEEDataOptions) {
    this.db = openDataset(options.dbPath, options.readonly);
    try {
      this.enrichment = new CEEEnrichment(options, this.db);
    } catch (error) {
      this.db.close();
      throw error;
    }
    this.now = options.now ?? Date.now;
    this.onBackgroundError = options.onBackgroundError;
    this.search =
      options.search ??
      (options.meilisearch ? new BangumiSearchIndex(options.meilisearch) : undefined);
    this.ready = this.search?.initialize(this.db) ?? Promise.resolve();
    const context: CEEContext = {
      db: this.db,
      enrichment: this.enrichment,
      now: this.now,
      search: this.search,
    };
    this.searcher = new CEESearch(context);
    this.reader = new CEERawCharacterReader(context);
    this.picker = new CEEQuestionPicker(context, this.reader);
    this.tags = new CEETagStore(this.db);
    this.indexSync = new CEEIndexSync(context);
  }

  async initialize(): Promise<void> {
    await this.ready;
  }

  async searchCharacters(keyword: string, limit = 20): Promise<CEECharacterMatch[]> {
    this.assertOpen();
    await this.ready;
    return this.searcher.searchCharacters(keyword, limit);
  }

  async searchSubjects(
    keyword: string,
    limit = 20,
    types = [1, 2, 4, 6]
  ): Promise<CEESubjectSummary[]> {
    this.assertOpen();
    await this.ready;
    return this.searcher.searchSubjects(keyword, limit, types);
  }

  async getSubjects(subjectIds: number[]): Promise<CEESubjectSummary[]> {
    this.assertOpen();
    await this.ready;
    return this.searcher.getSubjects(subjectIds);
  }

  async getSubjectCharacters(subjectId: number, limit?: number): Promise<CEECharacterSummary[]> {
    this.assertOpen();
    await this.ready;
    return this.searcher.getSubjectCharacters(subjectId, limit);
  }

  /** 应用角色标签增量；细则见标签存取模块。 */
  async applyTagChanges(
    replaced: Array<[number, string[]]>,
    removed: number[],
    version?: string
  ): Promise<void> {
    this.assertOpen();
    this.tags.applyTagChanges(replaced, removed, version);
  }

  /** 用全量产物整表重建角色标签。 */
  async replaceAllTags(entries: Array<[number, string[]]>, version?: string): Promise<void> {
    this.assertOpen();
    this.tags.replaceAllTags(entries, version);
  }

  readTagVersion(subjectId: number): string | undefined {
    this.assertOpen();
    return this.tags.readTagVersion(subjectId);
  }

  applyTagSnapshot(snapshot: TagSnapshot) {
    this.assertOpen();
    return this.tags.applyTagSnapshot(snapshot);
  }

  /**
   * 发现并导入新条目（每日维护调用）。
   *
   * 数据集是构建产物，两份 dump 之间新出的作品不会自己出现 —— 没有这一步，
   * 搜索永远搜不到新番。判据与全量构建一致：只收有角色的作品与带关联音乐的动画。
   */
  async discoverNewSubjects(
    base: string,
    options: Pick<DiscoveryOptions, "since" | "onImported"> = {}
  ): Promise<DiscoveryResult> {
    this.assertOpen();
    await this.ready;
    return discoverNewSubjects({
      ...options,
      db: this.db,
      base,
      search: this.search,
      upstream: this.enrichment.upstream,
    });
  }

  async getRawCharacter(id: number): Promise<CEERawCharacter> {
    this.assertOpen();
    await this.ready;
    return this.reader.getRawCharacter(id);
  }

  async getCharacter(id: number, settings: CEESettings): Promise<CEECharacterView> {
    this.assertOpen();
    await this.ready;
    const character = await this.reader.getCharacter(id, settings);
    this.supplementProfile(id);
    return character;
  }

  async chooseRandomCharacter(
    settings: CEESettings,
    random = Math.random,
    answerPopularity?: CEETournamentAnswerPopularity
  ): Promise<CEECharacterView> {
    this.assertOpen();
    await this.ready;
    const character = await this.picker.chooseRandomCharacter(settings, random, answerPopularity);
    this.supplementProfile(character.id);
    return character;
  }

  /** 在后台补资料，补到的译名与别名跟着写进检索；这一次用的还是库里现有的，不等它。 */
  private supplementProfile(id: number): void {
    this.enrichment
      .loadProfileOnce(id)
      .then((loaded) => (loaded ? this.indexSync.syncChangedCharacter(id) : undefined))
      .catch((error: unknown) => this.onBackgroundError?.("角色资料补充失败", error));
  }

  readCharacterProfile(id: number) {
    this.assertOpen();
    return this.enrichment.readCharacter(id);
  }

  /** 后台核对写回主库，避免在各片图片缓存中再存一份完整角色库。 */
  async acceptCharacterProfile(id: number, raw: unknown): Promise<boolean> {
    this.assertOpen();
    return writeCheckedProfile(this.db, id, this.enrichment.acceptCharacter(id, raw, false));
  }

  async listRankedCandidates(settings: CEESettings): Promise<CEERankedCandidate[]> {
    this.assertOpen();
    await this.ready;
    return this.picker.listRankedCandidates(settings);
  }

  async importDirectory(indexId: number): Promise<CEEDirectoryResult> {
    this.assertOpen();
    await this.ready;
    if (!positiveId(indexId)) throw new AppError("CEE_DIRECTORY_INVALID", "目录编号无效");
    const running = this.directoryImports.get(indexId);
    if (running) return structuredClone(await running);
    const request = this.loadDirectory(indexId).finally(() =>
      this.directoryImports.delete(indexId)
    );
    this.directoryImports.set(indexId, request);
    return structuredClone(await request);
  }

  private async loadDirectory(indexId: number): Promise<CEEDirectoryResult> {
    const ids = await this.enrichment.fetchDirectory(indexId);
    const available = new Set<number>();
    if (ids.length) {
      const rows = this.db
        .query(
          `SELECT id FROM ${ceeSubjects(this.db)} WHERE id IN (${ids.map(() => "?").join(",")})`
        )
        .all(...ids) as { id: number }[];
      for (const row of rows) available.add(row.id);
    }
    const result: CEEDirectoryResult = {
      id: indexId,
      subjectIds: ids.filter((id) => available.has(id)),
      missingSubjectIds: ids.filter((id) => !available.has(id)),
      importedAt: this.now(),
    };
    this.enrichment.saveDirectory(result);
    return result;
  }

  async resolveCharacterImage(
    id: number,
    size: CEEImageSize = "large"
  ): Promise<string | undefined> {
    this.assertOpen();
    await this.ready;
    if (!positiveId(id) || !this.db.query("SELECT id FROM characters WHERE id=?").get(id))
      return undefined;
    const imageUrl = await this.enrichment.resolveCharacterImage(id, size);
    // 索引同步只为把补全的中文名与别名写进检索，取图不必等它：Meilisearch 任务落定要数百毫秒到
    // 数秒，排位结果页逐张取图时这段等待会全压在玩家身上。失败不记为已同步，下次取图再试。
    this.indexSync
      .syncCharacterIndexOnce(id)
      .catch((error: unknown) => this.onBackgroundError?.("角色检索索引同步失败", error));
    return imageUrl;
  }

  async resolveSubjectImage(id: number, size: CEEImageSize = "large"): Promise<string | undefined> {
    this.assertOpen();
    await this.ready;
    if (!positiveId(id)) return undefined;
    const row = this.db
      .query<{ image: string | null }, [number]>(
        `SELECT image FROM ${ceeSubjects(this.db)} WHERE id=?`
      )
      .get(id);
    if (!row) return undefined;
    return this.enrichment.imageUrl(row.image) ?? this.enrichment.resolveSubjectImage(id, size);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await Promise.allSettled([this.ready, ...this.directoryImports.values()]);
    await this.enrichment.close();
    this.db.close();
  }

  private assertOpen(): void {
    if (this.closed) throw new AppError("CEE_DATA_UNAVAILABLE", "本地角色查询已关闭");
  }
}
