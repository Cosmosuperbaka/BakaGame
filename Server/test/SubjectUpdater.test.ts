import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SubjectUpdater } from "../src/infrastructure/SubjectUpdater";
import { ceeSubjects } from "../src/infrastructure/cee/CEESubjectAccess";
import { importBangumiSubject } from "../src/infrastructure/SubjectDiscovery";
import type { FetchJson } from "../src/infrastructure/SubjectRelations";
import { EnrichmentStore } from "../src/infrastructure/EnrichmentStore";
import { DEFAULT_REFRESH_TIERS } from "../src/infrastructure/updater/RefreshPlanner";
import type {
  BangumiSearchIndex,
  SubjectSearchDocument,
} from "../src/infrastructure/BangumiSearchIndex";
import { requestUrlText } from "./RequestFixtures";
import { fakeFetch } from "./support/Fetch";

const DAY = 24 * 60 * 60 * 1_000;
const HOUR = 60 * 60 * 1_000;

interface FetchCall {
  url: string;
}
interface FetchSpec {
  status?: number;
  body?: unknown;
}

/**
 * 假上游：`spec` 按 URL 决定响应，同时把每次调用记下来 ——
 * 更新器最核心的承诺是「该发多少请求」，这份记录就是主要断言对象。
 */
function upstream(spec: (url: string) => FetchSpec) {
  const calls: FetchCall[] = [];
  const fetcher = fakeFetch(async (input: RequestInfo | URL) => {
    const url = requestUrlText(input);
    calls.push({ url });
    const matched = spec(url);
    return new Response(JSON.stringify(matched.body ?? {}), { status: matched.status ?? 200 });
  });
  return { calls, fetcher };
}

/** 只看作品详情请求：近期或日期未定的作品还会核对两张关联清单，那部分另有用例。 */
const detailUrls = (calls: FetchCall[]) =>
  calls.map((call) => call.url).filter((url) => /\/v0\/subjects\/\d+$/.test(url));

function dataset(directory: string, rows: Array<{ id: number; heat: number; name?: string }>) {
  const dbPath = join(directory, "bangumi.sqlite");
  const db = new Database(dbPath);
  db.exec(`CREATE TABLE subjects (
    id INTEGER PRIMARY KEY, type INTEGER NOT NULL, name TEXT NOT NULL, name_cn TEXT NOT NULL,
    aliases TEXT NOT NULL, infobox TEXT NOT NULL, summary TEXT NOT NULL, date TEXT NOT NULL,
    nsfw INTEGER NOT NULL, tags TEXT NOT NULL, raw_tags TEXT NOT NULL, meta_tags TEXT NOT NULL,
    score REAL NOT NULL, rating_count INTEGER NOT NULL, heat INTEGER NOT NULL, rank INTEGER NOT NULL,
    image TEXT NOT NULL
  )`);
  const insert = db.query("INSERT INTO subjects VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const row of rows) {
    insert.run(
      row.id,
      2,
      row.name ?? `作品${row.id}`,
      "",
      "[]",
      "",
      "",
      "2020-01-01",
      0,
      "[]",
      "{}",
      "[]",
      0,
      0,
      row.heat,
      0,
      ""
    );
  }
  return db;
}

/** 索引桩：记录收到的文档，可选地抛错（测重试）。 */
function searchStub(options: { fail?: boolean } = {}) {
  const received: SubjectSearchDocument[][] = [];
  const index = {
    updateSubjects: async (documents: SubjectSearchDocument[]) => {
      if (options.fail) throw new Error("索引不可用");
      received.push(documents);
    },
    toSubjectDocument: (row: Record<string, unknown>): SubjectSearchDocument => ({
      id: Number(row.id),
      name: String(row.name),
      aliases: [],
      tag: [],
      meta_tag: [],
      date: 20_210_506,
      score: Number(row.score ?? 0),
      rating_count: Number(row.rating_count ?? 0),
      heat: Number(row.heat ?? 0),
      rank: Number(row.rank ?? 0),
      type: Number(row.type ?? 0),
    }),
  } as unknown as BangumiSearchIndex;
  return { index, received };
}

/**
 * Windows 上 SQLite 刚关闭时句柄释放有延迟，直接删临时目录会撞 EBUSY（且删掉一半
 * 会留下垃圾）。删不掉就等一下重试 —— 测试用例的正确性不依赖清理。
 */
async function withTemp<T>(run: (directory: string) => T | Promise<T>): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), "bakagame-updater-"));
  try {
    return await run(directory);
  } finally {
    for (let attempt = 0; attempt < 5 && existsSync(directory); attempt += 1) {
      try {
        rmSync(directory, { recursive: true, force: true });
      } catch {
        await Bun.sleep(50);
      }
    }
  }
}

