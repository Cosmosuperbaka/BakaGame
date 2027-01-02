import { statSync } from "node:fs";
import { AppError, isAppError } from "../domain/Errors";
import { toErrorContext, type BangumiErrorContext } from "./BangumiDataWorkerError";
import { CEECharacterRepository } from "./CEECharacterRepository";
import type { CEEImageLookupMetric } from "./CEEData";
import { CEE_RANKED_AIGA_OPENING_ID } from "../domain/CEERankedBotProfile";
import { assembleCEERankedOpenings } from "../domain/CEERankedOpeningBook";
import { LocalBangumiProvider } from "./LocalBangumiProvider";
import { readDatasetStatus } from "./BangumiMirrorStatus";
import { DailyTaskRetry } from "./DailyTaskRetry";
import { nextDailyRunAt, scheduleDatasetBackup } from "./DatasetBackup";
import { scheduleTagDiffSync, syncTagDiff, type TagDiffResult } from "./TagDiffSync";
import { syncCCBTags } from "./CCBTagSync";
import { BangumiSearchIndex } from "./BangumiSearchIndex";
import { EnrichmentStore } from "./EnrichmentStore";
import { BangumiUpstream } from "./BangumiUpstream";
import { openDataset } from "./OpenDataset";
import { SubjectUpdater, type SubjectUpdaterInit } from "./SubjectUpdater";
import type { AnimeAutoFilters } from "../shared/Index";
import type { BangumiMirrorSnapshot } from "../shared/BangumiMirror";
import type { DatasetInit } from "./OpenDataset";
import type { CEECharacterView, CEEImageSize, CEESettings } from "../shared/CEE";
import type { CEETournamentAnswerPopularity } from "../shared/CEETournamentRules";

/**
 * 猜歌与 CEE 共用的唯一数据 Worker。
 *
 * 两个玩法此前各起一个 Worker（`BangumiWorker` / `CEECharacterWorker`），各自打开
 * SQLite 与 Meilisearch。数据集改为**可写**之后，两个进程同时写同一个库文件会出现
 * 写写冲突；合到这里之后写操作天然串行，不需要跨 Worker 的锁或队列。
 *
 * 方法按 `song.` / `cee.` 前缀分派：两边的 `searchSubjects` 语义不同（猜歌带
 * 年份/评分过滤、CEE 带作品类型），合名会撞车，所以保留命名空间。
 */
export type BangumiDataRequest =
  | {
      id: number;
      method: "init";
      /** 猜歌与 CEE 共用的数据集与上游配置，两条链路的选项由本线程派生。 */
      dataset: DatasetInit;
      observeImageLookups?: boolean;
      tagDiff?: TagDiffOptions;
      updater?: SubjectUpdaterInit;
    }
  // ---- 猜歌 ----
  | {
      id: number;
      method: "song.searchSubjects";
      keyword: string;
      limit?: number;
      filters?: AnimeAutoFilters;
    }
  | { id: number; method: "song.getSubject"; subjectId: string; waitForImage?: boolean }
  | { id: number; method: "song.resolveCharacterImage"; characterId: number }
  | { id: number; method: "song.resolveSubjectImage"; subjectId: string }
  // ---- CEE ----
  | { id: number; method: "cee.searchCharacters"; keyword: string; limit: number }
  | { id: number; method: "cee.searchSubjects"; keyword: string; limit: number; types?: number[] }
  | { id: number; method: "cee.getSubjectCharacters"; subjectId: number; limit?: number }
  | { id: number; method: "cee.getSubjects"; subjectIds: number[] }
  | { id: number; method: "cee.getRawCharacter"; characterId: number }
  | { id: number; method: "cee.getCharacter"; characterId: number; settings: CEESettings }
  /** 一批角色只占一个排队名额；题库里没有的略过。 */
  | { id: number; method: "cee.getCharacters"; characterIds: number[]; settings: CEESettings }
  | {
      id: number;
      method: "cee.chooseRandomCharacter";
      settings: CEESettings;
      rolls: number[];
      answerPopularity?: CEETournamentAnswerPopularity;
    }
  /** 排位题库：整档答案池 + 开局谱评估出的开局 + 题库外开局视图，一次性算好在 worker 里。 */
  | { id: number; method: "cee.rankedPool"; settings: CEESettings }
  | { id: number; method: "cee.importDirectory"; indexId: number }
  | { id: number; method: "cee.resolveCharacterImage"; characterId: number; size?: CEEImageSize }
  | { id: number; method: "cee.resolveSubjectImage"; subjectId: number; size?: CEEImageSize }
  /** 拉取并应用上游的角色标签增量（CCB-TagsCI 产出）。 */
  | { id: number; method: "cee.syncTagDiff" }
  // ---- 运行时更新器（阶段 6）----
  /** 上报在线玩家数：更新器据此在 10~100 req/s 之间调整上游速率。 */
  | { id: number; method: "updater.reportLoad"; players: number }
  /** 玩家点开过的条目：过期就异步回源更新一次。 */
  | { id: number; method: "updater.refreshSubject"; subjectId: number }
  /** 运维快照：排障时看更新器是否在跑、跑多快。 */
  | { id: number; method: "updater.stats" }
  /** 后台状态页：数据集、更新器、计划与搜索索引的现状。 */
  | { id: number; method: "mirror.status" }
  | { id: number; method: "close" };

