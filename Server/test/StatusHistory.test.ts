import { describe, expect, test } from "bun:test";
import { StatusHistoryStore } from "../src/infrastructure/StatusHistoryStore";
import { sampleBucketOf, StatusSampleStore } from "../src/infrastructure/StatusSampleStore";
import { createDrizzleStub, rowOf, schema } from "./DrizzleStub";
import {
  PUBLIC_STATUS_COMPONENT_IDS,
  PUBLIC_STATUS_SAMPLE_RETENTION_MS,
  type PublicStatusComponentId,
  type PublicStatusHistoryEntry,
  type PublicStatusLevel,
  type PublicStatusSnapshot,
} from "../src/shared/Status";

const DAY_MS = 86_400_000;
/** 固定在一个北京时间的白天中段，避免用例正好跨过自然日边界而抖动。 */
const NOW = Date.parse("2026-10-23T04:00:00Z");

const snapshotAt = (observedAt: number, level: PublicStatusLevel): PublicStatusSnapshot => ({
  observedAt,
  level: level === "degraded" ? "degraded" : "operational",
  version: "V1.2.3",
  components: PUBLIC_STATUS_COMPONENT_IDS.map((id) => ({
    id,
    level,
    latencyMs: id === "bangumi" ? 120 : null,
  })),
});

const entryOf = (history: { entries: PublicStatusHistoryEntry[] }, id: string) => {
  const entry = history.entries.find((item) => item.id === id);
  if (!entry) throw new Error(`历史里缺少组件 ${id}`);
  return entry;
};

/** 只含单个组件的快照，延迟读数由用例决定。 */
const snapOf = (
  observedAt: number,
  latencyMs: number | null,
  id: PublicStatusComponentId = "bangumi"
): PublicStatusSnapshot => ({
  observedAt,
  level: "operational",
  version: "V1.2.3",
  components: [{ id, level: "operational", latencyMs }],
});

describe("状态账本的落库失败", () => {
  test("实时格写回后按本环境和保留边界限批清理；失败可重试", async () => {
    const stub = createDrizzleStub().reject(2, new Error("清理超时"));
    const store = new StatusSampleStore({
      environment: "test",
      database: stub.database,
      now: () => NOW,
    });
    store.record(snapOf(NOW, 100));
    await expect(store.flush()).rejects.toMatchObject({ cause: { message: "清理超时" } });
    await store.flush();
    const deletes = stub.queries.filter((query) => query.statement.startsWith("delete"));
    expect(deletes).toHaveLength(2);
    for (const query of deletes) {
      expect(query.statement).toMatch(
        /delete from `status_sample` where .*environment` = \? and .*bucket` < \?\) limit \?/
      );
      expect(query.params).toEqual([
        "test",
        sampleBucketOf(NOW - PUBLIC_STATUS_SAMPLE_RETENTION_MS),
        expect.any(Number),
      ]);
      expect(Number(query.params[2])).toBeGreaterThan(0);
    }
  });
  test("读取失败抛给调用方告警，而不是静默成空历史", async () => {
    const stub = createDrizzleStub().reject(0, new Error("连接被拒"));
    const store = new StatusHistoryStore({ environment: "production", database: stub.database });
    await expect(store.load()).rejects.toMatchObject({ cause: { message: "连接被拒" } });
  });

  test("写库失败先抛出，下一轮 flush 不靠新样本也会把同一批账重写", async () => {
    const stub = createDrizzleStub().reject(1, new Error("写入超时"));
    const store = new StatusHistoryStore({
      environment: "production",
      database: stub.database,
      now: () => NOW,
    });
    store.record(snapshotAt(NOW, "operational"));
    await expect(store.flush()).rejects.toMatchObject({ cause: { message: "写入超时" } });

    await store.flush();
    expect(stub.queries).toHaveLength(3);
    expect(stub.queryAt(2).statement).toContain("insert into `status_daily`");
  });

  test("实时样本账本同口径：读写失败都抛出，失败的那批键留待重试", async () => {
    const readStub = createDrizzleStub().reject(0, new Error("连接被拒"));
    await expect(
      new StatusSampleStore({ environment: "production", database: readStub.database }).load()
    ).rejects.toMatchObject({ cause: { message: "连接被拒" } });

    const writeStub = createDrizzleStub().reject(1, new Error("写入超时"));
    const samples = new StatusSampleStore({
      environment: "production",
      database: writeStub.database,
      now: () => NOW,
    });
    samples.record(snapshotAt(NOW, "operational"));
    await expect(samples.flush()).rejects.toMatchObject({ cause: { message: "写入超时" } });
    await samples.flush();
    expect(writeStub.queries).toHaveLength(4);
    expect(writeStub.queryAt(3).statement).toContain("delete from `status_sample`");
  });
});