test("三层分位：热度前 20% 两天一刷、中间 30% 一周、其余一个月", async () => {
  await withTemp(async (directory) => {
    const db = dataset(
      directory,
      Array.from({ length: 10 }, (_, i) => ({ id: i + 1, heat: 10 - i }))
    );
    const base = Date.parse("2026-10-10T12:00:00Z");
    const { calls, fetcher } = upstream(() => ({ body: { name: "x" } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      tiers: DEFAULT_REFRESH_TIERS,
      fetcher,
      now: () => base,
      sleep: () => Promise.resolve(),
    });
    // 全部刷新于 3 天前：只有第一层（间隔 2 天）到期。
    const seed = db.query("INSERT INTO bangumi_refresh VALUES (?,?,?,?,?)");
    for (let i = 1; i <= 10; i += 1) seed.run(i, 0, base - 3 * DAY, 0, 0);
    expect(await updater.runRound()).toBe(2);
    // 夹具里都是老动画，首次刷新还会核对一次关联；这里只看刷的是哪几部。
    expect(detailUrls(calls)).toEqual([
      "https://api.bgm.tv/v0/subjects/1",
      "https://api.bgm.tv/v0/subjects/2",
    ]);

    // 8 天前：第一层 + 第二层（共 5 条）到期。
    db.exec("DELETE FROM bangumi_refresh");
    for (let i = 1; i <= 10; i += 1) seed.run(i, 0, base - 8 * DAY, 0, 0);
    calls.length = 0;
    expect(await updater.runRound()).toBe(5);
    expect(detailUrls(calls)).toHaveLength(5);

    // 31 天前：全部到期（分层只影响节奏，不影响最终都会刷新）。
    db.exec("DELETE FROM bangumi_refresh");
    for (let i = 1; i <= 10; i += 1) seed.run(i, 0, base - 31 * DAY, 0, 0);
    calls.length = 0;
    expect(await updater.runRound()).toBe(10);
    db.close();
  });
}, 30_000);

test("分层每轮按当前热度重算：作品变热后会被刷得更勤", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [
      { id: 1, heat: 5 },
      { id: 2, heat: 100 },
    ]);
    const { calls, fetcher } = upstream(() => ({ body: { name: "x" } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    expect(await updater.runRound()).toBe(2);
    // 3 天后：只有当时最热的那条（id=2，ratio 0）到期。
    db.query("UPDATE subjects SET heat = ? WHERE id = ?").run(999, 1);
    const later = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 3 * DAY,
      sleep: () => Promise.resolve(),
    });
    calls.length = 0;
    expect(await later.runRound()).toBe(1);
    expect(calls[0]!.url).toBe("https://api.bgm.tv/v0/subjects/1");
    db.close();
  });
});

test("限速随玩家数在 min~max 之间线性放大", async () => {
  await withTemp((directory) => {
    const db = dataset(directory, [{ id: 1, heat: 1 }]);
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      minRate: 10,
      maxRate: 100,
      playerScale: 20,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    expect(updater.rate).toBe(10);
    updater.reportLoad(10);
    expect(updater.rate).toBe(55);
    updater.reportLoad(20);
    expect(updater.rate).toBe(100);
    updater.reportLoad(999);
    expect(updater.rate).toBe(100);
    updater.reportLoad(Number.NaN);
    expect(updater.rate).toBe(10);
    db.close();
  });
});

test("刷新成功：覆盖字段、入索引队列、flush 后索引收到文档且队列清空", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 8, heat: 100 }]);
    const body = {
      name: "新版标题",
      name_cn: "新中文名",
      date: "2021-05-06",
      summary: "简介",
      infobox: "{}",
      tags: [{ name: "科幻", count: 12 }],
      meta_tags: ["SF"],
      rating: { score: 8.1, total: 4321, rank: 77 },
      collection: { doing: 100, collect: 900 },
      images: { large: "https://lain.bgm.tv/pic/cover/l/ab/cd/8.jpg" },
    };
    const { fetcher } = upstream(() => ({ body }));
    const { index, received } = searchStub();
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      search: index,
      fetcher,
      now: () => 1_000,
      sleep: () => Promise.resolve(),
    });
    expect(await updater.refresh(8)).toBe(true);

    const row = db.query("SELECT * FROM subjects WHERE id = 8").get() as Record<string, unknown>;
    expect(row.name).toBe("新版标题");
    expect(row.name_cn).toBe("新中文名");
    expect(row.date).toBe("2021-05-06");
    expect(row.score).toBe(8.1);
    expect(row.rating_count).toBe(4321);
    expect(row.rank).toBe(77);
    expect(row.heat).toBe(1000); // 收藏各桶求和
    expect(JSON.parse(String(row.tags))).toEqual(["科幻"]);
    expect(JSON.parse(String(row.raw_tags))).toEqual({ 科幻: 12 });
    expect(String(row.image)).toBe("https://lain.bgm.tv/pic/cover/l/ab/cd/8.jpg");
    // 类型与 nsfw 是数据集的裁剪依据，更新器绝不覆盖。
    expect(row.type).toBe(2);
    expect(row.nsfw).toBe(0);

    expect(await updater.flushIndex()).toBe(1);
    expect(received[0]).toEqual([
      {
        id: 8,
        name: "新版标题",
        aliases: [],
        tag: [],
        meta_tag: [],
        date: 20_210_506,
        score: 8.1,
        rating_count: 4321,
        heat: 1000,
        rank: 77,
        type: 2,
      },
    ]);
    expect(db.query("SELECT count(*) AS n FROM bangumi_index_pending").get()).toEqual({ n: 0 });
    db.close();
  });
});

test("上游缺字段时不抹掉既有热度与封面", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 3, heat: 500 }]);
    db.query(
      "UPDATE subjects SET image = 'https://lain.bgm.tv/pic/cover/l/ab/cd/3.jpg' WHERE id = 3"
    ).run();
    const { fetcher } = upstream(() => ({ body: { name: "只有名字" } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    expect(await updater.refresh(3)).toBe(true);
    const row = db.query("SELECT heat, image FROM subjects WHERE id = 3").get() as {
      heat: number;
      image: string;
    };
    expect(row.heat).toBe(500);
    expect(row.image).toBe("https://lain.bgm.tv/pic/cover/l/ab/cd/3.jpg");
    db.close();
  });
});

