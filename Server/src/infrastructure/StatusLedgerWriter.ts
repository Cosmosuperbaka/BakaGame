/** 日格和实时格的累计值只能在旧账读回后写入，同一账本的写入必须按顺序落库。 */
export class StatusLedgerWriter {
  private baseline?: Promise<void>;
  private tail = Promise.resolve();
  private dirty = new Set<string>();

  constructor(
    private readonly read: () => Promise<void>,
    private readonly write: (keys: ReadonlySet<string>) => Promise<void>
  ) {}

  mark(key: string): void {
    this.dirty.add(key);
  }

  load(): Promise<void> {
    this.baseline ??= this.read().catch((error: unknown) => {
      this.baseline = undefined;
      throw error;
    });
    return this.baseline;
  }

  flush(): Promise<void> {
    const batch = this.tail.then(async () => {
      await this.load();
      if (!this.dirty.size) return;
      const pending = this.dirty;
      this.dirty = new Set();
      try {
        await this.write(pending);
      } catch (error) {
        for (const key of pending) this.dirty.add(key);
        throw error;
      }
    });
    // 当前调用仍收到自己的异常，下一次（含停机）flush 可以重试该批键。
    this.tail = batch.catch(() => undefined);
    return batch;
  }
}
