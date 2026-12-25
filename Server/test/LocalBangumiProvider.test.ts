import { describe, expect, test } from "bun:test";
import { LocalBangumiProvider } from "../src/infrastructure/LocalBangumiProvider";
import { SONG_SUBJECT_LIMIT_BOUNDS } from "../src/shared/SettingBounds";
import { requestUrlText } from "./RequestFixtures";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 造一个最小的数据集文件：provider 只要求文件可打开（猜歌与 CEE 共用同一个库）。 */
const createDatasetFiles = () => {
  const dbPath = join(tmpdir(), `bangumi-test-${crypto.randomUUID()}.sqlite`);
  new Database(dbPath).close();
  return { dbPath };
};

const removeFiles = async (...paths: string[]) => {
  for (const path of paths)
    try {
      await Bun.file(path).delete();
    } catch {
      /* 临时库文件本就可能不存在或已被回收：清理尽力而为，不影响断言 */
    }
};

describe("LocalBangumiProvider 全文检索的查询转义", () => {
  const titles: Array<[number, string, string]> = [
    [1, "Re:Zero kara Hajimeru Isekai Seikatsu", "Re：从零开始的异世界生活"],
    [2, "K-ON!", "轻音少女"],
    [3, "Fate/stay night", "命运之夜"],
    [4, "Steins;Gate", "命运石之门"],
    [5, "(abc) NOT AND test", "括号关键字"],
  ];
  const createProvider = () => {
    const path = join(tmpdir(), `bangumi-fts-${crypto.randomUUID()}.sqlite`);
    const db = new Database(path);
    db.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    db.run(
      "CREATE VIRTUAL TABLE subject_search USING fts5(name, name_cn, content='subjects', content_rowid='id', tokenize='trigram')"
    );
    for (const [id, name, nameCn] of titles) {
      db.query(
        "INSERT INTO subjects VALUES (?,2,?,?,'','','2020-01-01',0,'[]','[]',8,10,100,'')"
      ).run(id, name, nameCn);
      db.query("INSERT INTO subject_search(rowid,name,name_cn) VALUES (?,?,?)").run(
        id,
        name,
        nameCn
      );
    }
    db.close();
    return { path, provider: new LocalBangumiProvider({ dbPath: path }) };
  };

  test("含语法字符的合法标题不抛错，并能按字面命中", async () => {
    const { provider } = createProvider();
    try {
      const idsOf = async (keyword: string) =>
        (await provider.searchSubjects(keyword, 10)).map((row) => row.id);
      expect(await idsOf("Re:Zero")).toEqual(["1"]);
      expect(await idsOf("K-ON")).toEqual(["2"]);
      expect(await idsOf("Fate/stay")).toEqual(["3"]);
      expect(await idsOf("Steins;Gate")).toEqual(["4"]);
      expect(await idsOf("(abc)")).toEqual(["5"]);
    } finally {
      provider.close();
    }
  });

  test.each([
    "a-b",
    "-minus",
    "(abc",
    "abc)",
    "NOT",
    "abc AND",
    "OR abc",
    '"quoted',
    'say "hi" now',
    "*star",
    "col:val",
    "NEAR(a b)",
    "it's here",
    "^caret",
    "a:b:c:d",
  ])("任意输入 %p 都不抛 SQL 错误", async (keyword) => {
    const { provider } = createProvider();
    try {
      await expect(provider.searchSubjects(keyword, 10)).resolves.toBeArray();
    } finally {
      provider.close();
    }
  });

  test("不足三个字符的关键词（三元分词索引无法检索）回退到字面前缀匹配", async () => {
    const { provider } = createProvider();
    try {
      expect((await provider.searchSubjects("轻音", 10)).map((row) => row.id)).toEqual(["2"]);
      expect((await provider.searchSubjects("K-", 10)).map((row) => row.id)).toEqual(["2"]);
      // `%` 与 `_` 是 LIKE 的通配符，必须按字面处理。
      expect(await provider.searchSubjects("%", 10)).toEqual([]);
    } finally {
      provider.close();
    }
  });
});