test("失败退避：指数后推，退避一过下一轮就重试，成功清零", async () => {
  // 真实时钟远大于任何层间隔：从未刷新的条目（refreshed_at=0）据此天然「已过期」。
  const T0 = 100 * DAY;
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 5, heat: 10 }]);
    const { fetcher } = upstream(() => ({ status: 500, body: {} }));
    const warnings: string[] = [];
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      logger: { warn: (message) => warnings.push(message) },
      now: () => T0 + 1_000,
      sleep: () => Promise.resolve(),
    });
    const state = () =>
      db
        .query("SELECT failures, next_at, refreshed_at FROM bangumi_refresh WHERE subject_id = 5")
        .get() as { failures: number; next_at: number; refreshed_at: number };
    expect(await updater.refresh(5)).toBe(false);
    expect(state().failures).toBe(1);
    expect(state().next_at).toBe(T0 + 1_000 + HOUR);
    // 失败不算刷新：新条目从未成功过，refreshed_at 不能被写成「刚刷新」。
    expect(state().refreshed_at).toBe(0);
    // 逐条失败只进摘要：写出摘要时带上计数与失败样本。
    expect(warnings).toHaveLength(0);
    updater.flushReport();
    expect(warnings).toEqual([expect.stringMatching(/刷新失败 1.*作品 5：HTTP 500/)]);

    // 退避期内（30 分钟后）不该重复打扰。
    const { calls: earlyCalls, fetcher: earlyFetcher } = upstream(() => ({
      status: 500,
      body: {},
    }));
    const early = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher: earlyFetcher,
      now: () => T0 + 30 * 60_000,
      sleep: () => Promise.resolve(),
    });
    expect(await early.runRound()).toBe(0);
    expect(earlyCalls).toHaveLength(0);

    // 退避（1 小时）一过，下一轮就该再试，而不是被层间隔（天级）压住：失败计数累加、
    // 退避翻倍（本轮仍是 500，看的是「确实发起了请求」）。
    const { calls: retryCalls, fetcher: retryFetcher } = upstream(() => ({
      status: 500,
      body: {},
    }));
    const retry = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher: retryFetcher,
      now: () => T0 + 2 * HOUR,
      sleep: () => Promise.resolve(),
    });
    expect(await retry.runRound()).toBe(0);
    expect(retryCalls).toHaveLength(1);
    expect(state().failures).toBe(2);
    expect(state().next_at).toBe(T0 + 2 * HOUR + 2 * HOUR);

    // 上游恢复 → 失败计数清零，并记下这次成功的刷新时间。
    const healed = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher: upstream(() => ({ body: { name: "好了" } })).fetcher,
      now: () => T0 + 10 * DAY,
      sleep: () => Promise.resolve(),
    });
    expect(await healed.refresh(5)).toBe(true);
    expect(state().failures).toBe(0);
    expect(state().refreshed_at).toBe(T0 + 10 * DAY);
    db.close();
  });
});

test("失败保留上一次成功刷新的时间，冷层条目不必等整整一个层间隔才重试", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 6, heat: 10 }]);
    const base = { db, base: "https://api.bgm.tv", sleep: () => Promise.resolve() };
    // 这条作品在 0 时刻成功刷新过（基线登记）。
    new SubjectUpdater({
      ...base,
      fetcher: upstream(() => ({})).fetcher,
      now: () => 0,
    }).markDatasetFresh();

    const failing = upstream(() => ({ status: 503, body: {} }));
    const atThreeDays = new SubjectUpdater({
      ...base,
      fetcher: failing.fetcher,
      now: () => 3 * DAY,
    });
    expect(await atThreeDays.runRound()).toBe(0);
    expect(failing.calls).toHaveLength(1);
    const row = db
      .query("SELECT refreshed_at, next_at FROM bangumi_refresh WHERE subject_id = 6")
      .get() as { refreshed_at: number; next_at: number };
    expect(row.refreshed_at).toBe(0);
    expect(row.next_at).toBe(3 * DAY + HOUR);

    // 退避一过就再试；旧写法把 refreshed_at 记成失败时刻，会让它再等两天。
    const retry = upstream(() => ({ status: 503, body: {} }));
    const afterBackoff = new SubjectUpdater({
      ...base,
      fetcher: retry.fetcher,
      now: () => 3 * DAY + 2 * HOUR,
    });
    await afterBackoff.runRound();
    expect(retry.calls).toHaveLength(1);
    db.close();
  });
});

test("玩家按需刷新同样遵守退避：失败条目在退避期内不会被反复点开打上游", async () => {
  const T0 = 100 * DAY;
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 8, heat: 10 }]);
    const base = { db, base: "https://api.bgm.tv", sleep: () => Promise.resolve() };
    const failing = upstream(() => ({ status: 500, body: {} }));
    const first = new SubjectUpdater({ ...base, fetcher: failing.fetcher, now: () => T0 });
    await first.runRound();
    expect(failing.calls).toHaveLength(1);

    const again = upstream(() => ({ status: 500, body: {} }));
    const viewer = new SubjectUpdater({ ...base, fetcher: again.fetcher, now: () => T0 + 60_000 });
    viewer.requestRefresh(8);
    await viewer.runRound();
    expect(again.calls).toHaveLength(0);
    db.close();
  });
});

