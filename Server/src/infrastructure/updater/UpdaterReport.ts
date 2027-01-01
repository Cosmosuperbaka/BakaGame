import type { SubjectUpdaterLogger } from "./UpdaterLogger";

/** 汇总间隔：日志桥已接到观测平台，逐条记会在上游故障时一轮刷出上千条告警。 */
const DEFAULT_REPORT_INTERVAL_MS = 60 * 60 * 1_000;
/** 失败样本只留前几条：同一种故障重复几百次没有信息量。 */
const MAX_SAMPLES = 3;

/** 计数项与它在摘要里的说法；顺序即摘要里的顺序。 */
const COUNTERS = {
  refreshed: "刷新成功",
  failed: "刷新失败",
  rateLimited: "限流顺延",
  gone: "上游已无此条目",
  nsfw: "上游标记 nsfw",
  relationSynced: "关联已核对",
  characters: "新增角色",
  characterLinks: "更新角色关联",
  catalogChecked: "核对角色资料和作品",
  catalogFailed: "角色资料核对失败",
  music: "新增曲目",
  characterImages: "角色图片地址",
  indexFailed: "索引同步失败",
  imageFailed: "角色图片地址没问到",
} as const;

export type UpdaterCounter = keyof typeof COUNTERS;

/** 出现任何一项就按告警级记：这些是需要人看的故障，其余只是进度。 */
const PROBLEMS: ReadonlySet<UpdaterCounter> = new Set([
  "failed",
  "indexFailed",
  "imageFailed",
  "catalogFailed",
]);

/**
 * 更新器的运行摘要：逐条结果只计数，按固定间隔合成一条日志。
 *
 * 更新器一天要回源数千次，限流、单条失败都是常态里的小概率事件。逐条记日志的话，
 * 上游一次故障就是一轮上千条告警，观测平台的配额和排障视线一起被淹没；只记计数又说不清为什么，
 * 所以摘要带前几条失败样本。
 */
export class UpdaterReport {
  private readonly counts = new Map<UpdaterCounter, number>();
  private samples: string[] = [];
  private windowStartedAt: number;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly now: () => number,
    private readonly logger?: SubjectUpdaterLogger,
    private readonly intervalMs = DEFAULT_REPORT_INTERVAL_MS
  ) {
    this.windowStartedAt = now();
  }

  count(counter: UpdaterCounter, by = 1): void {
    if (by <= 0) return;
    this.counts.set(counter, (this.counts.get(counter) ?? 0) + by);
  }

  /** 记一次问题：计数，并在样本未满时留下原因。 */
  problem(counter: UpdaterCounter, sample: string): void {
    this.count(counter);
    if (this.samples.length < MAX_SAMPLES) this.samples.push(sample);
  }

  start(): void {
    this.timer = setInterval(() => this.flush(), this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.flush();
  }

  /** 每个窗口只发一次摘要，停机时结清剩余计数。 */
  flush(): void {
    const now = this.now();
    const parts = (Object.keys(COUNTERS) as UpdaterCounter[])
      .filter((counter) => this.counts.get(counter))
      .map((counter) => `${COUNTERS[counter]} ${this.counts.get(counter)}`);
    if (parts.length) {
      const minutes = Math.max(1, Math.round((now - this.windowStartedAt) / 60_000));
      const sample = this.samples.length ? `；样本：${this.samples.join("；")}` : "";
      const message = `作品更新（近 ${minutes} 分钟）：${parts.join("，")}${sample}`;
      const problematic = [...PROBLEMS].some((counter) => this.counts.get(counter));
      if (problematic) this.logger?.warn?.(message);
      else this.logger?.info?.(message);
    }
    this.counts.clear();
    this.samples = [];
    this.windowStartedAt = now;
  }
}