describe("LocalBangumiProvider", () => {
  test("searches and loads local records", async () => {
    const songPath = join(tmpdir(), `bangumi-test-${crypto.randomUUID()}.sqlite`);
    const characterPath = join(tmpdir(), `bangumi-character-test-${crypto.randomUUID()}.sqlite`);
    const songDb = new Database(songPath);
    songDb.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    songDb.run(
      "CREATE TABLE subject_music_relations (subject_id INTEGER, music_id INTEGER, relation_type INTEGER, relation_order INTEGER, title TEXT, artist TEXT, kind TEXT)"
    );
    songDb.run(
      "CREATE VIRTUAL TABLE subject_search USING fts5(name, name_cn, content='subjects', content_rowid='id', tokenize='trigram')"
    );
    songDb.run(
      "INSERT INTO subjects VALUES (1,2,'Test','测试中心','','简介','2020-01-01',0,'[\"动作\"]','[]',8.5,10,100,'')"
    );
    songDb.run("INSERT INTO subject_search(rowid,name,name_cn) VALUES (1,'Test','测试中心')");
    songDb.run("INSERT INTO subject_music_relations VALUES (1,2,0,0,'主题曲','歌手','opening')");
    songDb.run("INSERT INTO subjects (id, type, name) VALUES (2, 3, '曲目原名')");
    songDb.run("ALTER TABLE subjects ADD COLUMN aliases TEXT");
    songDb.run("UPDATE subjects SET aliases = ? WHERE id=1", [JSON.stringify(["作品别名"])]);
    songDb.close();
    new Database(characterPath).close();
    const provider = new LocalBangumiProvider({ dbPath: songPath, readonly: true });
    const rows = await provider.searchSubjects("测试中", 5);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].id).toMatch(/^\d+$/);
    expect(rows[0].imageUrl).toBeUndefined();
    const detail = await provider.getSubject(rows[0].id);
    expect(detail.musicTracks).toHaveLength(1);
    expect(detail.musicTracks[0]).toMatchObject({ title: "主题曲", originalTitle: "曲目原名" });
    expect(detail.aliases).toEqual(["作品别名"]);
    // 后台首次核对关联后，已经打开的读取端也能拿到补上的音乐原名。
    const refreshDb = new Database(songPath);
    refreshDb.run(
      "CREATE TABLE music_original_titles (music_id INTEGER PRIMARY KEY, title TEXT NOT NULL)"
    );
    refreshDb.run("INSERT INTO music_original_titles VALUES (2,'更新后的原名')");
    expect(
      refreshDb.query("SELECT name FROM sqlite_master WHERE name='relations_music_subject'").get()
    ).toBeNull();
    refreshDb.run(
      "INSERT INTO subjects(id,type,name,name_cn,nsfw) VALUES (3,2,'Movie','剧场版',0),(4,2,'Hidden','隐藏作品',1)"
    );
    refreshDb.run(
      "INSERT INTO subject_music_relations VALUES (3,2,0,0,'主题曲','歌手','opening'),(4,2,0,0,'主题曲','歌手','opening')"
    );
    refreshDb.run("INSERT INTO subjects(id,type,name,nsfw) VALUES (1443,2,'クロスゲーム',0)");
    refreshDb.run(
      "INSERT INTO subject_music_relations VALUES (1443,8905,3003,1,'虹','コブクロ','opening')"
    );
    refreshDb.close();
    // 旧基线没有反向索引。只读端不建索引、不扫全表，可写端启动后已打开的读取端也能反查。
    expect((await provider.getSubject("1")).musicTracks[0]).not.toHaveProperty("sharedWith");
    for (let i = 0; i < 2; i++) {
      const writer = new LocalBangumiProvider({ dbPath: songPath });
      writer.close();
    }
    expect((await provider.getSubject("1443")).musicTracks).toMatchObject([
      { title: "虹", kind: "opening", recordings: [{ title: "Summer rain" }] },
    ]);
    expect((await provider.getSubject("1")).musicTracks).toEqual([
      { ...detail.musicTracks[0], originalTitle: "更新后的原名", sharedWith: ["Movie", "剧场版"] },
    ]);
    provider.close();
    for (const path of [songPath, characterPath])
      try {
        await Bun.file(path).delete();
      } catch {
        /* 临时库文件本就可能不存在或已被回收：清理尽力而为，不影响断言 */
      }
  });

  test("loads a valid image URL from the Bangumi API", async () => {
    const songPath = join(tmpdir(), `bangumi-image-${crypto.randomUUID()}.sqlite`);
    const characterPath = join(tmpdir(), `bangumi-image-character-${crypto.randomUUID()}.sqlite`);
    const songDb = new Database(songPath);
    songDb.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    songDb.run(
      "CREATE TABLE subject_music_relations (subject_id INTEGER, music_id INTEGER, relation_type INTEGER, relation_order INTEGER, title TEXT, artist TEXT, kind TEXT)"
    );
    songDb.run(
      "INSERT INTO subjects VALUES (8,2,'Test','测试','','','2020-01-01',0,'[]','[]',0,0,0,'')"
    );
    songDb.close();
    new Database(characterPath).close();
    const fetcher = async () =>
      new Response(
        JSON.stringify({ images: { large: "https://lain.bgm.tv/pic/cover/l/aa/bb/8_test.jpg" } }),
        { status: 200 }
      );
    const provider = new LocalBangumiProvider({
      dbPath: songPath,
      imageBase: "https://img.example",
      apiBase: "https://api.example",
      fetcher,
    });
    const detail = await provider.getSubject("8", { waitForImage: true });
    // 对外 URL = 镜像前缀 + 缓存档位路径（作品 /r/200/），与自建图床逐字对齐。
    expect(detail.imageUrl).toBe("https://img.example/r/200/pic/cover/l/aa/bb/8_test.jpg");
    provider.close();
    for (const path of [songPath, characterPath])
      try {
        await Bun.file(path).delete();
      } catch {
        /* 临时库文件本就可能不存在或已被回收：清理尽力而为，不影响断言 */
      }
  });

  test("剔除版权署名与负 music_id 占位行，只保留真实曲目", async () => {
    // 复刻生产数据集：负 music_id 是版权署名合成占位行（实测 7762 条），
    // 被标成 opening 而排在真实曲目之前，会被拿去网易云搜歌并误配无关歌曲。
    const songPath = join(tmpdir(), `bangumi-credits-${crypto.randomUUID()}.sqlite`);
    const characterPath = join(tmpdir(), `bangumi-credits-char-${crypto.randomUUID()}.sqlite`);
    const songDb = new Database(songPath);
    songDb.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    songDb.run(
      "CREATE TABLE subject_music_relations (subject_id INTEGER, music_id INTEGER, relation_type INTEGER, relation_order INTEGER, title TEXT, artist TEXT, kind TEXT)"
    );
    songDb.run(
      "INSERT INTO subjects VALUES (428735,2,'BanG Dream! It''s MyGO!!!!!','','','','2023-06-29',0,'[]','[]',0,0,0,'')"
    );
    // 负 id 版权伪条目（必须剔除）
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (428735,-4287350001,0,0,'©BanG Dream! Project',NULL,'opening')"
    );
    // 正 id 但标题为版权署名的（文本规则兜底，必须剔除）
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (428735,999999,0,1,'©SUNRISE',NULL,'opening')"
    );
    // 真实曲目（必须保留，且不能被误杀）
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (428735,437672,3003,0,'壱雫空',NULL,'ending')"
    );
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (428735,449998,3005,0,'迷跡波',NULL,'character')"
    );
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (428735,500001,3005,0,'unconditional L♡VE',NULL,'character')"
    );
    songDb.close();
    new Database(characterPath).close();

    const provider = new LocalBangumiProvider({ dbPath: songPath });
    const detail = await provider.getSubject("428735");
    const titles = detail.musicTracks.map((track) => track.title);

    expect(titles).toContain("壱雫空");
    expect(titles).toContain("迷跡波");
    // 带美术字符的正常曲名不得被误杀
    expect(titles).toContain("unconditional L♡VE");
    // 版权伪条目一概不得进入曲目池
    expect(titles.some((title) => title.includes("©"))).toBe(false);

    provider.close();
    for (const path of [songPath, characterPath])
      try {
        await Bun.file(path).delete();
      } catch {
        /* 临时库文件本就可能不存在或已被回收：清理尽力而为，不影响断言 */
      }
  });

  test("关联类型码映射不得错位：片头曲 / 片尾曲 / 插入歌 / 角色歌 / 原声带 / 特典CD", async () => {
    // 复刻真实数据集；旧映射把 3002~3005 整体错位一格，实测会把片头曲标成 ED、
    // 角色歌标成 OP，按曲目类型筛选时选中完全错误的曲目。
    const songPath = join(tmpdir(), `bangumi-kind-${crypto.randomUUID()}.sqlite`);
    const characterPath = join(tmpdir(), `bangumi-kind-char-${crypto.randomUUID()}.sqlite`);
    const songDb = new Database(songPath);
    songDb.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    songDb.run(
      "CREATE TABLE subject_music_relations (subject_id INTEGER, music_id INTEGER, relation_type INTEGER, relation_order INTEGER, title TEXT, artist TEXT, kind TEXT)"
    );
    songDb.run(
      "INSERT INTO subjects VALUES (245665,2,'鬼滅の刃','鬼灭之刃','','','2019-04-06',0,'[]','[]',0,0,0,'')"
    );
    // kind 列写的是构建期的粗分类（3001 一律 theme），接口侧不再采信它 ——
    // 类型由关系码 + 条目名在读取时现算，这里故意留着旧值以防回归。
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437001,3003,0,'紅蓮華',NULL,'ending')"
    );
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437002,3004,0,'from the edge',NULL,'insert')"
    );
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437003,3005,0,'竈門炭治郎のうた',NULL,'character')"
    );
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437004,3002,0,'キャラクターソング Vol.1',NULL,'opening')"
    );
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437005,3001,0,'鬼滅の刃 オリジナルサウンドトラック',NULL,'theme')"
    );
    // 未映射的关系码（3099 其他）沿用文本兜底分类
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437006,3099,0,'鬼滅の刃 Remix Collection',NULL,'remix')"
    );
    // 3001 是「主题歌」桶：Bangumi 把特典 CD / 广播剧 CD 一并挂在这里，条目名必须能
    // 把它们从主题曲里分出来，否则玩家看到的「主题曲」会变成大杂烩。
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437007,3001,0,'鬼滅の刃 第3巻 特典CD',NULL,'theme')"
    );
    songDb.run(
      "INSERT INTO subject_music_relations VALUES (245665,437008,3007,0,'鬼滅の刃 ドラマCD 第一話',NULL,'theme')"
    );
    songDb.close();
    new Database(characterPath).close();

    const provider = new LocalBangumiProvider({ dbPath: songPath });
    const detail = await provider.getSubject("245665");
    const kinds = Object.fromEntries(detail.musicTracks.map((track) => [track.title, track.kind]));

    expect(kinds["紅蓮華"]).toBe("opening");
    expect(kinds["from the edge"]).toBe("ending");
    expect(kinds["竈門炭治郎のうた"]).toBe("insert");
    expect(kinds["キャラクターソング Vol.1"]).toBe("character");
    // 关系码 3001 只说明「主题歌桶」，条目名写着原声带的必须在读取时就细化为 OST ——
    // 全库 18117 条 theme 里 5215 条是原声带、636 条是特典 CD，一律标主题曲就是误标。
    expect(kinds["鬼滅の刃 オリジナルサウンドトラック"]).toBe("ost");
    expect(kinds["鬼滅の刃 第3巻 特典CD"]).toBe("special");
    expect(kinds["鬼滅の刃 ドラマCD 第一話"]).toBe("drama");
    // 未映射的关系码仍走文本兜底分类
    expect(kinds["鬼滅の刃 Remix Collection"]).toBe("remix");
    provider.close();
    for (const path of [songPath, characterPath])
      try {
        await Bun.file(path).delete();
      } catch {
        /* 临时库文件本就可能不存在或已被回收：清理尽力而为，不影响断言 */
      }
  });
});