test("上游 404 的条目按长周期再问，不走小时级退避，也不算刷新失败", async () => {
  const T0 = 100 * DAY;
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 9, heat: 10 }]);
    const { fetcher } = upstream(() => ({ status: 404, body: {} }));
    const warnings: string[] = [];
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      logger: { warn: (message) => warnings.push(message) },
      now: () => T0,
      sleep: () => Promise.resolve(),
    });
    expect(await updater.refresh(9)).toBe(false);
    expect(
      db.query("SELECT failures, next_at FROM bangumi_refresh WHERE subject_id = 9").get()
    ).toEqual({ failures: 0, next_at: T0 + 30 * DAY });
    updater.flushReport();
    expect(warnings).toHaveLength(0);
    db.close();
  });
});

test("nsfw 守卫：上游标记 nsfw 的条目不落库且长期不再尝试", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 9, heat: 10 }]);
    const { fetcher } = upstream(() => ({ body: { name: "不该进来的", nsfw: true } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 2_000,
      sleep: () => Promise.resolve(),
    });
    expect(await updater.refresh(9)).toBe(false);
    expect(
      (db.query("SELECT name FROM subjects WHERE id = 9").get() as { name: string }).name
    ).toBe("作品9");
    const row = db
      .query("SELECT next_at, refreshed_at FROM bangumi_refresh WHERE subject_id = 9")
      .get() as { next_at: number; refreshed_at: number };
    expect(row.next_at).toBe(2_000 + 30 * DAY);
    db.close();
  });
});

test.each(["成功", "失败"] as const)("旧版索引写入%s时保留重新入队的新内容", async (outcome) => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 7, heat: 10 }]);
    let version = 1;
    const { fetcher } = upstream(() => ({ body: { name: `版本${version}` } }));
    const received: string[] = [];
    const holder: { updater?: SubjectUpdater } = {};
    let requeued = false;
    const index = {
      updateSubjects: async (documents: SubjectSearchDocument[]) => {
        received.push(...documents.map((document) => document.name));
        // 等待 Meilisearch 任务期间，玩家点开该条目触发了新一轮刷新：库里已是新内容，条目重新入队。
        if (!requeued) {
          requeued = true;
          version = 2;
          await holder.updater!.refresh(7);
          if (outcome === "失败") throw new Error("旧文档写入失败");
        }
      },
      toSubjectDocument: (row: Record<string, unknown>) => ({
        id: Number(row.id),
        name: String(row.name),
      }),
    } as unknown as BangumiSearchIndex;
    // 固定时钟：重新入队与上次入队同一毫秒，旧写法按 queued_at 也分不出先后。
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      search: index,
      fetcher,
      now: () => 1_000,
      sleep: () => Promise.resolve(),
    });
    holder.updater = updater;
    expect(await updater.refresh(7)).toBe(true);
    db.exec("UPDATE bangumi_index_pending SET attempts = 4 WHERE subject_id = 7");
    expect(await updater.flushIndex()).toBe(outcome === "成功" ? 1 : 0);
    expect(received).toEqual(["版本1"]);
    // 新内容尚未进索引，队列里必须还留着它。
    expect(
      db.query("SELECT attempts FROM bangumi_index_pending WHERE subject_id = 7").get()
    ).toEqual({ attempts: 0 });

    expect(await updater.flushIndex()).toBe(1);
    expect(received).toEqual(["版本1", "版本2"]);
    expect(db.query("SELECT count(*) AS n FROM bangumi_index_pending").get()).toEqual({ n: 0 });
    db.close();
  });
});

test("索引同步失败重试，超过上限就丢弃", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 21, heat: 10 }]);
    const { fetcher } = upstream(() => ({ body: { name: "x" } }));
    const { index } = searchStub({ fail: true });
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      search: index,
      fetcher,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    await updater.refresh(21);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect(await updater.flushIndex()).toBe(0);
      const row = db
        .query("SELECT attempts FROM bangumi_index_pending WHERE subject_id = 21")
        .get() as { attempts: number } | null;
      expect(row?.attempts).toBe(attempt);
    }
    // 第 5 次仍失败：丢弃，避免一条坏数据永远占着队列。
    expect(await updater.flushIndex()).toBe(0);
    expect(db.query("SELECT count(*) AS n FROM bangumi_index_pending").get()).toEqual({ n: 0 });
    db.close();
  });
});

test("备份期间暂停：pause 后本轮不再发请求，resume 后恢复", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 31, heat: 10 }]);
    const { calls, fetcher } = upstream(() => ({ body: { name: "x" } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    updater.pause();
    expect(await updater.runRound()).toBe(0);
    expect(calls).toHaveLength(0);
    updater.resume();
    expect(await updater.runRound()).toBe(1);
    expect(detailUrls(calls)).toHaveLength(1);
    db.close();
  });
});

test("start/stop 控制循环，stats 给出排障快照", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [{ id: 41, heat: 10 }]);
    // fetcher 必须给桩：start() 会立刻排一轮，真 fetch 会把测试变成联网测试。
    const { fetcher } = upstream(() => ({ body: { name: "x" } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    updater.start();
    expect(updater.stats().running).toBe(true);
    await updater.stop();
    expect(updater.stats().running).toBe(false);
    expect(updater.stats().rate).toBe(10);
    expect(updater.stats().pendingIndex).toBe(0);
    db.close();
  });
});