export type BangumiDataReply = { type: "reply"; id: number } & (
  | { ok: true; value: unknown }
  | { ok: false; code: string; message: string; error?: BangumiErrorContext }
);

/**
 * worker → 主线程的日志帧。
 *
 * worker 线程没有 Sentry、也不该有：唯一的观测出口是主线程的 `EventLogger`
 * （结构化真相源 + OTLP + Sentry 都在那边）。裸标准输出只进 stdout，既不经
 * 脱敏也不产生指标，采集链路里等于隐形。所以 worker 内所有日志统一走这个桥。
 */
export interface BangumiDataLogFrame {
  type: "log";
  level: "info" | "warn" | "error";
  /** 归因来源：请求的 `method`，或定时任务名（worker 里只有这一层知道是谁在说话）。 */
  source: string;
  message: string;
  error?: BangumiErrorContext;
}

export type BangumiDataFrame =
  BangumiDataReply | BangumiDataLogFrame | ({ type: "imageLookup" } & CEEImageLookupMetric);

/** 角色标签增量的来源与已应用版本的记录位置。 */
export type TagDiffOptions =
  | { treeUrl: string }
  | {
      diffUrl: string;
      /** 基线对不上时回退的全量产物地址；缺省由 diffUrl 同目录推导。 */
      fullUrl?: string;
      statePath: string;
    };

/** 一个 Worker 进程里同时持有两条数据链路；各自的初始化失败互不影响。 */
let song: LocalBangumiProvider | undefined;
let cee: CEECharacterRepository | undefined;
let songError: AppError | undefined;
let ceeError: AppError | undefined;
/** 备份定时器的停止函数；两条链路读的是同一个库，只起一份备份。 */
let stopBackup: (() => void) | undefined;
/** 新条目发现的当日补跑。 */
let discovery: DailyTaskRetry | undefined;
/** 标签增量定时的停止函数。 */
let stopTagDiff: (() => void) | undefined;
let tagDiff: TagDiffOptions | undefined;
let syncingTags: Promise<TagDiffResult> | undefined;

/** 手工和定时触发合并，防止慢一轮覆盖刚更新的版本。 */
function synchronizeTags(): Promise<TagDiffResult> {
  if (syncingTags) return syncingTags;
  if (!tagDiff) throw new AppError("CEE_DATA_UNAVAILABLE", "标签同步未配置");
  const repository = requireCee();
  syncingTags = (
    "treeUrl" in tagDiff
      ? syncCCBTags(repository, tagDiff.treeUrl)
      : syncTagDiff({ repository, ...tagDiff })
  ).finally(() => {
    syncingTags = undefined;
  });
  return syncingTags;
}
let updater: SubjectUpdater | undefined;
let searchIndex: BangumiSearchIndex | undefined;
/** 两条链路共用的回填缓存：同一个文件只开一条连接，建表与合并写入只有一份。 */
let enrichment: EnrichmentStore | undefined;
/** 唯一的上游出站口：限速时隙由更新器的当前速率决定，没有更新器时不限速。 */
const upstream = new BangumiUpstream({ rate: () => updater?.rate });
let datasetPath: string | undefined;
let datasetWriter = false;