describe("状态历史账本", () => {
  test("没有数据库也照常记账，读得出日格", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    store.record(snapshotAt(NOW, "operational"));
    store.record(snapshotAt(NOW, "operational"));

    const history = store.read(7);
    expect(history.days).toBe(7);
    expect(history.entries).toHaveLength(PUBLIC_STATUS_COMPONENT_IDS.length);
    const backend = entryOf(history, "backend");
    expect(backend.cells).toHaveLength(7);
    // 只有今天有样本，其余 6 天是补出来的空格子。
    const sampled = backend.cells.filter((cell) => cell.total > 0);
    expect(sampled).toHaveLength(1);
    expect(sampled[0].total).toBe(2);
    expect(sampled[0].ratio).toBe(1);
    expect(sampled[0].level).toBe("operational");
  });

  test("未探到的日子读作无数据，不冒充 0%", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    const empty = entryOf(store.read(7), "backend");
    expect(empty.cells.every((cell) => cell.total === 0 && cell.ratio === null)).toBe(true);
    expect(empty.uptime.map((span) => span.ratio)).toEqual([null]);
  });

  test("降级日按有结论样本占比读，unknown 不进分母", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    store.record(snapshotAt(NOW, "operational"));
    store.record(snapshotAt(NOW, "operational"));
    store.record(snapshotAt(NOW, "degraded"));
    // unknown 只是「没有结论」：既不拉低可用率，也不抬高真故障。
    store.record(snapshotAt(NOW, "unknown"));

    const backend = entryOf(store.read(7), "backend");
    const today = backend.cells.find((cell) => cell.total === 4);
    expect(today?.ratio).toBeCloseTo(2 / 3);
    expect(today?.level).toBe("degraded");
  });

  test("全 unknown 的日子读作无结论：ratio null、level unknown", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    store.record(snapshotAt(NOW, "unknown"));
    store.record(snapshotAt(NOW, "unknown"));

    const backend = entryOf(store.read(7), "backend");
    const today = backend.cells.find((cell) => cell.total === 2);
    expect(today?.ratio).toBeNull();
    expect(today?.level).toBe("unknown");
    expect(backend.uptime.map((span) => span.ratio)).toEqual([null]);
  });

  test("operational 与 unknown 混合：可用率仍是 1，等级读作 operational", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    store.record(snapshotAt(NOW, "operational"));
    store.record(snapshotAt(NOW, "unknown"));

    const backend = entryOf(store.read(7), "backend");
    const today = backend.cells.find((cell) => cell.total === 2);
    expect(today?.ratio).toBe(1);
    expect(today?.level).toBe("operational");
    expect(backend.uptime[0]?.ratio).toBe(1);
  });

  test("窗口可用率直接按原始计数算，跨天混入 unknown 不进分母", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    store.record(snapshotAt(NOW - DAY_MS, "operational"));
    store.record(snapshotAt(NOW - DAY_MS, "degraded"));
    store.record(snapshotAt(NOW, "operational"));
    store.record(snapshotAt(NOW, "unknown"));

    const backend = entryOf(store.read(30), "backend");
    // 两天合计 2 operational、1 degraded、1 unknown：分母只算有结论的 3。
    expect(backend.uptime.find((span) => span.days === 30)?.ratio).toBeCloseTo(2 / 3);
  });

  test("窗口只取最近 30 天，跨天分别累计", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    // 20 天前的一天全部异常，最近一天全部正常：两格都读得到，窗口可用率把两天合起来算。
    store.record(snapshotAt(NOW - 20 * DAY_MS, "degraded"));
    store.record(snapshotAt(NOW, "operational"));

    const backend = entryOf(store.read(30), "backend");
    const month = backend.uptime.find((span) => span.days === 30);
    expect(month?.ratio).toBeCloseTo(0.5);
    const sampled = backend.cells.filter((cell) => cell.total > 0);
    expect(sampled).toHaveLength(2);
    expect(sampled.find((cell) => cell.level === "degraded")).toBeDefined();
    expect(sampled.find((cell) => cell.level === "operational")).toBeDefined();
  });

  test("超出保留窗口的旧账被裁掉", () => {
    const store = new StatusHistoryStore({
      environment: "production",
      now: () => NOW,
      retentionDays: 3,
    });
    store.record(snapshotAt(NOW - 40 * DAY_MS, "operational"));
    store.record(snapshotAt(NOW, "operational"));

    const backend = entryOf(store.read(3), "backend");
    expect(backend.cells.filter((cell) => cell.total > 0)).toHaveLength(1);
  });

  test("带延迟的快照累计成日均，没有延迟读数的组件为 null", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    store.record(snapOf(NOW, 100));
    store.record(snapOf(NOW, 200));

    const bangumi = entryOf(store.read(7), "bangumi");
    const today = bangumi.cells.find((cell) => cell.total === 2);
    expect(today?.latencyMs).toBe(150);
    // backend 从没被记过延迟：整条都是 null，不冒充 0ms。
    const backend = entryOf(store.read(7), "backend");
    expect(backend.cells.every((cell) => cell.latencyMs === null)).toBe(true);
  });

  test("负数或 null 的延迟不计入，但样本照样进 total", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    store.record(snapOf(NOW, 100));
    store.record(snapOf(NOW, null));
    store.record(snapOf(NOW, -5));

    const bangumi = entryOf(store.read(7), "bangumi");
    const today = bangumi.cells.find((cell) => cell.total === 3);
    expect(today?.latencyMs).toBe(100);
  });

  test("entry 的 latencyMs 是跨天的样本加权均值，不是各格日均的简单平均", () => {
    const store = new StatusHistoryStore({ environment: "production", now: () => NOW });
    // 第一天 3 个 100、第二天 1 个 300：加权是 (300+300)/4=150，简单平均会是 200。
    store.record(snapOf(NOW - DAY_MS, 300));
    store.record(snapOf(NOW, 100));
    store.record(snapOf(NOW, 100));
    store.record(snapOf(NOW, 100));

    const bangumi = entryOf(store.read(7), "bangumi");
    expect(bangumi.latencyMs).toBe(150);
  });

  test("flush 写库语句与参数带上延迟两列，upsert 覆盖列同样带上", async () => {
    const stub = createDrizzleStub();
    const store = new StatusHistoryStore({
      environment: "production",
      database: stub.database,
      now: () => NOW,
    });
    store.record(snapOf(NOW, 100));
    store.record(snapOf(NOW, 200));
    await store.flush();

    const query = stub.queryAt(1);
    expect(query.statement).toContain("insert into `status_daily`");
    expect(query.statement).toContain("`latency_sum`");
    expect(query.statement).toContain("`latency_count`");
    expect(query.statement).toContain("values(`status_daily`.`latency_sum`)");
    expect(query.statement).toContain("values(`status_daily`.`latency_count`)");
    // 参数按列序：environment, component_id, day, total, operational, degraded, unknown, latency_sum, latency_count
    expect(query.params).toEqual(["production", "bangumi", "2026-10-23", 2, 2, 0, 0, 300, 2]);
  });

  test("load 把行里的延迟两列读回成日均", async () => {
    const stub = createDrizzleStub().reply([
      rowOf(schema.statusDaily, {
        environment: "production",
        componentId: "bangumi",
        day: "2026-10-23",
        total: 2,
        operational: 2,
        degraded: 0,
        unknown: 0,
        latencySum: 300,
        latencyCount: 2,
      }),
    ]);
    const store = new StatusHistoryStore({
      environment: "production",
      database: stub.database,
      now: () => NOW,
    });
    await store.load();

    const bangumi = entryOf(store.read(7), "bangumi");
    const today = bangumi.cells.find((cell) => cell.total === 2);
    expect(today?.latencyMs).toBe(150);
    expect(bangumi.latencyMs).toBe(150);
  });
});