test("按需队列：玩家看过的条目不受单轮上限挤掉，重复登记只刷一次", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [
      { id: 51, heat: 30 },
      { id: 52, heat: 20 },
      { id: 53, heat: 10 },
    ]);
    const { calls, fetcher } = upstream(() => ({ body: { name: "x" } }));
    // 单轮上限 1 条：常规队列每轮只带最热的一条，其余靠按需补上。
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      roundLimit: 1,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    updater.requestRefresh(52);
    updater.requestRefresh(52);
    updater.requestCharacter(7, [{ id: 52 }, { id: 53 }]);
    expect(await updater.runRound()).toBe(3);
    expect(detailUrls(calls)).toHaveLength(3);

    // 都已刷新 → 下一轮不再重复打扰上游。
    calls.length = 0;
    updater.requestCharacter(7, [{ id: 53 }]);
    expect(await updater.runRound()).toBe(0);
    expect(calls).toHaveLength(0);
    db.close();
  });
});

test("首轮基线：登记为「此刻已刷新」后不会一上线就刷全库，且不覆盖已有记录", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [
      { id: 71, heat: 10 },
      { id: 72, heat: 5 },
    ]);
    const { calls, fetcher } = upstream(() => ({ body: { name: "x" } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    // 不登记：两条都算「从未刷新」→ 全刷。
    expect(await updater.runRound()).toBe(2);

    db.exec("DELETE FROM bangumi_refresh");
    // 72 已有记录（刷新于 1 天前），登记不应覆盖它。
    db.query("INSERT INTO bangumi_refresh VALUES (?,?,?,?,?)").run(72, 0, -DAY, 0, 0);
    const seeded = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    expect(seeded.markDatasetFresh()).toBe(1);
    const row = db
      .query("SELECT refreshed_at, tier FROM bangumi_refresh WHERE subject_id = 72")
      .get() as { refreshed_at: number; tier: number };
    expect(row.refreshed_at).toBe(-DAY);
    expect(row.tier).toBe(0);

    calls.length = 0;
    expect(await seeded.runRound()).toBe(0);
    expect(calls).toHaveLength(0);
    db.close();
  });
});

test("状态表建在数据集里：重建实例不丢已有进度", async () => {
  await withTemp((directory) => {
    const db = dataset(directory, [{ id: 61, heat: 10 }]);
    const first = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    first.pause();
    const second = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      now: () => 0,
      sleep: () => Promise.resolve(),
    });
    // 暂停是实例状态（进程级），持久化的是刷新进度。
    expect(second.stats().paused).toBe(false);
    expect(second.stats().refreshed).toBe(0);
    db.close();
  });
});

test("新条目发现刚入库的作品登记为已刷新，下一轮不再整条回源", async () => {
  await withTemp(async (directory) => {
    const db = dataset(directory, [
      { id: 51, heat: 10 },
      { id: 52, heat: 5 },
    ]);
    const { calls, fetcher } = upstream(() => ({ body: { name: "x" } }));
    const updater = new SubjectUpdater({
      db,
      base: "https://api.bgm.tv",
      fetcher,
      now: () => 100 * DAY,
      sleep: () => Promise.resolve(),
    });
    updater.markImported([51]);
    expect(await updater.runRound()).toBe(1);
    expect(detailUrls(calls)).toEqual(["https://api.bgm.tv/v0/subjects/52"]);
    db.close();
  });
});

/** 关联表与构建产物同形（主键一致）：核对关联的用例要用。 */
function withRelationTables(db: Database): Database {
  db.exec(`
    CREATE TABLE characters(id INTEGER PRIMARY KEY, role INTEGER NOT NULL, name TEXT NOT NULL,
      name_cn TEXT NOT NULL, gender TEXT NOT NULL, aliases TEXT NOT NULL, summary TEXT NOT NULL,
      comments INTEGER NOT NULL, collects INTEGER NOT NULL);
    CREATE TABLE character_subject_relations(character_id INTEGER NOT NULL, subject_id INTEGER NOT NULL,
      relation_type INTEGER NOT NULL, relation_order INTEGER NOT NULL, PRIMARY KEY(character_id, subject_id));
    CREATE TABLE subject_music_relations(subject_id INTEGER NOT NULL, music_id INTEGER NOT NULL,
      relation_type INTEGER NOT NULL, relation_order INTEGER NOT NULL, title TEXT NOT NULL, artist TEXT,
      kind TEXT NOT NULL, PRIMARY KEY(subject_id, music_id));
  `);
  return db;
}

const NOW_2026 = Date.parse("2026-11-28T00:00:00Z");
const API = "https://api.bgm.tv";

/** 一部当季番：库里入库时只有一个角色、没有主题曲，上游现在补齐了。 */
const airingPayloads = (): Record<string, unknown> => ({
  [`${API}/v0/subjects/61`]: { id: 61, type: 2, name: "当季番", date: "2026-10-04" },
  [`${API}/v0/subjects/61/characters`]: [
    { id: 701, name: "主角", type: 1, relation: "主角" },
    { id: 702, name: "新配角", type: 1, relation: "配角" },
  ],
  [`${API}/v0/subjects/61/subjects`]: [
    { id: 801, type: 3, relation: "片头曲", name: "OP" },
    { id: 900, type: 1, relation: "原作", name: "原作小说" },
  ],
  [`${API}/v0/characters/702`]: {
    id: 702,
    type: 1,
    name: "新配角",
    infobox: [{ key: "简体中文名", value: "新配角中文" }],
    stat: { collects: 4 },
  },
  [`${API}/v0/subjects/801`]: {
    id: 801,
    type: 3,
    name: "OP",
    infobox: [{ key: "艺术家", value: "歌手甲" }],
  },
});

