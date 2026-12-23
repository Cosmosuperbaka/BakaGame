import { nextDailyRunAt } from "./DatasetBackup";

const MINUTE_MS = 60 * 1_000;
/** 第一次补跑等多久；同一天里逐次翻倍，上游长时间故障时不会反复硬撞。 */
const RETRY_BASE_MS = 60 * MINUTE_MS;
/** 启动后至少等这么久才补跑：避开启动期的初始化，也不让连续重启变成连续重跑。 */
const STARTUP_GRACE_MS = 5 * MINUTE_MS;

export interface DailyTaskRetryOptions {
  /** 跑一次任务，返回是否全部成功。失败由任务自己记日志与留痕，不往外抛。 */
  run: () => Promise<boolean>;
  /** 排好一次补跑时回报要等多久。 */
  onScheduled?: (delayMs: number) => void;
  now?: () => number;
}

/**
 * 每日任务的当日补跑：没有全部成功就隔一阵再来，直到成功或下一次每日时刻接手。
 *
 * 每日任务只在固定时刻跑一次，而上游故障可能持续大半天：只跑那一次的话，恰好撞上故障就要
 * 白等一整天；连着几天撞上，积压还会让之后的一轮超出时间预算。
 */
export class DailyTaskRetry {
  private readonly now: () => number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  private running = false;
  private stopped = false;

  constructor(private readonly options: DailyTaskRetryOptions) {
    this.now = options.now ?? Date.now;
  }

  /** 每日时刻到了：跑一次，补跑间隔从头算起。补跑还没结束时由它顶替这一次，不并行。 */
  async runDaily(): Promise<void> {
    this.retries = 0;
    await this.execute();
  }

  /** 进程启动时接上：上次在 `failedAt` 没成功，排好的补跑已随旧进程消失。 */
  resume(failedAt: number): void {
    const now = this.now();
    this.schedule(Math.max(failedAt + RETRY_BASE_MS - now, STARTUP_GRACE_MS));
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async execute(): Promise<void> {
    if (this.running || this.stopped) return;
    clearTimeout(this.timer);
    this.running = true;
    let ok: boolean;
    try {
      ok = await this.options.run();
    } finally {
      this.running = false;
    }
    if (ok) return;
    this.schedule(RETRY_BASE_MS * 2 ** this.retries);
    this.retries += 1;
  }

  private schedule(delayMs: number): void {
    const now = this.now();
    // 排到下一次每日时刻之后没有意义：那时本来就会跑。
    if (this.stopped || now + delayMs >= nextDailyRunAt(now)) return;
    this.timer = setTimeout(() => void this.execute(), delayMs);
    this.options.onScheduled?.(delayMs);
  }
}