describe("LocalBangumiProvider · Bangumi API 回填缓存", () => {
  test("角色立绘走 /v0/characters/{id} 并经镜像重写", async () => {
    const { dbPath: songPath } = createDatasetFiles();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    const requested: string[] = [];
    const fetcher = async (input: RequestInfo | URL) => {
      requested.push(requestUrlText(input));
      return new Response(
        JSON.stringify({
          images: { large: "https://lain.bgm.tv/pic/crt/l/aa/bb/12393_crt_x.jpg" },
        }),
        { status: 200 }
      );
    };
    const provider = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      imageBase: "https://mirror.example",
      apiBase: "https://api.example",
      fetcher,
    });
    expect(await provider.resolveCharacterImage(12393)).toBe(
      "https://mirror.example/r/400/pic/crt/l/aa/bb/12393_crt_x.jpg"
    );
    expect(requested).toEqual(["https://api.example/v0/characters/12393"]);
    // 非法 id 不得回源
    expect(await provider.resolveCharacterImage(0)).toBeUndefined();
    expect(await provider.resolveCharacterImage(-1)).toBeUndefined();
    expect(await provider.resolveCharacterImage(1.5)).toBeUndefined();
    expect(requested.length).toBe(1);
    provider.close();
    await removeFiles(songPath, enrichmentPath);
  });

  test("回填缓存与 CEE 共用同一张表：猜歌写封面时不抹掉 CEE 已落的缩略图地址", async () => {
    const { dbPath: songPath } = createDatasetFiles();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    const fetcher = async () =>
      new Response(
        JSON.stringify({
          images: { large: "https://lain.bgm.tv/pic/crt/l/aa/bb/12393_crt_x.jpg" },
        }),
        { status: 200 }
      );
    const provider = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      imageBase: "https://mirror.example",
      apiBase: "https://api.example",
      fetcher,
    });
    // CEE 先落了缩略图（还没有大图）。
    const seeded = new Database(enrichmentPath);
    seeded
      .query("INSERT INTO enrichment VALUES ('character', 12393, ?, 0)")
      .run(JSON.stringify({ grid: "https://lain.bgm.tv/pic/crt/g/aa/bb/12393_crt_x.jpg" }));
    seeded.close();

    await provider.resolveCharacterImage(12393);
    const check = new Database(enrichmentPath, { readonly: true });
    const payload = JSON.parse(
      (
        check
          .query("SELECT payload FROM enrichment WHERE entity='character' AND id=12393")
          .get() as {
          payload: string;
        }
      ).payload
    ) as Record<string, string>;
    check.close();
    // 整体覆盖会让 grid 消失，CEE 列表缩略图随后退成大图。
    expect(payload.image).toContain("12393_crt_x.jpg");
    expect(payload.grid).toContain("/pic/crt/g/");
    provider.close();
    await removeFiles(songPath, enrichmentPath);
  });

  test("回填缓存落盘：重启后不再回源", async () => {
    const { dbPath: songPath } = createDatasetFiles();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response(
        JSON.stringify({
          images: { large: "https://lain.bgm.tv/pic/crt/l/aa/bb/12393_crt_x.jpg" },
        }),
        { status: 200 }
      );
    };
    const first = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      apiBase: "https://api.example",
      fetcher,
    });
    expect(await first.resolveCharacterImage(12393)).toBe(
      "https://lain.bgm.tv/r/400/pic/crt/l/aa/bb/12393_crt_x.jpg"
    );
    expect(calls).toBe(1);
    // 进程内第二次走内存缓存，同样不回源
    await first.resolveCharacterImage(12393);
    expect(calls).toBe(1);
    first.close();

    const second = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      apiBase: "https://api.example",
      fetcher,
    });
    expect(await second.resolveCharacterImage(12393)).toBe(
      "https://lain.bgm.tv/r/400/pic/crt/l/aa/bb/12393_crt_x.jpg"
    );
    expect(calls).toBe(1);
    second.close();
    await removeFiles(songPath, enrichmentPath);
  });

  test("缓存的是上游原始 URL：换镜像地址后无需重新回源", async () => {
    const { dbPath: songPath } = createDatasetFiles();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    const first = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      apiBase: "https://api.example",
      fetcher: async () =>
        new Response(
          JSON.stringify({
            images: { large: "https://lain.bgm.tv/pic/crt/l/aa/bb/12393_crt_x.jpg" },
          }),
          { status: 200 }
        ),
    });
    expect(await first.resolveCharacterImage(12393)).toBe(
      "https://lain.bgm.tv/r/400/pic/crt/l/aa/bb/12393_crt_x.jpg"
    );
    first.close();

    let calls = 0;
    const second = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      imageBase: "https://mirror.example",
      apiBase: "https://api.example",
      fetcher: async () => {
        calls++;
        throw new Error("换了镜像不该再回源");
      },
    });
    expect(await second.resolveCharacterImage(12393)).toBe(
      "https://mirror.example/r/400/pic/crt/l/aa/bb/12393_crt_x.jpg"
    );
    expect(calls).toBe(0);
    second.close();
    await removeFiles(songPath, enrichmentPath);
  });

  test("回源失败只做短期负缓存，绝不写进回填缓存", async () => {
    const { dbPath: songPath } = createDatasetFiles();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    let calls = 0;
    const flaky = async () => {
      calls++;
      if (calls === 1) throw new Error("上游瞬时故障");
      return new Response(
        JSON.stringify({
          images: { large: "https://lain.bgm.tv/pic/crt/l/aa/bb/12393_crt_x.jpg" },
        }),
        { status: 200 }
      );
    };
    const first = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      apiBase: "https://api.example",
      fetcher: flaky,
    });
    expect(await first.resolveCharacterImage(12393)).toBeUndefined();
    // 进程内紧接着重试命中负缓存，不再打上游
    expect(await first.resolveCharacterImage(12393)).toBeUndefined();
    expect(calls).toBe(1);
    first.close();

    // 关键断言：失败没有落盘。新进程必须重新回源并能拿到图片——
    // 历史实现把失败永久缓存，一次瞬时超时会让该条目再也拿不到图片。
    const second = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      apiBase: "https://api.example",
      fetcher: flaky,
    });
    expect(await second.resolveCharacterImage(12393)).toBe(
      "https://lain.bgm.tv/r/400/pic/crt/l/aa/bb/12393_crt_x.jpg"
    );
    expect(calls).toBe(2);
    second.close();
    await removeFiles(songPath, enrichmentPath);
  });

  test("上游返回非 2xx 或缺图时不写缓存，恢复后可正常取到", async () => {
    const { dbPath: songPath } = createDatasetFiles();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    const provider = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      apiBase: "https://api.example",
      fetcher: async () => new Response("boom", { status: 500 }),
    });
    expect(await provider.resolveCharacterImage(12393)).toBeUndefined();
    provider.close();

    const cache = new Database(enrichmentPath, { readonly: true });
    const rows = cache.query("SELECT count(*) AS n FROM enrichment").get() as { n: number };
    expect(rows.n).toBe(0);
    cache.close();
    await removeFiles(songPath, enrichmentPath);
  });
});