const seedAiring = (db: Database) => {
  db.query("UPDATE subjects SET date = '2026-10-04' WHERE id = 61").run();
  db.query("INSERT INTO characters VALUES (701, 1, '主角', '', '?', '[]', '', 0, 0)").run();
  db.query("INSERT INTO character_subject_relations VALUES (701, 61, 1, 0)").run();
};

test("公开详情确认改类时按新类型补关联，随后缺字段不清空类型与日期", async () => {
  await withTemp(async (directory) => {
    using db = withRelationTables(dataset(directory, [{ id: 61, heat: 10 }]));
    seedAiring(db);
    db.run("UPDATE subjects SET type=4 WHERE id=61");
    const data = airingPayloads();
    data[`${API}/v0/subjects/61`] = {
      id: 61,
      type: 2,
      date: "2009-07-29",
      name: "动画",
      nsfw: false,
      locked: false,
    };
    const { fetcher, calls } = upstream((url) => ({ body: data[url] }));
    const updater = new SubjectUpdater({
      db,
      base: API,
      fetcher,
      now: () => NOW_2026,
      sleep: async () => {},
    });
    expect(await updater.refresh(61)).toBe(true);
    expect(calls.map((c) => c.url)).toContain(`${API}/v0/subjects/801`);
    data[`${API}/v0/subjects/61`] = { id: 61, type: 4 };
    expect(await updater.refresh(61)).toBe(true);
    expect(db.query("SELECT name,type,date FROM subjects").values()).toEqual([
      ["动画", 2, "2009-07-29"],
    ]);
    await expect(updater.refresh(61, 0, true)).rejects.toThrow("作品详情不完整");
  });
});

test("主动核对遇到限流不标记为缺失，不消耗单条失败次数", async () => {
  await withTemp(async (directory) => {
    using db = withRelationTables(dataset(directory, [{ id: 61, heat: 10 }]));
    const { fetcher } = upstream(() => ({ status: 429 }));
    const updater = new SubjectUpdater({
      db,
      base: API,
      fetcher,
      now: () => NOW_2026,
      sleep: async () => {},
    });
    await expect(updater.refresh(61, 0, true)).rejects.toMatchObject({
      code: "BANGUMI_RATE_LIMITED",
    });
    expect(db.query("SELECT count(*) FROM bangumi_refresh").values()).toEqual([[0]]);
    expect(db.query("SELECT id FROM " + ceeSubjects(db)).values()).toEqual([[61]]);
  });
});

test("角色反查找到的旧作品也要拿到未锁定的详情和完整关联，重复补录不会重写", async () => {
  await withTemp(async (directory) => {
    using db = withRelationTables(dataset(directory, []));
    const data = airingPayloads();
    const getJson: FetchJson = async <T>(path: string) => (data[API + path] ?? null) as T | null;
    data[`${API}/v0/subjects/61`] = { id: 61, type: 2, name: "锁定", locked: true };
    expect(await importBangumiSubject(getJson, db, 61)).toBeNull();
    expect(db.query("SELECT id FROM subjects").get()).toBeNull();
    data[`${API}/v0/subjects/61`] = {
      id: 61,
      type: 2,
      name: "旧番短片",
      date: "2009-07-29",
      tags: [{ name: "短片", count: 20 }],
    };
    data[`${API}/v0/characters/701`] = { id: 701, type: 1, name: "主角" };
    expect(await importBangumiSubject(getJson, db, 61)).toEqual([701, 702]);
    expect(
      db
        .query(
          "SELECT character_id,relation_type FROM character_subject_relations ORDER BY character_id"
        )
        .values()
    ).toEqual([
      [701, 1],
      [702, 2],
    ]);
    expect(db.query("SELECT date,raw_tags FROM subjects").values()).toEqual([
      ["2009-07-29", '{"短片":20}'],
    ]);
    expect(await importBangumiSubject(getJson, db, 61)).toEqual([]);
  });
});

test("明确改级纠正已有身份，缺行、未知身份和锁定详情不可抹掉旧关系与词表", async () => {
  await withTemp(async (directory) => {
    using db = withRelationTables(dataset(directory, [{ id: 61, heat: 99 }]));
    seedAiring(db);
    db.run(`UPDATE subjects SET raw_tags='{"旧词":7}' WHERE id=61`);
    let rows: unknown[] = [{ id: 701, relation: "闲角" }];
    let locked = false;
    const { fetcher } = upstream((url) => ({
      body: url.endsWith("/characters")
        ? rows
        : url.endsWith("/subjects")
          ? []
          : { id: 61, name: "作品", type: 2, date: "2026-10-04", locked, nsfw: false },
    }));
    const updater = new SubjectUpdater({
      db,
      base: API,
      fetcher,
      now: () => NOW_2026,
      sleep: async () => {},
    });
    const relation = () =>
      db.query("SELECT relation_type FROM character_subject_relations").values();
    expect(await updater.refresh(61)).toBe(true);
    expect(relation()).toEqual([[4]]);
    rows = [{ id: 701, relation: "未知" }];
    await updater.refresh(61);
    rows = [];
    await updater.refresh(61);
    expect(relation()).toEqual([[4]]);
    expect(db.query("SELECT raw_tags FROM subjects").values()).toEqual([['{"旧词":7}']]);
    locked = true;
    expect(await updater.refresh(61)).toBe(false);
    expect(db.query(`SELECT id FROM ${ceeSubjects(db)}`).values()).toEqual([]);
    expect(relation()).toEqual([[4]]);
    rows = [{ id: 701, relation: "配角" }];
    locked = false;
    expect(await updater.refresh(61)).toBe(true);
    expect(db.query(`SELECT id FROM ${ceeSubjects(db)}`).values()).toEqual([[61]]);
    expect(relation()).toEqual([[2]]);
  });
});

