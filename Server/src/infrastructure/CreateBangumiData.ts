import { BangumiWorkerProvider } from "./BangumiWorkerProvider";
import { CEECharacterWorkerProvider } from "./CEECharacterWorkerProvider";
import { BangumiDataWorkerClient, type BangumiWorkerLogger } from "./BangumiDataWorkerClient";
import type { DatasetInit } from "./OpenDataset";
import type { TagDiffOptions } from "./BangumiDataWorker";
import type { SubjectUpdaterInit } from "./SubjectUpdater";
import type { R2Config } from "./R2ImageStore";
import { isServerSentryEnabled } from "./Sentry";

export interface BangumiDataBundle {
  /** 猜歌侧门面，实现 `BangumiDataProvider`。 */
  song: BangumiWorkerProvider;
  /** CEE 侧门面，实现 `CEEDataProvider`。 */
  cee: CEECharacterWorkerProvider;
  /** 唯一 Worker 的持有者：关闭资源时调它，不要分别关两个门面。 */
  client: BangumiDataWorkerClient;
}

/** 起**一个**数据 Worker（合流理由见 `BangumiDataWorker`），并给出猜歌与 CEE 两个门面。 */
export function createBangumiData(options: {
  /** 猜歌与 CEE 共用的数据集与上游配置。 */
  dataset: DatasetInit;
  tagDiff?: TagDiffOptions;
  imagesDir?: string;
  /** 配上就把新图写进 R2（本地只留索引）；不配则沿用本地分片。 */
  r2?: R2Config;
  updater?: SubjectUpdaterInit;
  /**
   * 数据线程日志的唯一结构化出口（生产传 `EventLogger`）。不传时线程日志只落 stderr：
   * 更新器每轮结果、每日发现摘要、线程崩溃与重启都进不了观测平台。
   */
  logger?: BangumiWorkerLogger;
}): BangumiDataBundle {
  const client = new BangumiDataWorkerClient(options.logger);
  // 一次 init 同时建两边的数据源；两个门面共用这个 Promise，不会各发起一次。
  const ready = client.init({
    method: "init",
    dataset: options.dataset,
    observeImageLookups: isServerSentryEnabled(),
    tagDiff: options.tagDiff,
    imagesDir: options.imagesDir,
    r2: options.r2,
    updater: options.updater,
  });
  return {
    client,
    song: new BangumiWorkerProvider(client, ready),
    cee: new CEECharacterWorkerProvider(client, ready),
  };
}
