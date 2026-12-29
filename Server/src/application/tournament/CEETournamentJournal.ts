// ==================== 赛事：写入队列 ====================
// 对局与名单以内存为准：改完立刻推给大家，再按次序写进数据库。每个赛事同一时间只有一个事务在写，
// 期间的改动并进下一批；写不进去就退避重试，不拦着比赛继续。
import type { CEETournamentRecord } from "../../domain/tournament/CEETournamentRecord";
import type { CEETournamentWallet } from "../../domain/tournament/CEETournamentWallets";
import type { CEETournamentTalliedStats } from "../../domain/tournament/CEETournamentTally";
import { describeError, type EventLogger } from "../../infrastructure/EventLogger";
import { ceeTournamentRowOf } from "./CEETournamentListing";
import type { CEETournamentAppend, CEETournamentStore } from "./CEETournamentStore";

/** 计时器接缝：到点执行，返回取消函数。 */
export type CEETournamentTimer = (callback: () => void, ms: number) => () => void;

const RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/** 等着写的改动：记录与钱包只留最新的一份，事件与打完的各场数据一条都不能少。 */
interface Pending {
  readonly record: CEETournamentRecord | null;
  readonly events: readonly CEETournamentAppend[];
  readonly stats: readonly CEETournamentTalliedStats[];
  readonly wallets: ReadonlyMap<string, CEETournamentWallet>;
}
const NOTHING: Pending = { record: null, events: [], stats: [], wallets: new Map() };
const join = (older: Pending, newer: Partial<Pending>): Pending => ({
  record: newer.record ?? older.record,
  events: [...older.events, ...(newer.events ?? [])],
  stats: [...older.stats, ...(newer.stats ?? [])],
  wallets: new Map([...older.wallets, ...(newer.wallets ?? [])]),
});

interface Queue {
  pending: Pending;
  writing: Promise<void> | null;
  /** 连着失败了几次；写成一次就清零。 */
  failures: number;
  cancelRetry: (() => void) | null;
}
export interface CEETournamentJournalOptions {
  readonly store: Pick<CEETournamentStore, "save">;
  readonly now: () => number;
  readonly setTimer: CEETournamentTimer;
  readonly logger: Pick<EventLogger, "warn" | "error"> | undefined;
  /** 一个赛事从写得进变成写不进、或恢复过来：要让管理员看到。 */
  readonly onHealth: (tournamentId: string) => void;
}

export class CEETournamentJournal {
  /** 只留着还有东西没写完的赛事。 */
  private readonly queues = new Map<string, Queue>();
  private phase: "running" | "draining" | "closed" = "running";

  constructor(private readonly options: CEETournamentJournalOptions) {}

  /** 记录换了新的一份。与同一轮同步代码里的其他改动在同一个事务里写。 */
  save(record: CEETournamentRecord): void {
    this.add(record.id, { record });
  }
  append(tournamentId: string, event: CEETournamentAppend): void {
    this.add(tournamentId, { events: [event] });
  }
  saveStats(tournamentId: string, stats: CEETournamentTalliedStats): void {
    this.add(tournamentId, { stats: [stats] });
  }
  saveWallet(tournamentId: string, accountId: string, wallet: CEETournamentWallet): void {
    this.add(tournamentId, { wallets: new Map([[accountId, wallet]]) });
  }
  isPending(tournamentId: string): boolean {
    return this.queues.has(tournamentId);
  }
  isFailing(tournamentId: string): boolean {
    return (this.queues.get(tournamentId)?.failures ?? 0) > 0;
  }

  /** 等这个赛事写完；没写成就抛出原因，改动仍留在队列里。 */
  async settled(tournamentId: string): Promise<void> {
    for (let queue = this.queues.get(tournamentId); queue; queue = this.queues.get(tournamentId)) {
      if (this.phase === "closed") throw new Error("赛事写入队列已经关闭");
      this.pump(tournamentId, queue);
      await queue.writing;
      if (queue.failures > 0) throw new Error("赛事改动没有写进数据库");
    }
  }
  /** 停机前最后写一次。写不进去的留下编号，不再重试。 */
  async drain(timeoutMs: number): Promise<void> {
    this.phase = "draining";
    const timeout = Promise.withResolvers<void>();
    const cancel = this.options.setTimer(timeout.resolve, timeoutMs);
    try {
      const writes = [...this.queues.keys()].map((id) => this.settled(id));
      await Promise.race([Promise.allSettled(writes), timeout.promise]);
    } finally {
      this.phase = "closed";
      cancel();
    }
    if (this.queues.size > 0) {
      this.options.logger?.error("停机时还有赛事改动没写进数据库", {
        tournaments: [...this.queues.keys()],
      });
      throw new Error("停机时赛事写入没有完成");
    }
  }

  private add(tournamentId: string, change: Partial<Pending>): void {
    if (this.phase !== "running") throw new Error("赛事写入队列已停止接收改动");
    const known = this.queues.get(tournamentId);
    if (known) {
      known.pending = join(known.pending, change);
      return;
    }
    const queue: Queue = {
      pending: join(NOTHING, change),
      writing: null,
      failures: 0,
      cancelRetry: null,
    };
    this.queues.set(tournamentId, queue);
    // 等这一轮同步代码跑完再写：定下名单的记录与第一题的事件必须落在同一个事务里。
    queueMicrotask(() => this.pump(tournamentId, queue));
  }
  private pump(tournamentId: string, queue: Queue): void {
    if (this.phase === "closed" || queue.writing || this.queues.get(tournamentId) !== queue) return;
    queue.cancelRetry?.();
    queue.cancelRetry = null;
    queue.writing = this.write(tournamentId, queue).finally(() => {
      queue.writing = null;
      if (queue.failures > 0) {
        if (this.phase === "running") this.retryLater(tournamentId, queue);
      } else if (queue.pending !== NOTHING) this.pump(tournamentId, queue);
      else this.queues.delete(tournamentId);
    });
  }
  private async write(tournamentId: string, queue: Queue): Promise<void> {
    const { store, now, logger, onHealth } = this.options;
    const { pending } = queue;
    queue.pending = NOTHING;
    const wasFailing = queue.failures > 0;
    try {
      const { record, ...changes } = pending;
      await store.save(tournamentId, {
        ...changes,
        row: record && ceeTournamentRowOf(record, now()),
      });
      queue.failures = 0;
    } catch (error) {
      // 放回去，期间又有的接在后面。
      queue.pending = join(pending, queue.pending);
      queue.failures += 1;
      const reason =
        this.phase === "running" ? "赛事改动没写进数据库，稍后重试" : "停机时赛事写入失败";
      logger?.error(reason, {
        tournamentId,
        failures: queue.failures,
        ...describeError(error),
      });
    }
    if (this.phase === "running" && wasFailing !== queue.failures > 0) onHealth(tournamentId);
  }
  private retryLater(tournamentId: string, queue: Queue): void {
    const wait = Math.min(RETRY_MS * 2 ** (queue.failures - 1), MAX_RETRY_MS);
    queue.cancelRetry = this.options.setTimer(() => this.pump(tournamentId, queue), wait);
  }
}