/**
 * 两条链路共用一次 init，但**分别容错**：猜歌的库缺失不该让 CEE 一起不可用
 * （反之亦然）。失败只记在该侧，查询时再抛出来。
 */
const requireSong = () => {
  if (songError) throw songError;
  if (!song) throw new AppError("BANGUMI_DATA_UNAVAILABLE", "本地 Bangumi 数据尚未就绪");
  return song;
};
const requireCee = () => {
  if (ceeError) throw ceeError;
  if (!cee) throw new AppError("CEE_DATA_UNAVAILABLE", "本地角色数据尚未就绪");
  return cee;
};

const asAppError = (error: unknown, code: string) =>
  error instanceof AppError
    ? error
    : new AppError(code, error instanceof Error ? error.message : "本地数据初始化失败");

type InitRequest = Extract<BangumiDataRequest, { method: "init" }>;
type SongRequest = Extract<BangumiDataRequest, { method: `song.${string}` }>;
type CeeRequest = Extract<BangumiDataRequest, { method: `cee.${string}` }>;

/**
 * 两条链路共用的选项：数据集路径与上游配置来自同一份初始化参数，
 * 搜索适配器与回填缓存是本线程唯一的一份——索引只初始化一次、同一个文件只开一条连接。
 */
const linkOptions = (request: InitRequest) => {
  const { meilisearch: _unused, ...dataset } = request.dataset;
  return { ...dataset, search: searchIndex, enrichment, upstream };
};

/** 猜歌链路建库：失败只记在本侧（两链路可用性各自判定，见文件头）。 */
const initSongLink = async (request: InitRequest): Promise<void> => {
  try {
    // 玩家点开的条目登记到更新器：闭包引用，更新器晚一步创建也没关系。
    song = new LocalBangumiProvider({
      ...linkOptions(request),
      onSubjectView: (id) => updater?.requestRefresh(id),
      logger: bridgedLogger("song"),
    });
    await song.initialize();
  } catch (error) {
    song = undefined;
    songError = asAppError(error, "BANGUMI_DATA_UNAVAILABLE");
  }
};

/** CEE 链路建库：同样失败只记在该侧，查询时再抛出来。 */
const initCeeLink = async (request: InitRequest): Promise<void> => {
  try {
    cee = new CEECharacterRepository({
      ...linkOptions(request),
      onBackgroundError: (message, error) => postLog("warn", "cee", message, error),
      onImageLookup: request.observeImageLookups
        ? (metric) =>
            self.postMessage({ type: "imageLookup", ...metric } satisfies BangumiDataFrame)
        : undefined,
    });
    await cee.initialize();
  } catch (error) {
    cee = undefined;
    ceeError = asAppError(error, "CEE_DATA_UNAVAILABLE");
  }
};

/**
 * worker 线程唯一的日志出口：桥回主线程的 `EventLogger`。
 *
 * 本线程没有 Sentry，也不裸调标准 console 通道：那条路只进 stdout，既不经脱敏也不产生
 * 日志/指标，观测平台里等于隐形（定时任务的故障因此完全不可见）。
 */
const postLog = (
  level: BangumiDataLogFrame["level"],
  source: string,
  message: string,
  error?: unknown
): void => {
  self.postMessage({
    type: "log",
    level,
    source,
    message,
    ...(error === undefined ? {} : { error: toErrorContext(error) }),
  } satisfies BangumiDataLogFrame);
};

/**
 * 定时任务与更新器的日志适配器：把它们也收进同一条桥，source 标明是谁在说话。
 * 调用方带上的 `error` 随帧回传（主线程按它还原错误链），其余上下文已拼进消息正文。
 */
const bridgedLogger = (source: string) => ({
  info: (message: string) => postLog("info", source, message),
  warn: (message: string, context?: { error?: unknown }) =>
    postLog("warn", source, message, context?.error),
});