describe("LocalBangumiProvider · 图片接口与候选选取", () => {
  test("resolveSubjectImage：数据集里有就直接用，没有才回源，非法输入不回源", async () => {
    const { dbPath: songPath } = createDatasetFiles();
    const dataset = new Database(songPath);
    dataset.run("CREATE TABLE subjects (id INTEGER PRIMARY KEY, image TEXT)");
    dataset.run("INSERT INTO subjects VALUES (7, ?), (8, ?)", [
      "https://lain.bgm.tv/pic/cover/l/aa/bb/7_x.jpg",
      "",
    ]);
    dataset.close();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    const requested: string[] = [];
    const fetcher = async (input: RequestInfo | URL) => {
      requested.push(requestUrlText(input));
      return new Response(
        JSON.stringify({ images: { large: "https://lain.bgm.tv/pic/cover/l/aa/bb/8_x.jpg" } }),
        { status: 200 }
      );
    };
    const provider = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      imageBase: "https://mirror.example",
      apiBase: "https://api.example",
      fetcher,
    });
    expect(await provider.resolveSubjectImage("7")).toBe(
      "https://mirror.example/r/200/pic/cover/l/aa/bb/7_x.jpg"
    );
    expect(requested).toEqual([]);
    expect(await provider.resolveSubjectImage("8")).toBe(
      "https://mirror.example/r/200/pic/cover/l/aa/bb/8_x.jpg"
    );
    expect(requested).toEqual(["https://api.example/v0/subjects/8"]);
    // 非法 id 不得回源
    expect(await provider.resolveSubjectImage("abc")).toBeUndefined();
    expect(await provider.resolveSubjectImage("0")).toBeUndefined();
    expect(await provider.resolveSubjectImage("-2")).toBeUndefined();
    expect(requested.length).toBe(1);
    provider.close();
    await removeFiles(songPath, enrichmentPath);
  });

  test("已回填的封面直接带进搜索结果，列表查询绝不回源", async () => {
    const songPath = join(tmpdir(), `bangumi-persist-${crypto.randomUUID()}.sqlite`);
    const characterPath = join(tmpdir(), `bangumi-persist-char-${crypto.randomUUID()}.sqlite`);
    const songDb = new Database(songPath);
    songDb.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    songDb.run(
      "CREATE TABLE subject_music_relations (subject_id INTEGER, music_id INTEGER, relation_type INTEGER, relation_order INTEGER, title TEXT, artist TEXT, kind TEXT)"
    );
    songDb.run(
      "CREATE VIRTUAL TABLE subject_search USING fts5(name, name_cn, content='subjects', content_rowid='id', tokenize='trigram')"
    );
    songDb.run(
      "INSERT INTO subjects VALUES (1,2,'Test','测试中心','','','2020-01-01',0,'[]','[]',8.5,10,100,'')"
    );
    songDb.run("INSERT INTO subject_search(rowid,name,name_cn) VALUES (1,'Test','测试中心')");
    songDb.close();
    new Database(characterPath).close();
    const enrichmentPath = join(tmpdir(), `bangumi-enrich-${crypto.randomUUID()}.sqlite`);
    let fetcherCalls = 0;
    const provider = new LocalBangumiProvider({
      dbPath: songPath,
      enrichmentPath,
      imageBase: "https://mirror.example",
      fetcher: async () => {
        fetcherCalls++;
        throw new Error("列表查询不得回源");
      },
    });
    // 先写入一张已回填的封面缓存，再走搜索：结果应直接带上，且不触发任何回源。
    const cache = new Database(enrichmentPath);
    cache
      .query("INSERT INTO enrichment (entity, id, payload, fetched_at) VALUES (?,?,?,?)")
      .run(
        "subject",
        1,
        JSON.stringify({ image: "https://lain.bgm.tv/pic/cover/l/aa/bb/1_x.jpg" }),
        Date.now()
      );
    cache.close();
    const rows = await provider.searchSubjects("测试中", 5);
    expect(rows[0].imageUrl).toBe("https://mirror.example/r/200/pic/cover/l/aa/bb/1_x.jpg");
    expect(fetcherCalls).toBe(0);
    provider.close();
    await removeFiles(songPath, characterPath, enrichmentPath);
  });

  test("无关键词的热度榜按请求条数取满，超过 50 部也不截断，最多一千部", async () => {
    const songPath = join(tmpdir(), `bangumi-top-${crypto.randomUUID()}.sqlite`);
    const songDb = new Database(songPath);
    songDb.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    songDb.run(
      "CREATE TABLE subject_music_relations (subject_id INTEGER, music_id INTEGER, relation_type INTEGER, relation_order INTEGER, title TEXT, artist TEXT, kind TEXT)"
    );
    const insert = songDb.prepare(
      "INSERT INTO subjects VALUES (?,2,?,?,'','','2020-01-01',0,'[]','[]',8.0,?,?,'')"
    );
    // 1200 部，热度随 id 递增：热度榜第一是 id 1200。
    songDb.transaction(() => {
      for (let id = 1; id <= 1200; id += 1) insert.run(id, `Anime ${id}`, `番剧${id}`, id, id);
    })();
    songDb.close();

    const provider = new LocalBangumiProvider({ dbPath: songPath });
    const top = await provider.searchSubjects("", 300);
    expect(top).toHaveLength(300);
    expect(top[0].id).toBe("1200");
    expect(top.at(-1)!.id).toBe("901");
    expect(await provider.searchSubjects("", 5_000)).toHaveLength(SONG_SUBJECT_LIMIT_BOUNDS.max);
    provider.close();
    await removeFiles(songPath);
  });
});

