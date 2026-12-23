import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { BANGUMI_DISCOVERY_RETRY_DELAYS_MS } from "../src/config/Constants";
import { BangumiSearchIndex } from "../src/infrastructure/BangumiSearchIndex";
import { CharacterIdScan } from "../src/infrastructure/DiscoveryIdScan";
import { discoverNewSubjects } from "../src/infrastructure/SubjectDiscovery";
import { infoboxToWikitext } from "../src/infrastructure/BangumiApiTypes";
import { requestBodyText, requestUrlText } from "./RequestFixtures";
import { fakeFetch } from "./support/Fetch";

const BASE = "https://bgm.invalid";

/** 建一个与真实数据集同构的最小库（只建本模块会碰的表）。 */
const makeDb = () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE subjects(id INTEGER PRIMARY KEY,type INTEGER,name TEXT,name_cn TEXT,aliases TEXT,infobox TEXT,summary TEXT,date TEXT,nsfw INTEGER,tags TEXT,raw_tags TEXT,meta_tags TEXT,score REAL,rating_count INTEGER,heat INTEGER,rank INTEGER,image TEXT);
    CREATE TABLE characters(id INTEGER PRIMARY KEY,role INTEGER,name TEXT,name_cn TEXT,gender TEXT,aliases TEXT,summary TEXT,comments INTEGER,collects INTEGER);
    CREATE TABLE character_subject_relations(character_id INTEGER,subject_id INTEGER,relation_type INTEGER,relation_order INTEGER,PRIMARY KEY(character_id,subject_id));
    CREATE TABLE subject_music_relations(subject_id INTEGER,music_id INTEGER,relation_type INTEGER,relation_order INTEGER,title TEXT,artist TEXT,kind TEXT,PRIMARY KEY(subject_id,music_id));
  `);
  return db;
};

/** 假上游：搜索结果固定，按 URL 分派详情。 */
const makeFetcher = (payloads: Record<string, unknown>) => {
  const calls: string[] = [];
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrlText(input);
    calls.push(init?.method === "POST" ? `POST ${url}` : url);
    if (url.includes("/v0/search/subjects")) {
      return Response.json({ data: [{ id: 900001 }, { id: 900002 }, { id: 8 }], total: 3 });
    }
    const body = payloads[url];
    if (body === undefined) return new Response(null, { status: 404 });
    return Response.json(body);
  });
  return { fetcher, calls };
};

test("发现新作品：入库详情、角色与关联，已在库里的跳过", async () => {
  const db = makeDb();
  db.query("INSERT INTO subjects VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
    8,
    2,
    "已有作品",
    "",
    "[]",
    "",
    "",
    "2006-10-05",
    0,
    "[]",
    "{}",
    "[]",
    8.6,
    18740,
    84,
    123,
    ""
  );

  const { fetcher } = makeFetcher({
    [`${BASE}/v0/subjects/900001`]: {
      id: 900001,
      type: 2,
      name: "新番",
      name_cn: "新番中文",
      date: "2026-10-01",
      summary: "简介",
      meta_tags: ["原创"],
      tags: [
        { name: "机战", count: 10 },
        { name: "新番", count: 5 },
      ],
      images: { large: "https://lain.bgm.tv/pic/cover/l/aa/bb/900001.jpg" },
      rating: { score: 7.5, total: 120, rank: 3000 },
      collection: { wish: 40, collect: 30, doing: 20, on_hold: 5, dropped: 5 },
    },
    [`${BASE}/v0/subjects/900001/characters`]: [
      { id: 700001, name: "新角色", type: 1, relation: "主角" },
    ],
    [`${BASE}/v0/subjects/900001/subjects`]: [],
    [`${BASE}/v0/characters/700001`]: {
      id: 700001,
      name: "新角色",
      name_cn: "新角色中文",
      gender: "female",
      comments: 3,
      collects: 7,
    },
    // 既没角色也没关联音乐 —— 按裁剪判据必须丢弃。
    [`${BASE}/v0/subjects/900002`]: {
      id: 900002,
      type: 1,
      name: "孤立书籍",
      tags: [],
      meta_tags: [],
      rating: {},
      collection: {},
    },
    [`${BASE}/v0/subjects/900002/characters`]: [],
    [`${BASE}/v0/subjects/900002/subjects`]: [],
  });

  const result = await discoverNewSubjects({ db, base: BASE, fetcher, since: "2026-09-01" });

  expect(result.candidates).toBe(3);
  expect(result.added).toBe(1);
  expect(result.skipped).toBe(2); // 900002 被裁掉 + 8 已在库
  expect(result.failed).toBe(0);

  const row = db.query("SELECT * FROM subjects WHERE id=900001").get() as Record<string, unknown>;
  expect(row).toMatchObject({
    name: "新番",
    name_cn: "新番中文",
    type: 2,
    score: 7.5,
    rating_count: 120,
    rank: 3000,
    heat: 100, // heat = 收藏五桶之和
    image: "https://lain.bgm.tv/pic/cover/l/aa/bb/900001.jpg",
  });
  expect(JSON.parse(String(row.tags))).toEqual(["机战", "新番"]);
  // raw_tags 存 {名称: 票数}，与原版 details.raw_tags 同口径。
  expect(JSON.parse(String(row.raw_tags))).toEqual({ 机战: 10, 新番: 5 });

  expect(db.query("SELECT name FROM characters WHERE id=700001").get()).toEqual({ name: "新角色" });
  expect(
    db
      .query(
        "SELECT subject_id, relation_type FROM character_subject_relations WHERE character_id=700001"
      )
      .get()
  ).toEqual({ subject_id: 900001, relation_type: 1 });
  expect(db.query("SELECT count(*) AS n FROM subjects WHERE id=900002").get()).toEqual({ n: 0 });
  db.close();
});

test("nsfw 条目一律不入库（匿名拿不到，仍显式挡一道）", async () => {
  const db = makeDb();
  const { fetcher } = makeFetcher({
    [`${BASE}/v0/subjects/900001`]: {
      id: 900001,
      type: 2,
      name: "x",
      nsfw: true,
      tags: [],
      meta_tags: [],
      rating: {},
      collection: {},
    },
    [`${BASE}/v0/subjects/900001/characters`]: [{ id: 700001, type: 1 }],
    [`${BASE}/v0/subjects/900001/subjects`]: [],
  });
  const result = await discoverNewSubjects({ db, base: BASE, fetcher, since: "2026-09-01" });
  expect(result.added).toBe(0);
  expect(db.query("SELECT count(*) AS n FROM subjects").get()).toEqual({ n: 0 });
  db.close();
});

test("搜索窗口按 since 组装 air_date 过滤，按作品类型分开查（不是 sort: date —— 官方 sort 白名单里没有它）", async () => {
  const db = makeDb();
  const seen: string[] = [];
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    seen.push(requestBodyText(init));
    return Response.json({ data: [], total: 0 });
  });
  await discoverNewSubjects({ db, base: BASE, fetcher, since: "2026-09-15", pauseMs: 0 });
  expect(seen.map((body) => JSON.parse(body))).toEqual(
    [1, 2, 3, 4, 6].map((type) => ({
      keyword: "",
      filter: { air_date: [">=2026-09-15"], type: [type] },
      sort: "heat",
    }))
  );
  db.close();
});

/**
 * 假搜索：每种类型各有一批条目（编号 = 类型 × 10000 + 序号，首播日期按序号逐日递增），
 * 按请求里的类型与 air_date 区间筛选；`total` 照实报，但只能翻到第 `cap` 条，与上游同形。
 */
const cappedSearch = (perType: Record<number, number>, cap = 1000) => {
  const bodies: Array<{ type: number; airDate: string[]; offset: number }> = [];
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(requestUrlText(input));
    if (init?.method !== "POST") return new Response(null, { status: 404 });
    const body = JSON.parse(requestBodyText(init)) as {
      filter: { air_date: string[]; type: number[] };
    };
    const type = body.filter.type[0]!;
    const offset = Number(url.searchParams.get("offset") ?? 0);
    bodies.push({ type, airDate: body.filter.air_date, offset });
    const items = Array.from({ length: perType[type] ?? 0 }, (_, index) => ({
      id: type * 10_000 + index,
      date: new Date(Date.UTC(2026, 0, 1) + index * 86_400_000).toISOString().slice(0, 10),
    })).filter(({ date }) =>
      body.filter.air_date.every((condition) =>
        condition.startsWith(">=") ? date >= condition.slice(2) : date < condition.slice(1)
      )
    );
    const visible = offset >= cap ? [] : items.slice(offset, Math.min(offset + 20, cap));
    return Response.json({ data: visible.map(({ id }) => ({ id })), total: items.length });
  });
  return { fetcher, bodies };
};

test("单类超过翻页上限时按日期切开分别取全，不丢热度靠后的候选", async () => {
  const db = makeDb();
  // 4 类 1500 条（首播日期逐日递增跨四年多），超过上游 1000 条的翻页上限。
  const { fetcher, bodies } = cappedSearch({ 1: 30, 4: 1500 });
  const result = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher,
    since: "2026-01-01",
    pauseMs: 0,
  });
  expect(result.candidates).toBe(1530);
  // 切出来的区间带上界条件，且没有一段请求越过翻页上限。
  expect(bodies.some(({ airDate }) => airDate.length === 2 && airDate[1]!.startsWith("<"))).toBe(
    true
  );
  expect(Math.max(...bodies.map(({ offset }) => offset))).toBeLessThan(1000);
  db.close();
});

test("翻页走查询串且按 total 结束：上游单页压到 20 时也要取全候选", async () => {
  const db = makeDb();
  const allIds = Array.from({ length: 45 }, (_, index) => index + 1);
  const urls: string[] = [];
  const bodies: string[] = [];
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(requestUrlText(input));
    if (init?.method !== "POST") return new Response(null, { status: 404 });
    urls.push(url.search);
    bodies.push(requestBodyText(init));
    const size = Math.min(20, Number(url.searchParams.get("limit") ?? 10));
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return Response.json({
      data: allIds.slice(offset, offset + size).map((id) => ({ id })),
      total: allIds.length,
    });
  });

  const result = await discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0 });

  // 每种类型都翻三页；各类型返回的是同一批编号，候选按编号去重。
  expect(result.candidates).toBe(45);
  expect(urls.slice(0, 3)).toEqual([
    "?limit=20&offset=0",
    "?limit=20&offset=20",
    "?limit=20&offset=40",
  ]);
  expect(urls).toHaveLength(15);
  expect(JSON.parse(bodies[0])).not.toHaveProperty("limit");
  db.close();
});

test("搜索失败要抛出，不能伪装成这段时间没有新条目", async () => {
  const db = makeDb();
  const fetcher = fakeFetch(async () => new Response(null, { status: 503 }));
  await expect(
    discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0, retryDelaysMs: [] })
  ).rejects.toThrow("503");
  db.close();
});

test("翻页途中偶发失败时重试那一页，整轮照常跑完、候选不缺", async () => {
  const db = makeDb();
  const attempts = new Map<string, number>();
  const sleeps: number[] = [];
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json([]);
    const url = new URL(requestUrlText(input));
    const { filter } = JSON.parse(requestBodyText(init)) as { filter: { type: number[] } };
    if (filter.type[0] !== 2) return Response.json({ data: [], total: 0 });
    const offset = Number(url.searchParams.get("offset"));
    const attempt = (attempts.get(String(offset)) ?? 0) + 1;
    attempts.set(String(offset), attempt);
    // 第二页先超时、再回 5xx，第三次才正常。
    if (offset === 20 && attempt === 1) throw new DOMException("超时", "TimeoutError");
    if (offset === 20 && attempt === 2) return new Response(null, { status: 502 });
    const data = Array.from({ length: 20 }, (_, index) => ({ id: 900_000 + offset + index }));
    return Response.json({ data, total: 60 });
  });
  const result = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher,
    pauseMs: 0,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  expect(result).toMatchObject({ candidates: 60, skipped: 60, failed: 0 });
  expect(Object.fromEntries(attempts)).toEqual({ 0: 1, 20: 3, 40: 1 });
  expect(sleeps).toEqual([...BANGUMI_DISCOVERY_RETRY_DELAYS_MS]);
  db.close();
});

test("瞬时失败记为失败：限流不能把作品当成无角色裁掉", async () => {
  const db = makeDb();
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ data: [{ id: 900001 }], total: 1 });
    return requestUrlText(input).endsWith("/characters")
      ? new Response(null, { status: 429 })
      : Response.json([]);
  });
  const result = await discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0 });
  expect(result).toMatchObject({ added: 0, skipped: 0, failed: 1 });
  db.close();
});

test("接口形态的字段按 dump 口径落库：infobox、关系码、角色统计与曲目艺术家", async () => {
  const db = makeDb();
  const payloads: Record<string, unknown> = {
    [`${BASE}/v0/subjects/900001`]: {
      id: 900001,
      type: 2,
      name: "新番",
      infobox: [
        { key: "中文名", value: "新番中文" },
        { key: "别名", value: [{ v: "别名一" }, { k: "英文", v: "Alias" }] },
      ],
    },
    [`${BASE}/v0/subjects/900001/characters`]: [
      { id: 700001, name: "配角", type: 1, relation: "配角" },
    ],
    [`${BASE}/v0/subjects/900001/subjects`]: [{ id: 800001, type: 3, relation: "片头曲" }],
    [`${BASE}/v0/characters/700001`]: {
      id: 700001,
      type: 1,
      name: "配角",
      gender: null,
      stat: { comments: 3, collects: 7 },
      infobox: [
        { key: "简体中文名", value: "配角中文" },
        { key: "别名", value: [{ v: "小配" }] },
      ],
    },
    [`${BASE}/v0/subjects/800001`]: {
      id: 800001,
      type: 3,
      name: "OP",
      infobox: [{ key: "艺术家", value: [{ v: "甲" }, { v: "乙" }] }],
    },
  };
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ data: [{ id: 900001 }], total: 1 });
    const body = payloads[requestUrlText(input)];
    return body === undefined ? new Response(null, { status: 404 }) : Response.json(body);
  });

  expect(await discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0 })).toMatchObject({
    added: 1,
    failed: 0,
  });

  const subject = db.query("SELECT infobox FROM subjects WHERE id=900001").get() as {
    infobox: string;
  };
  expect(subject.infobox).toContain("|中文名= 新番中文");
  expect(subject.infobox).toContain("[别名一]");
  expect(subject.infobox).not.toContain("[object Object]");
  expect(db.query("SELECT * FROM characters WHERE id=700001").get()).toMatchObject({
    role: 1,
    name_cn: "配角中文",
    gender: "?",
    aliases: JSON.stringify(["小配"]),
    comments: 3,
    collects: 7,
  });
  expect(
    db.query("SELECT relation_type FROM character_subject_relations WHERE subject_id=900001").get()
  ).toEqual({ relation_type: 2 });
  expect(
    db.query("SELECT * FROM subject_music_relations WHERE subject_id=900001").get()
  ).toMatchObject({ relation_type: 3003, title: "OP", artist: "甲、乙" });
  db.close();
});

test("infobox 已是 wikitext 时原样保留，缺失时落空串", () => {
  expect(infoboxToWikitext("{{Infobox\r\n}}")).toBe("{{Infobox\r\n}}");
  expect(infoboxToWikitext(undefined)).toBe("");
  expect(infoboxToWikitext([])).toBe("");
});

/** 一部带两个新角色与一条音乐关联的作品，供原子性与并发用例复用。 */
const richPayloads = (): Record<string, unknown> => ({
  [`${BASE}/v0/subjects/900001`]: {
    id: 900001,
    type: 2,
    name: "新番",
    tags: [],
    meta_tags: [],
    rating: {},
    collection: {},
  },
  [`${BASE}/v0/subjects/900001/characters`]: [
    { id: 700001, name: "角色一", type: 1, relation: "主角" },
    { id: 700002, name: "角色二", type: 1, relation: "配角" },
  ],
  [`${BASE}/v0/subjects/900001/subjects`]: [{ id: 800001, type: 3, relation: "片头曲" }],
  [`${BASE}/v0/characters/700001`]: { id: 700001, name: "角色一", stat: {} },
  [`${BASE}/v0/characters/700002`]: { id: 700002, name: "角色二", stat: {} },
  [`${BASE}/v0/subjects/800001`]: { id: 800001, type: 3, name: "片头曲" },
});

const countRows = (db: Database) => ({
  subjects: (db.query("SELECT count(*) AS n FROM subjects").get() as { n: number }).n,
  characters: (db.query("SELECT count(*) AS n FROM characters").get() as { n: number }).n,
  relations: (
    db.query("SELECT count(*) AS n FROM character_subject_relations").get() as { n: number }
  ).n,
  music: (db.query("SELECT count(*) AS n FROM subject_music_relations").get() as { n: number }).n,
});

/** 搜索只返回 900001；`failing` 里的地址返回 500，其余按 payloads 分派。 */
const makeSingleSubjectFetcher = (payloads: Record<string, unknown>, failing: Set<string>) =>
  fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrlText(input);
    if (init?.method === "POST") return Response.json({ data: [{ id: 900001 }], total: 1 });
    if (failing.has(url)) return new Response(null, { status: 500 });
    const body = payloads[url];
    return body === undefined ? new Response(null, { status: 404 }) : Response.json(body);
  });

test("角色详情中途失败时整部作品不落库，下次发现仍当作新作品重试", async () => {
  const db = makeDb();
  const failing = new Set([`${BASE}/v0/characters/700002`]);
  const fetcher = makeSingleSubjectFetcher(richPayloads(), failing);
  const first = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher,
    pauseMs: 0,
    retryDelaysMs: [],
  });
  expect(first).toMatchObject({ added: 0, failed: 1 });
  // 失败要带出作品编号与原因，运维才能排查。
  expect(first.failures).toHaveLength(1);
  expect(first.failures[0]).toMatchObject({ id: 900001 });
  expect(first.failures[0]!.message).toContain("500");
  // 不留半截：作品行、已拉到的角色、关联都不能落库。
  expect(countRows(db)).toEqual({ subjects: 0, characters: 0, relations: 0, music: 0 });

  failing.clear();
  const second = await discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0 });
  expect(second).toMatchObject({ added: 1, failed: 0 });
  expect(countRows(db)).toEqual({ subjects: 1, characters: 2, relations: 2, music: 1 });
  db.close();
});

test("关联音乐详情失败时同样整体不落库", async () => {
  const db = makeDb();
  const fetcher = makeSingleSubjectFetcher(richPayloads(), new Set([`${BASE}/v0/subjects/800001`]));
  const result = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher,
    pauseMs: 0,
    retryDelaysMs: [],
  });
  expect(result).toMatchObject({ added: 0, failed: 1 });
  expect(countRows(db)).toEqual({ subjects: 0, characters: 0, relations: 0, music: 0 });
  db.close();
});

test("写库阶段出错时事务回滚，不留下作品行", async () => {
  const db = makeDb();
  // 去掉音乐关联表：写库的最后一步必然失败，前面写入的作品与角色必须一并回滚。
  db.exec("DROP TABLE subject_music_relations");
  const fetcher = makeSingleSubjectFetcher(richPayloads(), new Set());
  const result = await discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0 });
  expect(result).toMatchObject({ added: 0, failed: 1 });
  expect(db.query("SELECT count(*) AS n FROM subjects").get()).toEqual({ n: 0 });
  expect(db.query("SELECT count(*) AS n FROM characters").get()).toEqual({ n: 0 });
  db.close();
});

/** 只在被 abort 时才结束的挂起请求：模拟半开连接。 */
const hang = (init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener(
      "abort",
      () =>
        reject(init.signal!.reason instanceof Error ? init.signal!.reason : new Error("已中止")),
      { once: true }
    );
  });

test("搜索请求挂起时按请求超时中止并抛出，不会让每日任务永远不返回", async () => {
  const db = makeDb();
  const fetcher = fakeFetch((_: unknown, init?: RequestInit) => hang(init));
  const startedAt = Date.now();
  await expect(
    discoverNewSubjects({
      db,
      base: BASE,
      fetcher,
      pauseMs: 0,
      requestTimeoutMs: 30,
      retryDelaysMs: [],
    })
  ).rejects.toThrow();
  expect(Date.now() - startedAt).toBeLessThan(1_000);
  db.close();
});

test("详情请求挂起时该作品记为失败，其余流程继续", async () => {
  const db = makeDb();
  const fetcher = fakeFetch(async (_input: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "POST") return Response.json({ data: [{ id: 900001 }], total: 1 });
    return hang(init);
  });
  const result = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher,
    pauseMs: 0,
    requestTimeoutMs: 30,
    retryDelaysMs: [],
  });
  expect(result).toMatchObject({ added: 0, failed: 1 });
  db.close();
});

test("超过总预算后不再处理剩余候选，并如实记为失败", async () => {
  const db = makeDb();
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrlText(input);
    if (init?.method === "POST")
      return Response.json({ data: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }], total: 4 });
    await Bun.sleep(40);
    return url.endsWith("/characters") || url.endsWith("/subjects")
      ? Response.json([])
      : Response.json({ id: 1, type: 2, name: "x" });
  });
  const result = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher,
    pauseMs: 0,
    totalBudgetMs: 60,
  });
  expect(result.candidates).toBe(4);
  expect(result.added + result.skipped + result.failed).toBe(4);
  expect(result.failed).toBeGreaterThan(0);
  expect(result.failures.some((item) => item.message.includes("预算"))).toBe(true);
  db.close();
});

test("同一部作品的角色与关联详情并发抓取，但不超过并发上限", async () => {
  const db = makeDb();
  const characters = Array.from({ length: 8 }, (_, index) => ({
    id: 700100 + index,
    name: `角色${index}`,
    type: 1,
    relation: "配角",
  }));
  const payloads: Record<string, unknown> = {
    [`${BASE}/v0/subjects/900001`]: { id: 900001, type: 2, name: "新番" },
    [`${BASE}/v0/subjects/900001/characters`]: characters,
    [`${BASE}/v0/subjects/900001/subjects`]: [],
  };
  let inFlight = 0;
  let peak = 0;
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrlText(input);
    if (init?.method === "POST") return Response.json({ data: [{ id: 900001 }], total: 1 });
    const isCharacterDetail = /\/v0\/characters\/\d+$/.test(url);
    if (isCharacterDetail) {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Bun.sleep(15);
      inFlight -= 1;
      return Response.json({ id: Number(url.split("/").pop()), name: "角色", stat: {} });
    }
    const body = payloads[url];
    return body === undefined ? new Response(null, { status: 404 }) : Response.json(body);
  });
  const result = await discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0 });
  expect(result.added).toBe(1);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(3);
  expect(countRows(db).characters).toBe(8);
  db.close();
});

test("新入库作品与角色写进索引的文档与整库重灌同一口径：只有年月的日期记 0，空中文名不写成 null", async () => {
  const db = makeDb();
  const subjects: Array<Record<string, unknown>> = [];
  const characters: Array<Record<string, unknown>> = [];
  const search = Object.assign(Object.create(BangumiSearchIndex.prototype) as BangumiSearchIndex, {
    updateSubjects: async (documents: Array<Record<string, unknown>>) =>
      void subjects.push(...documents),
    updateCharacters: async (documents: Array<Record<string, unknown>>) =>
      void characters.push(...documents),
  });
  const fetcher = makeSingleSubjectFetcher(
    {
      [`${BASE}/v0/subjects/900001`]: { id: 900001, type: 2, name: "新番", date: "2024-04" },
      [`${BASE}/v0/subjects/900001/characters`]: [{ id: 700001, name: "角色", type: 1 }],
      [`${BASE}/v0/subjects/900001/subjects`]: [],
      [`${BASE}/v0/characters/700001`]: { id: 700001, name: "角色", stat: { collects: 3 } },
    },
    new Set()
  );
  await discoverNewSubjects({ db, base: BASE, fetcher, search, pauseMs: 0 });
  expect(subjects).toHaveLength(1);
  expect(subjects[0]).toMatchObject({ id: 900001, date: 0, aliases: [] });
  expect(characters).toEqual([{ id: 700001, name: "角色", aliases: [], comment: 0, collect: 3 }]);
  db.close();
});

test("被裁掉的候选只拉两张关联清单、不拉作品详情，几天内不再回源，过后再查", async () => {
  const db = makeDb();
  const DAY = 24 * 60 * 60 * 1_000;
  let now = Date.UTC(2026, 10, 1);
  const calls: string[] = [];
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrlText(input);
    if (init?.method === "POST") return Response.json({ data: [{ id: 900002 }], total: 1 });
    calls.push(url);
    return Response.json(url.endsWith("/characters") || url.endsWith("/subjects") ? [] : {});
  });
  const run = () => discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0, now: () => now });

  expect(await run()).toMatchObject({ added: 0, skipped: 1, deferred: 0 });
  expect(calls.sort()).toEqual([
    `${BASE}/v0/subjects/900002/characters`,
    `${BASE}/v0/subjects/900002/subjects`,
  ]);

  calls.length = 0;
  now += DAY;
  expect(await run()).toMatchObject({ added: 0, skipped: 1, deferred: 1 });
  expect(calls).toHaveLength(0);

  now += 3 * DAY;
  expect(await run()).toMatchObject({ deferred: 0 });
  expect(calls).toHaveLength(2);
  db.close();
});

test("只挂着音乐的候选看详情类型：动画入库，别的类型（游戏原声等）裁掉且不拉音乐详情", async () => {
  const musicOnly = (type: number): Record<string, unknown> => ({
    [`${BASE}/v0/subjects/900001`]: { id: 900001, type, name: "候选", date: "2026-10-01" },
    [`${BASE}/v0/subjects/900001/characters`]: [],
    [`${BASE}/v0/subjects/900001/subjects`]: [{ id: 800001, type: 3, relation: "原声集" }],
    [`${BASE}/v0/subjects/800001`]: { id: 800001, type: 3, name: "原声集" },
  });
  const run = async (type: number) => {
    const db = makeDb();
    const calls: string[] = [];
    const payloads = musicOnly(type);
    const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
      const url = requestUrlText(input);
      if (init?.method === "POST") return Response.json({ data: [{ id: 900001 }], total: 1 });
      calls.push(url);
      const body = payloads[url];
      return body === undefined ? new Response(null, { status: 404 }) : Response.json(body);
    });
    const result = await discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0 });
    const rows = countRows(db);
    db.close();
    return { result, rows, calls };
  };

  const anime = await run(2);
  expect(anime.result).toMatchObject({ added: 1, skipped: 0 });
  expect(anime.rows).toMatchObject({ subjects: 1, music: 1 });

  const game = await run(4);
  expect(game.result).toMatchObject({ added: 0, skipped: 1 });
  expect(game.rows).toMatchObject({ subjects: 0, music: 0 });
  expect(game.calls).not.toContain(`${BASE}/v0/subjects/800001`);
});

test("之前被裁掉的作品补上角色后照常入库，入库后立即回调并交出编号", async () => {
  const db = makeDb();
  const DAY = 24 * 60 * 60 * 1_000;
  let now = Date.UTC(2026, 10, 1);
  const payloads = richPayloads();
  const bare = {
    ...payloads,
    [`${BASE}/v0/subjects/900001/characters`]: [],
    [`${BASE}/v0/subjects/900001/subjects`]: [],
  };
  const first = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher: makeSingleSubjectFetcher(bare, new Set()),
    pauseMs: 0,
    now: () => now,
  });
  expect(first).toMatchObject({ added: 0, skipped: 1, addedIds: [] });

  now += 4 * DAY;
  const imported: Array<{ id: number; stored: boolean }> = [];
  const second = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher: makeSingleSubjectFetcher(payloads, new Set()),
    pauseMs: 0,
    now: () => now,
    // 回调发生在事务提交之后：此时作品行已经在库里。
    onImported: (id) =>
      imported.push({ id, stored: db.query("SELECT 1 FROM subjects WHERE id=?").get(id) !== null }),
  });
  expect(second).toMatchObject({ added: 1, addedIds: [900001] });
  expect(imported).toEqual([{ id: 900001, stored: true }]);
  expect(countRows(db)).toEqual({ subjects: 1, characters: 2, relations: 2, music: 1 });
  // 入库后查过的记录随之删除。
  expect(db.query("SELECT count(*) AS n FROM bangumi_discovery_checks").get()).toEqual({ n: 0 });
  db.close();
});

test("写索引失败不影响落库，原因写进结果", async () => {
  const db = makeDb();
  const search = Object.assign(Object.create(BangumiSearchIndex.prototype) as BangumiSearchIndex, {
    updateSubjects: async () => {
      throw new Error("索引不可用");
    },
    updateCharacters: async () => {},
  });
  const result = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher: makeSingleSubjectFetcher(richPayloads(), new Set()),
    search,
    pauseMs: 0,
  });
  expect(result).toMatchObject({ added: 1, failed: 0, indexError: "索引不可用" });
  expect(countRows(db).subjects).toBe(1);
  db.close();
});

test("音乐详情 404 时用关联清单里的名称兜底曲名，kind 与构建脚本同一张映射", async () => {
  const db = makeDb();
  const payloads: Record<string, unknown> = {
    ...richPayloads(),
    [`${BASE}/v0/subjects/900001/subjects`]: [
      { id: 800001, type: 3, relation: "片尾曲", name: "ED", name_cn: "片尾曲名" },
    ],
  };
  delete payloads[`${BASE}/v0/subjects/800001`];
  const result = await discoverNewSubjects({
    db,
    base: BASE,
    fetcher: makeSingleSubjectFetcher(payloads, new Set()),
    pauseMs: 0,
  });
  expect(result.added).toBe(1);
  expect(
    db.query("SELECT relation_type, title, artist, kind FROM subject_music_relations").get()
  ).toEqual({ relation_type: 3004, title: "片尾曲名", artist: null, kind: "ending" });
  db.close();
});

/** 插一行最小的作品：编号扫描只关心编号与首播日期。 */
const insertSubject = (db: Database, id: number, date: string) =>
  db
    .query("INSERT INTO subjects VALUES (?,2,'n','','[]','','',?,0,'[]','{}','[]',0,0,0,0,'')")
    .run(id, date);

/** 编号扫描用的假上游：搜索结果每次可换，详情按地址分派；`statuses` 里的地址按序回放状态码。 */
const makeScanFetcher = (payloads: Record<string, unknown>) => {
  const state = {
    search: [] as number[],
    calls: [] as string[],
    statuses: {} as Record<string, number[]>,
  };
  const fetcher = fakeFetch(async (input: string | URL | Request, init?: RequestInit) => {
    const url = requestUrlText(input);
    if (init?.method === "POST") {
      return Response.json({
        data: state.search.map((id) => ({ id })),
        total: state.search.length,
      });
    }
    state.calls.push(url);
    const status = state.statuses[url]?.shift();
    if (status !== undefined) return new Response(null, { status });
    const body = payloads[url];
    return body === undefined ? new Response(null, { status: 404 }) : Response.json(body);
  });
  return { fetcher, state };
};

/** 一部首播多年前、刚在上游新建的作品：带一个角色，首播窗口搜不到它。 */
const oldWorkPayloads = (id: number): Record<string, unknown> => ({
  [`${BASE}/v0/subjects/${id}`]: {
    id,
    type: 4,
    name: "补录的老游戏",
    date: "2009-04-01",
    tags: [],
    meta_tags: [],
    rating: {},
    collection: {},
  },
  [`${BASE}/v0/subjects/${id}/characters`]: [
    { id: 700101, name: "老角色", type: 1, relation: "主角" },
  ],
  [`${BASE}/v0/subjects/${id}/subjects`]: [],
  [`${BASE}/v0/characters/700101`]: { id: 700101, name: "老角色", stat: {} },
});

test("编号扫描补上首播早于窗口的新建作品：只追到几天前观测到的前沿，已处理的编号不回源", async () => {
  const db = makeDb();
  const DAY = 24 * 60 * 60 * 1_000;
  let now = Date.UTC(2026, 10, 1);
  // 基线里的老作品（定出扫描起点 100）；104 是首播窗口之前发现的新番，不参与推算起点。
  insertSubject(db, 100, "2010-01-01");
  insertSubject(db, 104, "2026-10-20");
  const { fetcher, state } = makeScanFetcher({
    ...oldWorkPayloads(102),
    [`${BASE}/v0/subjects/103/characters`]: [],
    [`${BASE}/v0/subjects/103/subjects`]: [],
  });
  const imported: number[] = [];
  const run = () =>
    discoverNewSubjects({
      db,
      base: BASE,
      fetcher,
      pauseMs: 0,
      now: () => now,
      onImported: (id) => imported.push(id),
    });

  // 第一天：窗口搜到 105（此刻已存在的最大编号），记作前沿；前沿还不够旧，不扫。
  state.search = [105];
  expect((await run()).scan).toBeNull();

  // 四天后：追到四天前的前沿 105。101 上游不存在，102 入库，103 被裁，104 已在库里、105 窗口刚处理过。
  now += 4 * DAY;
  state.calls.length = 0;
  const second = await run();
  expect(second.scan).toEqual({
    from: 100,
    cursor: 105,
    target: 105,
    checked: 3,
    added: 1,
    stopped: null,
  });
  expect(second).toMatchObject({ added: 1, addedIds: [102], failed: 0 });
  expect(imported).toEqual([102]);
  expect(db.query("SELECT date FROM subjects WHERE id = 102").get()).toEqual({
    date: "2009-04-01",
  });
  // 104 已在库里不回源；105 只有窗口那一次（两张清单），扫描不再重复。
  expect(state.calls.filter((url) => /\/subjects\/104\b/.test(url))).toEqual([]);
  expect(state.calls.filter((url) => /\/subjects\/105\b/.test(url))).toHaveLength(2);
  expect(state.calls.some((url) => url.endsWith("/subjects/101/characters"))).toBe(true);

  // 再过一天没有更新的前沿：游标停在 105，不再回源。
  now += DAY;
  state.calls.length = 0;
  state.search = [];
  const third = await run();
  expect(third.scan).toMatchObject({ from: 105, cursor: 105, checked: 0 });
  expect(state.calls).toEqual([]);
  db.close();
});

test("编号扫描遇到限流原地重试，抓取失败就停在失败处，下次从那里接着扫", async () => {
  const db = makeDb();
  const DAY = 24 * 60 * 60 * 1_000;
  let now = Date.UTC(2026, 10, 1);
  insertSubject(db, 100, "2010-01-01");
  const { fetcher, state } = makeScanFetcher({
    ...oldWorkPayloads(103),
    [`${BASE}/v0/subjects/101/characters`]: [],
    [`${BASE}/v0/subjects/101/subjects`]: [],
  });
  const sleeps: number[] = [];
  const run = () =>
    discoverNewSubjects({
      db,
      base: BASE,
      fetcher,
      pauseMs: 0,
      retryDelaysMs: [],
      now: () => now,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

  state.search = [104];
  await run();
  now += 4 * DAY;
  state.search = [];
  state.statuses = {
    [`${BASE}/v0/subjects/101/characters`]: [429],
    [`${BASE}/v0/subjects/102/characters`]: [500],
  };
  const second = await run();
  // 101 先被限流：等过冷却后重试成功；102 回 500：停在 101，失败计入结果。
  expect(sleeps.length).toBeGreaterThan(0);
  expect(second.scan).toMatchObject({ from: 100, cursor: 101, checked: 1, added: 0 });
  expect(second.scan?.stopped).toContain("102");
  expect(second).toMatchObject({ failed: 1 });
  expect(second.failures[0]).toMatchObject({ id: 102 });

  now += DAY;
  const third = await run();
  expect(third.scan).toMatchObject({ from: 101, cursor: 104, checked: 3, added: 1, stopped: null });
  expect(third.addedIds).toEqual([103]);
  db.close();
});

test("角色编号扫描：老作品顺着新角色补上关联，库外作品按新条目导入，拿不到的裁掉", async () => {
  const db = makeDb();
  // 基线里的老番 50 带角色 10；角色 15 是库里已有的最大编号（扫描目标）。
  insertSubject(db, 50, "2001-04-01");
  db.query("INSERT INTO characters VALUES (10,1,'老主角','','?','[]','',0,0)").run();
  db.query("INSERT INTO characters VALUES (15,1,'别处的角色','','?','[]','',0,0)").run();
  db.query("INSERT INTO character_subject_relations VALUES (10,50,1,0)").run();
  new CharacterIdScan(db).save(10);
  const { fetcher, state } = makeScanFetcher({
    [`${BASE}/v0/characters/11/subjects`]: [{ id: 50, type: 2 }],
    [`${BASE}/v0/subjects/50/characters`]: [
      { id: 10, name: "老主角", type: 1, relation: "主角" },
      { id: 11, name: "新配角", type: 1, relation: "配角" },
      { id: 12, name: "又一个新配角", type: 1, relation: "配角" },
    ],
    [`${BASE}/v0/subjects/50/subjects`]: [],
    [`${BASE}/v0/characters/11`]: { id: 11, name: "新配角", stat: {} },
    [`${BASE}/v0/characters/12`]: { id: 12, name: "又一个新配角", stat: {} },
    // 角色 14 挂在一部库外的老游戏和一部匿名拿不到的条目上。
    [`${BASE}/v0/characters/14/subjects`]: [
      { id: 900, type: 4 },
      { id: 901, type: 4 },
    ],
    [`${BASE}/v0/subjects/900`]: { id: 900, type: 4, name: "老游戏", date: "2012-02-23" },
    [`${BASE}/v0/subjects/900/characters`]: [
      { id: 14, name: "游戏主角", type: 1, relation: "主角" },
    ],
    [`${BASE}/v0/subjects/900/subjects`]: [],
    [`${BASE}/v0/characters/14`]: { id: 14, name: "游戏主角", stat: {} },
  });
  state.statuses = { [`${BASE}/v0/characters/13/subjects`]: [500] };
  const run = () => discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0, retryDelaysMs: [] });

  // 第一次：11 补上老番的两个新角色（12 随之入库，不再单独回源）；13 抓取失败，停在 12。
  const first = await run();
  expect(first.characterScan).toEqual({
    from: 10,
    cursor: 12,
    target: 15,
    checked: 1,
    added: 0,
    synced: 1,
    characters: 2,
    stopped: "角色 13 抓取失败",
  });
  expect(first.failures).toEqual([{ id: 13, message: expect.stringContaining("角色扫描") }]);
  expect(
    db
      .query(
        "SELECT character_id FROM character_subject_relations WHERE subject_id = 50 ORDER BY 1"
      )
      .all()
  ).toEqual([{ character_id: 10 }, { character_id: 11 }, { character_id: 12 }]);
  expect(state.calls).not.toContain(`${BASE}/v0/characters/12/subjects`);

  // 第二次从 12 接着扫：13 上游不存在；14 带出库外老游戏 900 入库，901 拿不到被裁；15 已在库里。
  state.calls.length = 0;
  const second = await run();
  expect(second.characterScan).toMatchObject({
    from: 12,
    cursor: 15,
    checked: 2,
    added: 1,
    synced: 0,
    stopped: null,
  });
  expect(second.addedIds).toEqual([900]);
  expect(db.query("SELECT id FROM subjects WHERE id IN (900, 901)").all()).toEqual([{ id: 900 }]);
  expect(state.calls).not.toContain(`${BASE}/v0/characters/15/subjects`);
  db.close();
});

test("角色已随第一部作品入库时仍重试其未处理的作品", async () => {
  const db = makeDb();
  db.query("INSERT INTO characters VALUES (12,1,'前沿','','?','[]','',0,0)").run();
  new CharacterIdScan(db).save(10);
  const { fetcher, state } = makeScanFetcher({
    ...oldWorkPayloads(50),
    ...oldWorkPayloads(51),
    [`${BASE}/v0/characters/11/subjects`]: [{ id: 50 }, { id: 51 }],
    [`${BASE}/v0/subjects/50/characters`]: [{ id: 11, relation: "主角" }],
    [`${BASE}/v0/subjects/51/characters`]: [{ id: 11, relation: "配角" }],
    [`${BASE}/v0/characters/11`]: { id: 11, name: "新角色" },
  });
  state.statuses[`${BASE}/v0/subjects/51/characters`] = [500];
  const run = () => discoverNewSubjects({ db, base: BASE, fetcher, pauseMs: 0, retryDelaysMs: [] });
  const first = await run();
  expect(first.addedIds).toEqual([50]);
  expect(first.characterScan?.cursor).toBe(10);
  expect(db.query("SELECT id FROM characters WHERE id=11").get()).toEqual({ id: 11 });
  const retry = await run();
  expect(retry.addedIds).toEqual([51]);
  expect(retry.characterScan?.cursor).toBe(12);
  db.close();
});