/**
 * 更新器自己开一条数据集连接：它与查询侧同处本线程，写操作天然串行，
 * 不必（也不该）去扒 provider 内部的句柄。
 * 起不来只记警告：数据集缺失时查询链路已经各自报错了，更新器不该再把它
 * 放大成 init 整体失败（那会让所有查询永久拿不到数据）。
 */
const createUpdater = (request: InitRequest): void => {
  try {
    updater =
      request.updater && !request.dataset.readonly
        ? new SubjectUpdater({
            db: openDataset(request.dataset.dbPath),
            catalog: cee
              ? {
                  checklistPath: `${request.dataset.dbPath}.recheck.json`,
                  acceptProfile: (id, raw) => requireCee().acceptCharacterProfile(id, raw),
                  readProfile: (id) => requireCee().readCharacterProfile(id),
                }
              : undefined,
            // 没配搜索就不建索引适配器：否则待同步队列会一直攒着却永远没人消费。
            search: searchIndex,
            enrichment,
            upstream,
            logger: bridgedLogger("updater"),
            ...request.updater,
          })
        : undefined;
    updater?.markDatasetFresh();
    updater?.start();
  } catch (error) {
    postLog("warn", "updater", "运行时更新器未启动", error);
    updater = undefined;
  }
};

const DISCOVERY_SOURCE = "maintenance.discoverNewSubjects";

/**
 * 每日维护：补上两份 dump 之间新出的作品与角色。没有这一步，搜索永远搜不到新番。
 * 返回这一轮有没有全部成功，没成功的由补跑接着来；失败在这里记日志并留痕，不往外抛。
 */