describe("LocalBangumiProvider · 取条目不等封面回源", () => {
  const COVER = "https://lain.bgm.tv/pic/cover/l/aa/bb/8_test.jpg";
  const createSubjectDb = () => {
    const dbPath = join(tmpdir(), `bangumi-cover-${crypto.randomUUID()}.sqlite`);
    const db = new Database(dbPath);
    db.run(
      "CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT, infobox TEXT, summary TEXT, date TEXT, nsfw INTEGER, tags TEXT, meta_tags TEXT, score REAL, rank INTEGER, heat INTEGER, image TEXT)"
    );
    db.run(
      "CREATE TABLE subject_music_relations (subject_id INTEGER, music_id INTEGER, relation_type INTEGER, relation_order INTEGER, title TEXT, artist TEXT, kind TEXT)"
    );
    db.run(
      "INSERT INTO subjects VALUES (8,2,'Test','测试','','','2020-01-01',0,'[]','[]',0,0,0,'')"
    );
    db.close();
    return dbPath;
  };
  /** 可手动放行的上游：用来证明「判定不等回源」与「并发只回源一次」。 */
  const gatedFetcher = () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fetcher = async () => {
      calls += 1;
      await gate;
      return new Response(JSON.stringify({ images: { large: COVER } }), { status: 200 });
    };
    return { fetcher, release: () => release(), calls: () => calls };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  for (const persisted of [true, false]) {
    test(`默认不等封面：上游挂起时照样返回，补取完成后下一次读取就有封面（${persisted ? "有" : "无"}回填缓存）`, async () => {
      const dbPath = createSubjectDb();
      const enrichmentPath = join(tmpdir(), `bangumi-cover-e-${crypto.randomUUID()}.sqlite`);
      const upstream = gatedFetcher();
      const provider = new LocalBangumiProvider({
        dbPath,
        enrichmentPath: persisted ? enrichmentPath : undefined,
        imageBase: "https://img.example",
        apiBase: "https://api.example",
        fetcher: upstream.fetcher,
      });
      const first = await provider.getSubject("8");
      expect(first.imageUrl).toBeUndefined();
      expect(first.name).toBe("Test");
      upstream.release();
      await settle();
      const second = await provider.getSubject("8");
      expect(second.imageUrl).toBe("https://img.example/r/200/pic/cover/l/aa/bb/8_test.jpg");
      expect(upstream.calls()).toBe(1);
      provider.close();
      await removeFiles(dbPath, enrichmentPath);
    });
  }

  test("同一条目并发取两次只回源一次，等封面与不等封面共用同一次回源", async () => {
    const dbPath = createSubjectDb();
    const upstream = gatedFetcher();
    const provider = new LocalBangumiProvider({
      dbPath,
      imageBase: "https://img.example",
      apiBase: "https://api.example",
      fetcher: upstream.fetcher,
    });
    const quick = provider.getSubject("8");
    const patient = provider.getSubject("8", { waitForImage: true });
    const another = provider.getSubject("8");
    await quick;
    await another;
    await settle();
    upstream.release();
    const waited = await patient;
    expect(waited.imageUrl).toBe("https://img.example/r/200/pic/cover/l/aa/bb/8_test.jpg");
    expect(upstream.calls()).toBe(1);
    provider.close();
    await removeFiles(dbPath);
  });

  test("后台补取失败不产生未处理的拒绝，也不让取条目本身失败", async () => {
    const dbPath = createSubjectDb();
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    const provider = new LocalBangumiProvider({
      dbPath,
      imageBase: "https://img.example",
      apiBase: "https://api.example",
      fetcher: async () => {
        throw new Error("上游不可达");
      },
    });
    const detail = await provider.getSubject("8");
    expect(detail.imageUrl).toBeUndefined();
    await settle();
    expect(rejections).toEqual([]);
    process.off("unhandledRejection", onRejection);
    provider.close();
    await removeFiles(dbPath);
  });
});
