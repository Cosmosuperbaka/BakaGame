import type { EventLogger } from "../EventLogger";
import { describeError } from "../EventLogger";
import type { CEEFranchiseTable } from "./CEEFranchiseReader";

/** 番组数据天天在更新，系列也跟着每天重算一次；算不出来时隔一会儿再试。 */
const REFRESH_MS = 24 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
/** 开机时大家都在抢处理器，等站点稳下来再算。 */
const WARM_UP_MS = 60_000;
/** 正常十几秒就算完。线程要是没声没响地没了，不能让等着出题的人一直等下去。 */
const DERIVE_TIMEOUT_MS = 2 * 60_000;

export interface CEEFranchiseIndexOptions {
  readonly derive: () => Promise<CEEFranchiseTable>;
  readonly logger?: Pick<EventLogger, "info" | "error">;
  readonly now?: () => number;
}

/** 查角色属于哪个作品系列。第一次要等算完；之后一直用现成的，到期在后台重算。 */
export class CEEFranchiseIndex {
  private table: CEEFranchiseTable | null = null;
  private loading: Promise<void> | null = null;
  private expiresAt = -Infinity;
  private warmUp: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: CEEFranchiseIndexOptions) {}

  /** 过一会儿就先算好，免得第一位出题的裁判干等。 */
  start(): void {
    this.warmUp = setTimeout(() => void this.refresh(), WARM_UP_MS);
    this.warmUp.unref();
  }

  readonly of = async (characterId: number): Promise<{ id: string; name: string } | null> => {
    const refreshed = this.refresh();
    if (!this.table) await refreshed;
    if (!this.table) return null;
    const { characters, franchises, names } = this.table;
    const franchise = franchises[indexOf(characters, characterId)];
    return franchise === undefined ? null : { id: String(franchise), name: names.get(franchise)! };
  };

  close(): void {
    clearTimeout(this.warmUp);
  }

  private refresh(): Promise<void> {
    const { derive, logger, now = Date.now } = this.options;
    if (this.loading) return this.loading;
    if (now() < this.expiresAt) return Promise.resolve();
    const startedAt = now();
    this.loading = derive()
      .then(
        (table) => {
          this.table = table;
          this.expiresAt = now() + REFRESH_MS;
          logger?.info("作品系列已推算", {
            franchises: table.names.size,
            characters: table.characters.length,
            elapsedMs: now() - startedAt,
          });
        },
        (error: unknown) => {
          this.expiresAt = now() + RETRY_MS;
          logger?.error("作品系列推算失败，暂时沿用上一份结果", describeError(error));
        }
      )
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }
}

/** 在升序数组里二分查找，没有时为 -1。 */
function indexOf(sorted: Int32Array, target: number): number {
  let low = 0;
  let high = sorted.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const value = sorted[middle]!;
    if (value === target) return middle;
    if (value < target) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
}

/**
 * 起一条线程把系列算出来，交回结果就结束。
 * 线程不拖住进程退出；`smol` 让它勤快些回收内存，免得几秒里多占好几百兆。
 */
export const deriveCEEFranchisesInWorker = (
  dbPath: string,
  timeoutMs = DERIVE_TIMEOUT_MS
): Promise<CEEFranchiseTable> =>
  new Promise<CEEFranchiseTable>((resolve, reject) => {
    const worker = new Worker(new URL("./CEEFranchiseWorker.ts", import.meta.url).href, {
      ref: false,
      smol: true,
    });
    const finish = (settle: () => void): void => {
      clearTimeout(timer);
      worker.terminate();
      settle();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("推算作品系列超时"))), timeoutMs);
    timer.unref();
    worker.onmessage = ({ data }: MessageEvent<CEEFranchiseTable>) => finish(() => resolve(data));
    worker.onerror = ({ message }) => finish(() => reject(new Error(message)));
    worker.postMessage(dbPath);
  });