const discoverNewSubjectsOnce = async (request: InitRequest): Promise<boolean> => {
  const base = (request.dataset.apiBase ?? "").trim();
  if (!base) return true; // 未配置上游地址时静默跳过（本地开发常见）。
  try {
    const result = await requireCee().discoverNewSubjects(base, {
      // 刚入库的作品是这一刻从上游拿全的：登记为已刷新，免得刷新轮次又整条回源一遍。
      onImported: (subjectId) => updater?.markImported([subjectId]),
    });
    const { scan, characterScan } = result;
    const detail =
      `窗口自 ${result.window}，候选 ${result.candidates}，入库 ${result.added}，` +
      `跳过 ${result.skipped}（其中近几天查过 ${result.deferred}），失败 ${result.failed}` +
      (scan
        ? `；编号扫描 ${scan.from} → ${scan.cursor}（目标 ${scan.target}），` +
          `查 ${scan.checked}，入库 ${scan.added}${scan.stopped ? `，${scan.stopped}` : ""}`
        : "") +
      (characterScan
        ? `；角色扫描 ${characterScan.from} → ${characterScan.cursor}（目标 ${characterScan.target}），` +
          `查 ${characterScan.checked}，补关联 ${characterScan.synced} 部（新角色 ${characterScan.characters}），` +
          `入库 ${characterScan.added}${characterScan.stopped ? `，${characterScan.stopped}` : ""}`
        : "");
    // 失败样本带上作品编号与原因：只有计数的话，运维看到「失败 3」无从下手。
    const sample = [
      ...result.failures.slice(0, 3).map((item) => `${item.id}：${item.message}`),
      ...(result.indexError ? [`索引：${result.indexError}`] : []),
    ].join("；");
    postLog(
      result.failed || result.indexError ? "warn" : "info",
      DISCOVERY_SOURCE,
      `新条目发现：${detail}${sample ? `（${sample}）` : ""}`
    );
    updater?.recordMaintenanceRun({
      task: "discovery",
      ok: result.failed === 0,
      // 后台只看结果；窗口、游标这些排查用的数字留在上面那行日志里。
      summary: `新收录 ${result.added} 部作品${result.failed ? `，${result.failed} 部没成功` : ""}`,
      error: sample || null,
    });
    return result.failed === 0;
  } catch (error) {
    postLog("warn", DISCOVERY_SOURCE, "新条目发现失败", error);
    updater?.recordMaintenanceRun({
      task: "discovery",
      ok: false,
      summary: "收录失败",
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
};

/** 重启会丢掉排好的补跑：上次的结果留在数据集里，没成功就接着补，不必等到明天。 */
const scheduleDiscovery = (request: InitRequest): DailyTaskRetry => {
  const retry = new DailyTaskRetry({
    run: () => discoverNewSubjectsOnce(request),
    onScheduled: (delayMs) =>
      postLog(
        "info",
        DISCOVERY_SOURCE,
        `新条目发现上次没有全部成功，${Math.ceil(delayMs / 60_000)} 分钟后补跑`
      ),
  });
  const last = updater?.lastMaintenanceRun("discovery");
  if (last && !last.ok) retry.resume(last.finishedAt);
  return retry;
};

/**
 * 备份与标签增量的定时任务：库现在可写、且要由后端自己更新：没有快照就没有退路。启动先备一份，之后每天 04:00 覆盖。
 *
 * **只读片整段跳过**：备份是 `VACUUM INTO`、新条目发现要落库，两者都是对数据集的写。
 * 多进程分片下这些活只归主片（见 `CreateServer` 的 `datasetReadonly`），
 * 在只读连接上跑只会拿到 `SQLITE_READONLY`，还会把 `discoverNewSubjects` 变成重复打上游。
 */
const scheduleRuntimeMaintenance = (request: InitRequest): void => {
  if (request.dataset.readonly) return;
  const daily = scheduleDiscovery(request);
  discovery = daily;
  stopBackup = scheduleDatasetBackup({
    dbPath: request.dataset.dbPath,
    backupPath: `${request.dataset.dbPath}.backup`,
    logger: bridgedLogger("maintenance.backup"),
    onResult: ({ ok, error }) =>
      updater?.recordMaintenanceRun({
        task: "backup",
        ok,
        summary: ok ? "已备份" : "备份失败",
        error,
      }),
    // 备份期间停更新器：VACUUM INTO 出一致快照，别让写入拖长它。
    onBackup: { pause: () => updater?.pause(), resume: () => updater?.resume() },
    onDailyTask: () => daily.runDaily(),
  });
  // 原版清单和增量只选其一，不能交替把角色词表写回不同版本。
  stopTagDiff = tagDiff
    ? scheduleTagDiffSync({
        synchronize: synchronizeTags,
        retryDelaysMs:
          "treeUrl" in tagDiff ? [15, 30, 60, 120].map((minutes) => minutes * 60_000) : undefined,
        logger: bridgedLogger("maintenance.tagDiff"),
        onResult: (run) => updater?.recordMaintenanceRun({ task: "tagDiff", ...run }),
      })
    : undefined;
};

/** 状态页读库另开只读连接：只读分片与未启用更新器时同样要能看到数量。 */
const readMirrorDataset = (): BangumiMirrorSnapshot["dataset"] => {
  if (!datasetPath) return null;
  try {
    const db = openDataset(datasetPath, true);
    try {
      return {
        ...readDatasetStatus(db, Date.now()),
        fileUpdatedAt: Math.floor(statSync(datasetPath).mtimeMs),
      };
    } finally {
      db.close();
    }
  } catch (error) {
    postLog("warn", "mirror.status", "读取数据集状态失败", error);
    return null;
  }
};

const readMirrorSearch = async (): Promise<BangumiMirrorSnapshot["search"]> => {
  const unavailable = { healthy: false, subjects: null, characters: null, isIndexing: false };
  if (!searchIndex) return { configured: false, ...unavailable };
  try {
    return { configured: true, healthy: true, ...(await searchIndex.status()) };
  } catch (error) {
    postLog("warn", "mirror.status", "读取搜索索引状态失败", error);
    return { configured: true, ...unavailable };
  }
};

const readMirrorSnapshot = async (): Promise<BangumiMirrorSnapshot> => ({
  role: datasetWriter ? "writer" : "reader",
  dataset: readMirrorDataset(),
  updater: updater?.runtime() ?? null,
  schedule: {
    nextDailyAt: datasetWriter ? nextDailyRunAt(Date.now()) : null,
    tagDiffConfigured: Boolean(tagDiff),
  },
  search: await readMirrorSearch(),
});

/** 两条链路共用一次 init，但分别容错；两边的库各自建索引，串行初始化。 */
const initRuntime = async (request: InitRequest): Promise<true> => {
  datasetPath = request.dataset.dbPath;
  datasetWriter = !request.dataset.readonly;
  searchIndex = request.dataset.meilisearch?.apiKey
    ? new BangumiSearchIndex({
        apiKey: request.dataset.meilisearch.apiKey,
        host: request.dataset.meilisearch.host,
      })
    : undefined;
  // 回填缓存打不开时不在这里一刀切：交给两条链路各自按路径再开一次，各自带着自己的错误码失败。
  try {
    enrichment = request.dataset.enrichmentPath
      ? new EnrichmentStore(request.dataset.enrichmentPath)
      : undefined;
  } catch {
    enrichment = undefined;
  }
  // 同一进程内共用一个 Meilisearch 客户端即可，但索引写入仍由各自适配器排队，
  // 并发只会让两边互相拖慢。
  await initSongLink(request);
  await initCeeLink(request);
  tagDiff = request.dataset.readonly ? undefined : request.tagDiff;
  createUpdater(request);
  scheduleRuntimeMaintenance(request);
  return true;
};

const closeRuntime = async (): Promise<true> => {
  await updater?.stop();
  updater = undefined;
  stopTagDiff?.();
  stopTagDiff = undefined;
  stopBackup?.();
  stopBackup = undefined;
  discovery?.stop();
  discovery = undefined;
  await Promise.allSettled([cee, song].map((database) => Promise.resolve(database?.close())));
  enrichment?.close();
  enrichment = undefined;
  song = undefined;
  cee = undefined;
  songError = undefined;
  ceeError = undefined;
  return true;
};

const dispatchSongRequest = async (
  request: SongRequest,
  provider: LocalBangumiProvider
): Promise<unknown> => {
  switch (request.method) {
    case "song.searchSubjects":
      return provider.searchSubjects(request.keyword, request.limit, request.filters);
    case "song.getSubject":
      return provider.getSubject(request.subjectId, { waitForImage: request.waitForImage });
    case "song.resolveCharacterImage":
      return provider.resolveCharacterImage(request.characterId);
    case "song.resolveSubjectImage":
      return provider.resolveSubjectImage(request.subjectId);
  }
  return undefined;
};

/**
 * 允许缺席的角色视图：开局谱来自全库分析，回放里的角色可能已经下架，数据集里没有时返回 undefined。
 * 库损坏或未就绪之类的故障必须照原样抛出，否则会被静默降级成人机没有开局谱、回放没有资料。
 */
const viewOfCharacter = async (
  repository: CEECharacterRepository,
  id: number,
  settings: CEESettings
): Promise<CEECharacterView | undefined> => {
  try {
    return await repository.getCharacter(id, settings);
  } catch (error) {
    if (isAppError(error) && error.code === "CEE_CHARACTER_NOT_FOUND") return undefined;
    throw error;
  }
};

const dispatchCeeRequest = async (
  request: CeeRequest,
  repository: CEECharacterRepository
): Promise<unknown> => {
  switch (request.method) {
    case "cee.searchCharacters":
      return repository.searchCharacters(request.keyword, request.limit);
    case "cee.searchSubjects":
      return repository.searchSubjects(request.keyword, request.limit, request.types);
    case "cee.getSubjectCharacters": {
      const cast = await repository.getSubjectCharacters(request.subjectId, request.limit);
      // 仅登记确实返回给玩家的公开名册。空结果、任意外部编号和练习机器人都不触发回源。
      if (cast.length && request.limit === undefined) updater?.requestCast(request.subjectId);
      return cast;
    }
    case "cee.getSubjects":
      return repository.getSubjects(request.subjectIds);
    case "cee.getRawCharacter": {
      const raw = await repository.getRawCharacter(request.characterId);
      updater?.requestCharacter(raw.id, raw.appearances);
      return raw;
    }
    case "cee.getCharacter": {
      const view = await repository.getCharacter(request.characterId, request.settings);
      updater?.requestCharacter(view.id, view.appearances);
      return view;
    }
    case "cee.getCharacters": {
      const views: CEECharacterView[] = [];
      for (const id of request.characterIds) {
        const view = await viewOfCharacter(repository, id, request.settings);
        if (view) views.push(view);
      }
      return views;
    }
    case "cee.chooseRandomCharacter": {
      let cursor = 0;
      const view = await repository.chooseRandomCharacter(
        request.settings,
        () => {
          const roll = request.rolls[cursor++];
          if (roll === undefined) throw new AppError("CEE_DATA_INVALID", "随机采样参数不完整");
          return roll;
        },
        request.answerPopularity
      );
      updater?.requestCharacter(view.id, view.appearances);
      return view;
    }
    case "cee.rankedPool": {
      const candidates = await repository.listRankedCandidates(request.settings);
      // 开局评估要拿每个开局对整档题库算一遍反馈，必须留在 worker 线程，回主线程会卡住游戏循环。
      const { openings, extras } = await assembleCEERankedOpenings({
        candidates,
        settings: request.settings,
        viewOf: (id) => viewOfCharacter(repository, id, request.settings),
        extraIds: [CEE_RANKED_AIGA_OPENING_ID],
      });
      return { candidates, openings, extras };
    }
    case "cee.importDirectory":
      return repository.importDirectory(request.indexId);
    case "cee.resolveCharacterImage":
      return repository.resolveCharacterImage(request.characterId, request.size);
    case "cee.resolveSubjectImage":
      return repository.resolveSubjectImage(request.subjectId, request.size);
    case "cee.syncTagDiff":
      return synchronizeTags();
  }
  return undefined;
};

/** 前缀分派要靠类型谓词收窄：`startsWith` 本身不动判别联合的类型。 */
const isSongRequest = (request: BangumiDataRequest): request is SongRequest =>
  request.method.startsWith("song.");

const dispatchRequest = async (request: BangumiDataRequest): Promise<unknown> => {
  if (request.method === "init") return initRuntime(request);
  if (request.method === "close") return closeRuntime();
  if (request.method === "updater.reportLoad") {
    updater?.reportLoad(request.players);
    return true;
  }
  if (request.method === "updater.stats") return updater?.stats() ?? { running: false };
  if (request.method === "mirror.status") return readMirrorSnapshot();
  if (request.method === "updater.refreshSubject")
    return updater ? updater.refresh(request.subjectId) : false;
  if (isSongRequest(request)) return dispatchSongRequest(request, requireSong());
  return dispatchCeeRequest(request, requireCee());
};

/**
 * 失败回包：只对**非业务错误**上报表——`CEE_CHARACTER_NOT_FOUND` 这类是正常返回路径，
 * 报出来会污染排障日志（线上要看的是程序异常，不是用户搜了个不存在的角色）。
 * 业务错误仍然带 stack：主线程据此归因，但不再裸打 console。
 */
const replyWithFailure = (request: BangumiDataRequest, error: unknown): void => {
  if (!(error instanceof AppError)) {
    postLog("error", request.method, `Bangumi 数据 Worker 查询异常：${request.method}`, error);
  }
  // 搜索服务故障按请求所属玩法归一 code：猜歌侧要能被 FallbackBangumiProvider 识别
  // （它只接 BANGUMI_DATA_UNAVAILABLE / BANGUMI_QUERY_TIMEOUT），不能一概记成 CEE 的 code。
  const fromSongLink = request.method.startsWith("song.");
  const code =
    error instanceof AppError
      ? error.code
      : fromSongLink
        ? "BANGUMI_DATA_UNAVAILABLE"
        : "CEE_DATA_UNAVAILABLE";
  self.postMessage({
    type: "reply",
    id: request.id,
    ok: false,
    code,
    message: error instanceof AppError ? error.message : "本地 Bangumi 数据读取失败",
    error: toErrorContext(error),
  } satisfies BangumiDataReply);
};

self.onmessage = async ({ data: request }: MessageEvent<BangumiDataRequest>) => {
  try {
    const value = await dispatchRequest(request);
    self.postMessage({ type: "reply", id: request.id, ok: true, value } satisfies BangumiDataReply);
  } catch (error) {
    replyWithFailure(request, error);
  }
};