test("角色图片地址：核对关联时顺手记下，其余作品在每轮末尾成批补上，都不逐个角色去问", async () => {
  await withTemp(async (directory) => {
    const db = withRelationTables(
      dataset(directory, [
        { id: 61, heat: 10 },
        { id: 62, heat: 5 },
      ])
    );
    seedAiring(db);
    db.query("INSERT INTO characters VALUES (703, 1, '老角色', '', '?', '[]', '', 0, 0)").run();
    db.query("INSERT INTO character_subject_relations VALUES (703, 62, 1, 0)").run();
    const image = (id: number) => `https://lain.bgm.tv/pic/crt/l/${id}.jpg`;
    const payloads: Record<string, unknown> = {
      ...airingPayloads(),
      [`${API}/v0/subjects/61/characters`]: [
        { id: 701, name: "主角", type: 1, relation: "主角", images: { large: image(701) } },
      ],
      [`${API}/v0/subjects/62/characters`]: [{ id: 703, images: { large: image(703) } }],
    };
    const { calls, fetcher } = upstream((url) =>
      url in payloads ? { body: payloads[url] } : { status: 404 }
    );
    const enrichment = new EnrichmentStore();
    const updater = new SubjectUpdater({
      db,
      enrichment,
      base: API,
      fetcher,
      now: () => NOW_2026,
      sleep: () => Promise.resolve(),
    });
    updater.markImported([62]);
    expect(await updater.runRound()).toBe(1);
    expect(calls.map((call) => call.url).filter((url) => url.endsWith("/characters"))).toEqual([
      `${API}/v0/subjects/61/characters`,
      `${API}/v0/subjects/62/characters`,
    ]);
    for (const id of [701, 703]) expect(enrichment.read("character", id)?.image).toBe(image(id));
    enrichment.close();
    db.close();
  });
});

test("近期作品刷新时补上上游新加的角色与主题曲，新角色排进角色索引", async () => {
  await withTemp(async (directory) => {
    const db = withRelationTables(dataset(directory, [{ id: 61, heat: 10 }]));
    seedAiring(db);
    const payloads = airingPayloads();
    const { calls, fetcher } = upstream((url) =>
      url in payloads ? { body: payloads[url] } : { status: 404 }
    );
    const characterDocs: Array<Record<string, unknown>> = [];
    const { index } = searchStub();
    Object.assign(index, {
      updateCharacters: async (documents: Array<Record<string, unknown>>) =>
        void characterDocs.push(...documents),
      toCharacterDocument: (row: Record<string, unknown>) => ({ id: row.id, name: row.name }),
    });
    const lines: string[] = [];
    const updater = new SubjectUpdater({
      db,
      base: API,
      search: index,
      fetcher,
      logger: { info: (message) => lines.push(message) },
      now: () => NOW_2026,
      sleep: () => Promise.resolve(),
    });

    expect(await updater.refresh(61)).toBe(true);
    // 已有角色 701 不再拉详情；关联清单里的非音乐条目（原作小说）不碰。
    expect(calls.map((call) => call.url).sort()).toEqual(
      [
        `${API}/v0/characters/702`,
        `${API}/v0/subjects/61`,
        `${API}/v0/subjects/61/characters`,
        `${API}/v0/subjects/61/subjects`,
        `${API}/v0/subjects/801`,
      ].sort()
    );
    expect(db.query("SELECT name_cn FROM characters WHERE id = 702").get()).toEqual({
      name_cn: "新配角中文",
    });
    expect(
      db
        .query("SELECT character_id, relation_type FROM character_subject_relations ORDER BY 1")
        .all()
    ).toEqual([
      { character_id: 701, relation_type: 1 },
      { character_id: 702, relation_type: 2 },
    ]);
    expect(
      db
        .query("SELECT music_id, relation_type, title, artist, kind FROM subject_music_relations")
        .all()
    ).toEqual([
      { music_id: 801, relation_type: 3003, title: "OP", artist: "歌手甲", kind: "opening" },
    ]);

    await updater.flushIndex();
    expect(characterDocs).toEqual([{ id: 702, name: "新配角" }]);
    updater.flushReport();
    expect(lines.join("\n")).toContain("新增角色 1，更新角色关联 1，新增曲目 1");

    // 再刷一次：角色与曲目都已在库，只拉作品与两张清单，不重复拉详情。
    calls.length = 0;
    payloads[`${API}/v0/subjects/61/subjects`] = [
      { id: 801, type: 3, relation: "片头曲", name: "原题" },
    ];
    expect(await updater.refresh(61)).toBe(true);
    expect(calls).toHaveLength(3);
    expect(db.query("SELECT * FROM music_original_titles").all()).toEqual([
      { music_id: 801, title: "原题" },
    ]);
    expect(db.query("SELECT title,artist FROM subject_music_relations").all()).toEqual([
      { title: "OP", artist: "歌手甲" },
    ]);
    db.close();
  });
});