describe("账本加载与启动期记录的竞争", () => {
  const deferredReady = () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { ready, release };
  };

  test.each([StatusHistoryStore, StatusSampleStore])(
    "停机 flush 等在途写完成，再持久化新累计",
    async (Store) => {
      const stub = createDrizzleStub();
      const entered = deferredReady();
      const paused = deferredReady();
      let first = true;
      const store = new Store({
        environment: "test",
        now: () => NOW,
        database: {
          ...stub.database,
          client: async () => {
            if (first) {
              first = false;
              entered.release();
              await paused.ready;
            }
            return stub.database.client();
          },
        },
      });
      store.record(snapOf(NOW, 100));
      const periodic = store.flush();
      await entered.ready;
      store.record(snapOf(NOW, 200));
      const shutdown = store.flush();
      await Bun.sleep(0);
      try {
        expect(stub.queries).toHaveLength(1);
        expect(stub.queryAt(0).statement).toContain("select");
      } finally {
        paused.release();
        await Promise.all([periodic, shutdown]);
      }
      const writes = stub.queries.filter((query) => query.statement.startsWith("insert"));
      expect(writes.map((query) => query.params[3])).toEqual([1, 2]);
    }
  );

  test("日格账本：load 与加载期间已记的样本求和，而不是整格覆盖", async () => {
    const { ready, release } = deferredReady();
    const stub = createDrizzleStub({ ready }).reply([
      rowOf(schema.statusDaily, {
        environment: "production",
        componentId: "bangumi",
        day: "2026-10-23",
        total: 2,
        operational: 2,
        degraded: 0,
        unknown: 0,
        latencySum: 300,
        latencyCount: 2,
      }),
    ]);
    const store = new StatusHistoryStore({
      environment: "production",
      database: stub.database,
      now: () => NOW,
    });
    const loading = store.load();
    // 启动期采样器先于历史读回就记了一笔。
    store.record(snapOf(NOW, 100));
    release();
    await loading;

    const today = entryOf(store.read(7), "bangumi").cells.find((cell) => cell.total > 0);
    expect(today?.total).toBe(3);
    expect(today?.latencyMs).toBe(133);
  });

  test("日格账本：load 未完成时 flush 等它，写回的是合并后的累计而不是只有新样本", async () => {
    const { ready, release } = deferredReady();
    const stub = createDrizzleStub({ ready }).reply([
      rowOf(schema.statusDaily, {
        environment: "production",
        componentId: "bangumi",
        day: "2026-10-23",
        total: 2,
        operational: 2,
        degraded: 0,
        unknown: 0,
        latencySum: 300,
        latencyCount: 2,
      }),
    ]);
    const store = new StatusHistoryStore({
      environment: "production",
      database: stub.database,
      now: () => NOW,
    });
    const loading = store.load();
    store.record(snapOf(NOW, 100));
    const flushing = store.flush();
    release();
    await Promise.all([loading, flushing]);

    expect(stub.queryAt(0).statement).toContain("select");
    expect(stub.queryAt(1).statement).toContain("insert into `status_daily`");
    // 参数按列序：environment, component_id, day, total, operational, degraded, unknown, latency_sum, latency_count
    expect(stub.queryAt(1).params).toEqual([
      "production",
      "bangumi",
      "2026-10-23",
      3,
      3,
      0,
      0,
      400,
      3,
    ]);
  });

  test("实时样本账本同口径：load 与已记样本求和，flush 等 load", async () => {
    const { ready, release } = deferredReady();
    const stub = createDrizzleStub({ ready });
    const samples = new StatusSampleStore({
      environment: "production",
      database: stub.database,
      now: () => NOW,
    });
    const { PUBLIC_STATUS_SAMPLE_INTERVAL_MS } = await import("../src/shared/Status");
    const start =
      Math.floor(NOW / PUBLIC_STATUS_SAMPLE_INTERVAL_MS) * PUBLIC_STATUS_SAMPLE_INTERVAL_MS;
    stub.reply([
      rowOf(schema.statusSample, {
        environment: "production",
        componentId: "bangumi",
        bucket: start,
        total: 2,
        operational: 2,
        degraded: 0,
        unknown: 0,
        latencySum: 300,
        latencyCount: 2,
      }),
    ]);
    const loading = samples.load();
    samples.record(snapOf(NOW, 100));
    const flushing = samples.flush();
    release();
    await Promise.all([loading, flushing]);
    expect(stub.queryAt(1).statement).toContain("insert into `status_sample`");
    expect(stub.queryAt(1).params).toEqual(["production", "bangumi", start, 3, 3, 0, 0, 400, 3]);
  });

  test("读取失败过的账本在 flush 时先重试读取，不拿只有新样本的绝对值覆盖库里的旧账", async () => {
    const stub = createDrizzleStub().reject(0, new Error("连接被拒"));
    const store = new StatusHistoryStore({
      environment: "production",
      database: stub.database,
      now: () => NOW,
    });
    await expect(store.load()).rejects.toBeTruthy();
    store.record(snapOf(NOW, 100));
    await store.flush();
    // 第 0 条是失败的读取，第 1 条是 flush 里的重试读取，第 2 条才是写回。
    expect(stub.queryAt(1).statement).toContain("select");
    expect(stub.queryAt(2).statement).toContain("insert into `status_daily`");
  });
});
