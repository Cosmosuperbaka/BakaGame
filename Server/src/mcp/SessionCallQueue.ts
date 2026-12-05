/**
 * 同一会话的工具调用串行执行：焦点、草稿、搜索与座位状态都挂在会话上，并行调用会互相踩踏，
 * 双发的 join 还会重复入房。等待与持有都有上限，一个挂起的调用不能永久堵死后续调用。
 */
const CALL_WAIT_MS = 30_000;
const CALL_HOLD_MAX_MS = 4 * 60_000;
const CALL_QUEUE_MAX = 8;
export const SESSION_BUSY = "BUSY：同一会话上一个调用仍在执行，请等它返回后再发下一个";

export class SessionCallQueue {
  private tail: Promise<void> = Promise.resolve();
  private queued = 0;

  constructor(
    private readonly waitMs = CALL_WAIT_MS,
    private readonly holdMs = CALL_HOLD_MAX_MS
  ) {}

  get active(): boolean {
    return this.queued > 0;
  }

  /**
   * 按会话串行执行 `run`。前一个调用超过等待上限仍未结束就如实回 BUSY（由 `onBusy` 构造），
   * 不无限排队；持有方超过持有上限会被强制放行，后续调用不会被一个挂起的调用永久堵住。
   */
  async run<T>(run: () => Promise<T>, onBusy: () => T): Promise<T> {
    if (this.queued >= CALL_QUEUE_MAX) return onBusy();
    this.queued += 1;
    const previous = this.tail;
    let release: () => void = () => undefined;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tail = mine;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    const turn = await Promise.race([
      previous.then(() => true),
      new Promise<boolean>((resolve) => {
        waitTimer = setTimeout(() => resolve(false), this.waitMs);
      }),
    ]);
    clearTimeout(waitTimer);
    if (!turn) {
      // 没轮到：把自己的位置让回去，后面的调用只需等前面真正持有锁的那个。
      this.queued -= 1;
      void previous.then(release);
      return onBusy();
    }
    const holdTimer = setTimeout(release, this.holdMs);
    try {
      return await run();
    } finally {
      clearTimeout(holdTimer);
      this.queued -= 1;
      release();
    }
  }
}