test("新音乐条目的译名和原名指向同一条关联，重复刷新不增行", async () => {
  await withTemp(async (directory) => {
    const db = withRelationTables(dataset(directory, [{ id: 61, heat: 10 }]));
    seedAiring(db);
    const payloads = airingPayloads();
    payloads[`${API}/v0/subjects/801`] = { id: 801, type: 3, name: "OP", name_cn: "译名" };
    const { fetcher } = upstream((url) =>
      url in payloads ? { body: payloads[url] } : { status: 404 }
    );
    const updater = new SubjectUpdater({
      db,
      base: API,
      search: searchStub().index,
      fetcher,
      logger: { info: () => {} },
      now: () => NOW_2026,
      sleep: () => Promise.resolve(),
    });
    expect(await updater.refresh(61)).toBe(true);
    expect(await updater.refresh(61)).toBe(true);
    expect(
      db
        .query(
          "SELECT r.title, o.title AS original FROM subject_music_relations r JOIN music_original_titles o USING(music_id)"
        )
        .all()
    ).toEqual([{ title: "译名", original: "OP" }]);
    db.close();
  });
});

test("非动画作品核对关联时只补角色，不拉也不写关联音乐（只有动画的曲目有人读）", async () => {
  await withTemp(async (directory) => {
    const db = withRelationTables(dataset(directory, [{ id: 61, heat: 10 }]));
    seedAiring(db);
    // 库里的类型是裁剪依据：上游详情里的类型不参与判断。
    db.query("UPDATE subjects SET type = 4 WHERE id = 61").run();
    const payloads = airingPayloads();
    const { calls, fetcher } = upstream((url) =>
      url in payloads ? { body: payloads[url] } : { status: 404 }
    );
    const { index } = searchStub();
    const updater = new SubjectUpdater({
      db,
      base: API,
      search: index,
      fetcher,
      logger: { info: () => {} },
      now: () => NOW_2026,
      sleep: () => Promise.resolve(),
    });

    expect(await updater.refresh(61)).toBe(true);
    expect(calls.map((call) => call.url)).not.toContain(`${API}/v0/subjects/801`);
    expect(db.query("SELECT count(*) AS n FROM character_subject_relations").get()).toEqual({
      n: 2,
    });
    expect(db.query("SELECT count(*) AS n FROM subject_music_relations").get()).toEqual({ n: 0 });
    db.close();
  });
});

test("老动画隔一个月核对一次关联，其余类型的老作品只拉作品详情", async () => {
  await withTemp(async (directory) => {
    const db = withRelationTables(
      dataset(directory, [
        { id: 62, heat: 10 },
        { id: 63, heat: 10 },
      ])
    );
    db.query("UPDATE subjects SET type = 4 WHERE id = 63").run();
    const { calls, fetcher } = upstream(() => ({ body: { name: "老作品", date: "2019-04-01" } }));
    let now = NOW_2026;
    const updater = new SubjectUpdater({
      db,
      base: API,
      fetcher,
      now: () => now,
      sleep: () => Promise.resolve(),
    });
    const urlsOf = async (id: number) => {
      calls.length = 0;
      expect(await updater.refresh(id)).toBe(true);
      return calls.map((call) => call.url).sort();
    };
    const withLists = [
      `${API}/v0/subjects/62`,
      `${API}/v0/subjects/62/characters`,
      `${API}/v0/subjects/62/subjects`,
    ];

    // 上线前入库、没有核对记录的老动画按到期处理；老游戏不核对。
    expect(await urlsOf(62)).toEqual(withLists);
    expect(await urlsOf(63)).toEqual([`${API}/v0/subjects/63`]);
    // 一个月之内再刷只拉作品详情，满一个月再核对。
    now += 29 * DAY;
    expect(await urlsOf(62)).toEqual([`${API}/v0/subjects/62`]);
    now += DAY;
    expect(await urlsOf(62)).toEqual(withLists);
    db.close();
  });
});

test("关联抓取失败时整次刷新作废：作品字段也不落库，按失败退避", async () => {
  await withTemp(async (directory) => {
    const db = withRelationTables(dataset(directory, [{ id: 61, heat: 10, name: "旧标题" }]));
    seedAiring(db);
    const payloads = airingPayloads();
    payloads[`${API}/v0/subjects/61`] = { id: 61, name: "新标题", date: "2026-10-04" };
    const { fetcher } = upstream((url) =>
      url === `${API}/v0/characters/702`
        ? { status: 500 }
        : url in payloads
          ? { body: payloads[url] }
          : { status: 404 }
    );
    const updater = new SubjectUpdater({
      db,
      base: API,
      fetcher,
      now: () => NOW_2026,
      sleep: () => Promise.resolve(),
    });
    expect(await updater.refresh(61)).toBe(false);
    expect(db.query("SELECT name FROM subjects WHERE id = 61").get()).toEqual({ name: "旧标题" });
    expect(db.query("SELECT count(*) AS n FROM subject_music_relations").get()).toEqual({ n: 0 });
    expect(db.query("SELECT failures FROM bangumi_refresh WHERE subject_id = 61").get()).toEqual({
      failures: 1,
    });
    db.close();
  });
});
