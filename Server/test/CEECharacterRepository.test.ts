import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { rm } from "node:fs/promises";
import { CEECharacterRepository } from "../src/infrastructure/CEECharacterRepository";
import { runCEEDataCommand } from "../src/application/CEEDataCommands";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { createCEECharacterFixture } from "./CEECharacterFixtures";
import type { CEEDataOptions } from "../src/infrastructure/CEEData";
import { BangumiSearchIndex } from "../src/infrastructure/BangumiSearchIndex";
import { EnrichmentStore } from "../src/infrastructure/EnrichmentStore";
import {
  deriveCEECharacter,
  selectCEEExtraTags,
} from "../src/infrastructure/CEECharacterDerivation";
import { recordSubjectAccess } from "../src/infrastructure/cee/CEESubjectAccess";
import {
  ensureCharacterRelations,
  refreshCharacterWorks,
} from "../src/infrastructure/updater/CharacterRelations";
import type { FetchJson } from "../src/infrastructure/SubjectRelations";
import { subjectColumnsFromApi } from "../src/infrastructure/BangumiApiTypes";
import { requestUrlText } from "./RequestFixtures";

const cleanup: Array<() => Promise<void>> = [];
const now = Date.UTC(2026, 0, 1);
const settings = () => ({
  ...createDefaultCEESettings(2026),
  startYear: 2010,
  endYear: 2026,
  topNSubjects: 1,
});
function create(options: Partial<CEEDataOptions> = {}) {
  const fixture = createCEECharacterFixture();
  const repository = new CEECharacterRepository({
    ...fixture,
    now: () => now,
    fetcher: async () => {
      throw new Error("普通查询不得访问上游");
    },
    ...options,
  });
  cleanup.push(async () => {
    await repository.close();
    await rm(fixture.directory, { recursive: true, force: true });
  });
  return { ...fixture, repository };
}
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

describe("CEE 本地角色资料", () => {
  test("锦标赛人气区间在作品名额和角色名额截断后筛选，含端点且空池不放宽", async () => {
    const { repository } = create();
    const scope = {
      ...settings(),
      startYear: 2020,
      endYear: 2020,
      mainCharacterOnly: false,
      characterNum: 2,
    };
    const draw = (min: number | null, max: number | null, extra = {}) =>
      repository.chooseRandomCharacter({ ...scope, ...extra }, () => 0, { min, max });
    expect(await draw(203, 203)).toMatchObject({ id: 2, popularity: 203 });
    expect((await draw(108, null)).id).toBe(2);
    expect((await draw(null, 107)).id).toBe(1);
    expect((await draw(null, null)).id).toBe(1);
    await expect(draw(108, null, { characterNum: 1 })).rejects.toMatchObject({
      code: "CEE_NO_CHARACTER",
    });
    await expect(draw(108, null, { mainCharacterOnly: true })).rejects.toMatchObject({
      code: "CEE_NO_CHARACTER",
    });
    await expect(draw(null, 5)).rejects.toMatchObject({ code: "CEE_NO_CHARACTER" });
    expect((await draw(null, 5, { topNSubjects: 2 })).id).toBe(5);
    expect((await draw(55, 55, { addedSubjects: [11] })).id).toBe(3);
    expect((await draw(31, 31, { endYear: 2023, useSubjectPerYear: true })).id).toBe(6);
    expect((await repository.chooseRandomCharacter(scope, () => 0)).id).toBe(1);
  });

  test("锦标赛抽题和答题用同一份人气，零值补充有效，过期资料回退到主库", async () => {
    const { repository, enrichmentPath, dbPath } = create();
    using cache = new Database(enrichmentPath);
    cache
      .query("INSERT INTO cee_character_enrichment VALUES (1,1,?,?)")
      .run('{"popularity":0}', now);
    const draw = (max: number) =>
      repository.chooseRandomCharacter(settings(), () => 0, { min: null, max });
    expect(await draw(0)).toMatchObject({ id: 1, popularity: 0 });
    using db = new Database(dbPath);
    db.exec(
      "CREATE TABLE IF NOT EXISTS cee_profile_versions(character_id INTEGER PRIMARY KEY, checked_at INTEGER)"
    );
    db.query("INSERT INTO cee_profile_versions(character_id, checked_at) VALUES (1, ?)").run(
      now + 1
    );
    await expect(draw(0)).rejects.toMatchObject({ code: "CEE_NO_CHARACTER" });
    expect(await draw(107)).toMatchObject({ id: 1, popularity: 107 });
  });

  test("作品选人返回全部有效主配角，合并目标保留原顺序，旧号和客串不入列", async () => {
    const { repository, dbPath } = create({ readonly: true });
    using db = new Database(dbPath);
    ensureCharacterRelations(db);
    db.transaction(() => {
      // 旧号在首位。新号排在第七十一位，去掉旧号后应当留在第七十位。
      db.run(
        "UPDATE character_subject_relations SET relation_order=0 WHERE subject_id=10 AND character_id=1"
      );
      db.run(
        "UPDATE character_subject_relations SET relation_order=70 WHERE subject_id=10 AND character_id=2"
      );
      for (let i = 1; i <= 803; i++) {
        if (i === 70) continue;
        db.run("INSERT INTO characters VALUES (?,1,?,'','?','[]','',0,0)", [100 + i, `配角${i}`]);
        db.run("INSERT INTO character_subject_relations VALUES (?,10,2,?)", [100 + i, i]);
      }
      db.run("INSERT INTO character_subject_relations VALUES (3,10,3,69)");
      db.run("INSERT INTO cee_appearance_reviews VALUES (1,10,'redirect',2,0,1)");
    })();
    const { results } = await runCEEDataCommand(repository, "cee.subject.characters", {
      subjectId: 10,
    });
    const ids = results.map((row) => row.id);
    expect(ids).toHaveLength(803);
    expect(ids).not.toContain(1);
    expect(ids).not.toContain(3);
    expect(ids.slice(68, 71)).toEqual([169, 2, 171]);
    expect(ids.at(-1)).toBe(903);
    expect(await repository.getSubjectCharacters(10, 2)).toEqual(results.slice(0, 2));
    expect(await repository.getSubjectCharacters(10, 300)).toEqual(results.slice(0, 300));
  });

  test("已打开的只读片同步排除合并旧号，搜索、代表作、主配角抽题和判定使用同一口径", async () => {
    const { repository, dbPath } = create({ readonly: true });
    using db = new Database(dbPath);
    const pool = {
      ...settings(),
      mainCharacterOnly: false,
      characterNum: 6,
      topNSubjects: 0,
      addedSubjects: [10],
    };
    const ids = async () => (await repository.getSubjectCharacters(10)).map((x) => x.id);
    const guess = async () => (await repository.chooseRandomCharacter(pool, () => 0.99)).id;
    expect(await guess()).toBe(2);
    expect(await ids()).toEqual([1, 2]);
    expect((await repository.searchCharacters("LL"))[0]?.work).toBe("动画作品");
    const frozen = await repository.getCharacter(2, settings());
    ensureCharacterRelations(db);
    const get: FetchJson = async <T>(path: string) =>
      (path === "/v0/characters/2/subjects"
        ? null
        : path === "/v0/characters/1/subjects"
          ? [{ id: 10, staff: "主角", type: 2 }]
          : [{ id: 1, relation: "主角" }]) as T | null;
    const tick = (at: number) =>
      refreshCharacterWorks(
        db,
        get,
        2,
        () => {},
        at,
        async () => ({ id: 1, name: "Makise" })
      );
    expect(await tick(0)).toBe("confirm");
    expect(await ids()).toEqual([1, 2]);
    expect(await tick(300_000)).toBe("ok");
    expect(await ids()).toEqual([1]);
    expect(await guess()).toBe(1);
    for (const q of ["", "LL", "2", "鲁路修", "Lelouch", "002"])
      expect((await repository.searchCharacters(q)).map((x) => x.id)).not.toContain(2);
    await expect(repository.getRawCharacter(2)).rejects.toMatchObject({
      code: "CEE_CHARACTER_NOT_FOUND",
    });
    expect(frozen.appearances.map((x) => x.id)).toEqual([10]);
    expect((await repository.getRawCharacter(1)).characterTags).toEqual(["蓝发", "眼镜"]);
    expect(db.query("SELECT COUNT(*) FROM characters WHERE id=2").values()).toEqual([[1]]);
    await refreshCharacterWorks(
      db,
      async <T>() => [{ id: 10, type: 2, staff: "配角" }] as T,
      2,
      () => {},
      600_000
    );
    expect(await ids()).toEqual([1, 2]);
    expect(await guess()).toBe(2);
    expect((await repository.searchCharacters("鲁路修"))[0]?.work).toBe("动画作品");
  });

  test("单部作品分时确认缺席后仍能搜索角色，代表作和反馈不再引用空名册", async () => {
    const { repository, dbPath } = create();
    using db = new Database(dbPath);
    ensureCharacterRelations(db);
    const tick = (at: number) =>
      refreshCharacterWorks(
        db,
        async <T>(p: string) => (p.endsWith("/subjects") ? [] : [{ id: 1, relation: "主角" }]) as T,
        2,
        () => {},
        at
      );
    await tick(0);
    await tick(300_000);
    const [result] = await repository.searchCharacters("LL");
    expect(result?.id).toBe(2);
    expect(result).not.toHaveProperty("work");
    expect((await repository.getCharacter(2, settings())).appearances).toEqual([]);
    expect((await repository.getSubjectCharacters(10)).map((x) => x.id)).toEqual([1]);
  });

  test("主片核对同时更新全文检索，已打开的只读片不再使用过时补全", async () => {
    const { repository, dbPath, directory } = create();
    const enrichmentPath = directory + "/reader.sqlite";
    const reader = new CEECharacterRepository({
      dbPath,
      readonly: true,
      enrichmentPath,
      now: () => now,
    });
    try {
      using cache = new Database(enrichmentPath);
      cache
        .query("INSERT INTO cee_character_enrichment VALUES (1,1,?,?)")
        .run(JSON.stringify({ name: "Outdated", gender: "male" }), now - 1);
      expect((await reader.getRawCharacter(1)).gender).toBe("male");
      const profile = { id: 1, name: "Revised", gender: null, stat: { collects: 31, comments: 5 } };
      expect(await repository.acceptCharacterProfile(1, profile)).toBe(true);
      expect(await repository.acceptCharacterProfile(1, profile)).toBe(false);
      expect(await reader.getRawCharacter(1)).toMatchObject({
        name: "Revised",
        gender: "?",
        popularity: 36,
      });
      expect(await reader.searchCharacters("Revised")).toHaveLength(1);
      expect(await reader.searchCharacters("Outdated")).toHaveLength(0);
      expect(await reader.searchCharacters("Makise")).toHaveLength(0);
      cache.query("UPDATE cee_character_enrichment SET fetched_at=? WHERE id=1").run(now + 1);
      expect((await reader.getRawCharacter(1)).gender).toBe("male");
    } finally {
      await reader.close();
    }
  });
  test("完整 API 明确未知的性别优先于归档推测，字段省略或编号错位不覆盖资料", async () => {
    const { repository } = create();
    const before = await repository.getCharacter(1, settings());
    await repository.acceptCharacterProfile(1, { id: 1, name: "Makise", gender: null });
    expect((await repository.getCharacter(1, settings())).gender).toBe("?");
    expect(before.gender).toBe("female");
    await repository.acceptCharacterProfile(1, { id: 1, name: "Makise", gender: "male" });
    await repository.acceptCharacterProfile(1, { id: 1, name: "Makise" });
    await expect(
      repository.acceptCharacterProfile(1, { id: 2, name: "别的角色", gender: null })
    ).rejects.toThrow();
    expect((await repository.getCharacter(1, settings())).gender).toBe("male");
  });
  test("锁定后从公开查询、抽题与反馈移除，保留分类优先级，恢复后原连接也能读到", async () => {
    const { repository, dbPath } = create({ readonly: true });
    using db = new Database(dbPath);
    expect((await repository.getSubjects([10]))[0]?.id).toBe(10);
    recordSubjectAccess(db, 10, "locked");
    expect(await repository.getSubjects([10])).toEqual([]);
    expect(await repository.getSubjectCharacters(10)).toEqual([]);
    expect(await repository.resolveSubjectImage(10)).toBeUndefined();
    expect((await repository.searchSubjects("10")).map((item) => item.id)).not.toContain(10);
    expect((await repository.getCharacter(2, settings())).appearances).toEqual([]);
    expect((await repository.getCharacter(1, settings())).subjectTags).toEqual([]);
    const onlyLocked = { ...settings(), startYear: 2000, endYear: 2000, addedSubjects: [10] };
    await expect(repository.chooseRandomCharacter(onlyLocked, () => 0)).rejects.toBeDefined();
    recordSubjectAccess(db, 10, null);
    expect((await repository.getCharacter(2, settings())).appearances[0]?.id).toBe(10);
  });

  test("同票按接口顺序，重复票累加，锁定或闲角不产生作品词，没有主配角也没有声优", async () => {
    const { repository } = create();
    const raw = await repository.getRawCharacter(1);
    const columns = subjectColumnsFromApi({
      tags: [
        { name: "中文", count: 1 },
        { name: "86", count: 3 },
        { name: "中文", count: 2 },
      ],
    });
    const item = { ...raw.appearances[0]!, rawTags: columns.rawTags, tagOrder: columns.tagNames };
    const character = { ...raw, appearances: [item] };
    expect(deriveCEECharacter(character, settings(), now).subjectTags).toEqual(["中文", "86"]);
    const locked = deriveCEECharacter(
      { ...raw, appearances: [{ ...item, locked: true }] },
      settings(),
      now
    );
    expect(locked.subjectTags).toEqual([]);
    expect(locked.voiceActors).toEqual(["声優甲"]);
    const guest = deriveCEECharacter(
      { ...raw, id: 17529, appearances: [{ ...item, relationType: 4 }] },
      settings(),
      now
    );
    expect(guest.subjectTags).toEqual([]);
    expect(guest.voiceActors).toEqual([]);
    expect(guest.metaTags).toEqual([]);
    const unavailable = deriveCEECharacter(
      { ...raw, appearances: [], principalTypes: [2] },
      settings(),
      now
    );
    expect(unavailable.voiceActors).toEqual(["声優甲"]);
  });
  test("整表重建标签：替换旧内容，失败时整体回滚", async () => {
    const { repository, dbPath } = create();
    const read = () => {
      const db = new Database(dbPath, { readonly: true });
      try {
        return db
          .query("SELECT character_id, position, tag FROM character_tags ORDER BY 1,2")
          .all();
      } finally {
        db.close();
      }
    };
    await repository.replaceAllTags([
      [1, ["蓝发", "眼镜"]],
      [2, ["主角"]],
    ]);
    expect(read()).toEqual([
      { character_id: 1, position: 0, tag: "蓝发" },
      { character_id: 1, position: 1, tag: "眼镜" },
      { character_id: 2, position: 0, tag: "主角" },
    ]);
    // 中途抛错（标签含非法值）：清空与已灌入的部分都要回滚，旧内容原样保留。
    await expect(
      repository.replaceAllTags([
        [3, ["新"]],
        [4, [Symbol("坏") as unknown as string]],
      ])
    ).rejects.toThrow();
    expect(read()).toHaveLength(3);
  });

  test("作品封面用数据集里存的那张，列表直接带上，单取也不回源", async () => {
    const { repository, dbPath } = create({ imageBase: "https://img.example.com" });
    const fixture = new Database(dbPath);
    fixture.run("UPDATE subjects SET image = ? WHERE id = 10", [
      "https://lain.bgm.tv/pic/cover/l/ab/cd/10_x.jpg",
    ]);
    fixture.close();
    const cover = "https://img.example.com/r/200/pic/cover/l/ab/cd/10_x.jpg";
    expect(await repository.resolveSubjectImage(10)).toBe(cover);
    const listed = await repository.searchSubjects("动画作品");
    expect(listed.find((subject) => subject.id === 10)?.imageUrl).toBe(cover);
  });

  test("额外游戏作品保留独立判定关系和外部标签，不混入动画数量及标签池", async () => {
    const { repository, dbPath } = create();
    const fixture = new Database(dbPath);
    fixture
      .query("INSERT INTO subjects VALUES (?,4,?,?,?,0,?,?,9,500,500,'')")
      .run(284157, "Genshin", "原神", "2020-09-28", "{}", "[]");
    fixture.query("INSERT INTO character_subject_relations VALUES (?,284157,1,0)").run(1);
    fixture.query("INSERT INTO character_extra_tags VALUES (1,284157,0,0,?,?)").run("属性", "风");
    fixture
      .query("INSERT INTO character_extra_tags VALUES (1,284157,1,0,?,?)")
      .run("武器", "单手剑");
    fixture.close();
    const view = await repository.getCharacter(1, settings());
    expect(view.appearances.map((item) => item.id)).toEqual([10]);
    expect(view.comparisonAppearances.map((item) => item.id)).toEqual([10, 284157]);
    expect(view.highestRating).toBe(8);
    expect(view.earliestAppearance).toBe(2020);
    expect(view.extraTags).toEqual([
      { section: "属性", tags: ["风"] },
      { section: "武器", tags: ["单手剑"] },
    ]);
    expect(view.subjectTags).not.toContain("风");
    expect((await repository.getRawCharacter(1)).extraTagsBySubject[284157]).toEqual(
      view.extraTags
    );
    view.extraTags[0].tags.push("篡改");
    expect((await repository.getCharacter(1, settings())).extraTags[0].tags).toEqual(["风"]);
    const game = await repository.getCharacter(1, { ...settings(), metaTags: ["游戏"] });
    expect(game.comparisonAppearances.filter((item) => item.id === 284157)).toHaveLength(1);
  });

  test("外部标签按首个支持作品选取，不越过无标签作品也不泄漏原始引用", () => {
    const available = { 284157: [{ section: "属性", tags: ["风"] }] };
    expect(
      selectCEEExtraTags(
        [
          { id: 109378, name: "", nameCn: "" },
          { id: 284157, name: "", nameCn: "" },
        ],
        available
      )
    ).toEqual([]);
    const chosen = selectCEEExtraTags([{ id: 284157, name: "", nameCn: "" }], available);
    chosen[0].tags.push("变化");
    expect(available[284157][0].tags).toEqual(["风"]);
  });

  test("角色搜索从公开主配角关系批量挑代表作，同热度按编号，缺中文名用原名", async () => {
    const { repository, dbPath } = create();
    const db = new Database(dbPath);
    try {
      recordSubjectAccess(db, 14, "locked");
      db.run("UPDATE subjects SET name='Original',name_cn='  ' WHERE id=10");
      db.run("UPDATE subjects SET name_cn='游戏译名',heat=1000 WHERE id=11");
      db.run("UPDATE subjects SET name_cn='',name='' WHERE id=18");
      const found = await repository.searchCharacters("");
      expect(found.find(({ id }) => id === 1)?.work).toBe("Original");
      expect(found.find(({ id }) => id === 2)?.work).toBe("Original");
      expect(found.find(({ id }) => id === 3)?.work).toBe("游戏译名");
      expect(found.find(({ id }) => id === 5)).not.toHaveProperty("work");
      recordSubjectAccess(db, 10, "missing");
      expect((await repository.searchCharacters("Christina"))[0]?.work).toBe("游戏译名");
      expect((await repository.searchCharacters("LL"))[0]).not.toHaveProperty("work");
      expect((await repository.searchCharacters("3"))[0]?.work).toBe("游戏译名");
      expect((await repository.getSubjectCharacters(11))[0]).not.toHaveProperty("work");
    } finally {
      db.close();
    }
  });

  test("有主配角作品优先展示，没有时才用公开客串，检索出处不改变游戏登场", async () => {
    const { repository, dbPath } = create();
    const db = new Database(dbPath);
    try {
      db.run(
        "INSERT INTO character_subject_relations VALUES (5,10,3,0),(5,11,4,0),(5,15,3,0),(5,14,0,0)"
      );
      const work = async () =>
        (await repository.searchCharacters("5")).find((r) => r.id === 5)?.work;
      expect(await work()).toBe("冷门作品");
      recordSubjectAccess(db, 18, "locked");
      expect(await work()).toBe("动画作品");
      recordSubjectAccess(db, 10, "missing");
      expect(await work()).toBe("游戏作品");
      expect((await repository.getSubjectCharacters(11)).some((row) => row.id === 5)).toBe(false);
      recordSubjectAccess(db, 11, "locked");
      expect(await work()).toBeUndefined();
    } finally {
      db.close();
    }
  });

  test("索引检索保留命中顺序，跳过失效编号，代表作与本地检索一致", async () => {
    const initialize = spyOn(BangumiSearchIndex.prototype, "initialize").mockResolvedValue(
      undefined
    );
    const search = spyOn(BangumiSearchIndex.prototype, "searchCharacters").mockResolvedValue({
      ids: [3, 9999, 2],
      estimatedTotalHits: 3,
    });
    try {
      const { repository, dbPath } = create({
        meilisearch: { client: { index: () => ({}) } as never },
      });
      expect(await repository.searchCharacters("主角")).toMatchObject([
        { id: 3, work: "游戏作品" },
        { id: 2, work: "动画作品" },
      ]);
      using db = new Database(dbPath);
      ensureCharacterRelations(db);
      db.run("INSERT INTO cee_appearance_reviews VALUES (2,10,'redirect',1,0,1)");
      expect((await repository.searchCharacters("主角")).map((x) => x.id)).toEqual([3]);
      search.mockResolvedValue({ ids: [], estimatedTotalHits: 0 });
      expect(await repository.searchCharacters("不存在")).toEqual([]);
    } finally {
      initialize.mockRestore();
      search.mockRestore();
    }
  });

  test("短中文、短别名和长别名均可检索，通配符作为普通字符且结果有界", async () => {
    const { repository } = create();
    expect((await repository.searchCharacters("牧濑")).map((row) => row.id)).toEqual([1]);
    expect((await repository.searchCharacters("LL")).map((row) => row.id)).toEqual([2]);
    expect((await repository.searchCharacters("Christina")).map((row) => row.id)).toEqual([1]);
    expect((await repository.searchCharacters("%")).map((row) => row.id)).toEqual([3]);
    expect((await repository.searchCharacters("_")).map((row) => row.id)).toEqual([3]);
    expect(await repository.searchCharacters('" OR " ')).toEqual([]);
    expect(await repository.searchCharacters("", 1)).toHaveLength(1);
    expect((await repository.searchCharacters("3"))[0].nameCn).toBe("游戏主角");
  });

  test("搜索书籍、游戏和三次元口径不局限动画，按作品关联顺序取主配角", async () => {
    const { repository } = create();
    const subjects = await repository.searchSubjects("作品");
    expect(subjects.map((row) => row.type)).toContain(4);
    expect(subjects.map((row) => row.type)).toContain(1);
    expect(subjects.map((row) => row.id)).not.toContain(15);
    expect((await repository.searchSubjects("作品", 20, [4])).map((row) => row.id)).toEqual([11]);
    expect((await repository.getSubjectCharacters(10)).map((row) => row.id)).toEqual([1, 2]);
    expect(await repository.getSubjectCharacters(15)).toEqual([]);
  });

  test("按编号取作品名保持输入顺序，跳过受限、缺失与重复编号", async () => {
    const { repository } = create();
    expect((await repository.getSubjects([11, 999, 10, 15, 11])).map((row) => row.id)).toEqual([
      11, 10,
    ]);
    expect(await repository.getSubjects([])).toEqual([]);
  });

  test("只读本地关系、角色标签和声优，剔除受限/未来/无年份作品再累积标签", async () => {
    const { repository } = create();
    const view = await repository.getCharacter(1, settings());
    expect(view.appearances.map((row) => row.id)).toEqual([10]);
    expect(view.subjectTags).toEqual(["校园", "漫画改", "青春"]);
    expect(view.characterTags).toEqual(["蓝发", "眼镜"]);
    expect(view.voiceActors).toEqual(["声優甲"]);
    expect(view.popularity).toBe(107);
    expect(view.highestRating).toBe(8);
    expect(view.earliestAppearance).toBe(2020);
    expect(view.subjectTags).not.toContain("未上映");
    await expect(repository.getCharacter(999, settings())).rejects.toMatchObject({
      code: "CEE_CHARACTER_NOT_FOUND",
    });
  });

  test("房间类别改变会重新推导登场与标签，缺指定类别时回退全部已有关系", async () => {
    const { repository } = create();
    const game = await repository.getCharacter(1, { ...settings(), metaTags: ["游戏"] });
    expect(game.appearances.map((row) => row.id)).toEqual([11]);
    expect(game.subjectTags).toEqual(["冒险", "游戏改"]);
    const all = await repository.getCharacter(1, { ...settings(), metaTags: ["全部"] });
    expect(all.appearances.map((row) => row.id)).toEqual([11, 10, 12]);
    expect(all.earliestAppearance).toBe(2019);
    const music = await repository.getCharacter(4, { ...settings(), metaTags: ["书籍"] });
    expect(music.appearances.map((row) => row.id)).toEqual([13]);
    expect(music.subjectTags).toEqual(["音乐"]);
  });

  test("Galgame 抽到跨媒体角色时，登场、年份、评分和标签都取游戏", async () => {
    const { repository } = create();
    const game = {
      ...settings(),
      startYear: 2021,
      endYear: 2021,
      useSubjectPerYear: true,
      metaTags: ["Galgame", "", ""],
      mainCharacterOnly: false,
    };
    // 作品 11 的第二位候选也在动画 10 和书籍 12 登场。
    const rolls = [0, 0, 0, 0.99];
    const answer = await repository.chooseRandomCharacter(game, () => rolls.shift()!);
    expect(answer.id).toBe(1);
    expect(answer.appearances.map((item) => item.id)).toEqual([11]);
    expect(answer).toMatchObject({
      earliestAppearance: 2021,
      latestAppearance: 2021,
      highestRating: 9,
      subjectTags: ["冒险", "游戏改"],
    });
    expect(await repository.getCharacter(1, game)).toEqual(answer);
  });

  test("热度先选作品再按主配角规则选角色，额外作品和年榜独立生效", async () => {
    const { repository } = create();
    expect((await repository.chooseRandomCharacter(settings(), () => 0)).id).toBe(1);
    let values = [0, 0.99];
    expect(
      (
        await repository.chooseRandomCharacter(
          { ...settings(), mainCharacterOnly: false, characterNum: 2 },
          () => values.shift()!
        )
      ).id
    ).toBe(2);
    values = [0.99, 0];
    expect(
      (
        await repository.chooseRandomCharacter({ ...settings(), addedSubjects: [11] }, () =>
          values.shift()!
        )
      ).id
    ).toBe(3);
    expect(
      (await repository.chooseRandomCharacter({ ...settings(), metaTags: ["Galgame"] }, () => 0)).id
    ).toBe(3);
    expect(
      (
        await repository.chooseRandomCharacter(
          { ...settings(), startYear: 2020, endYear: 2020, useSubjectPerYear: true },
          () => 0
        )
      ).id
    ).toBe(1);
    await expect(
      repository.chooseRandomCharacter({ ...settings(), startYear: 2199, endYear: 2199 }, () => 0)
    ).rejects.toMatchObject({ code: "CEE_NO_SUBJECT" });
    await expect(
      repository.chooseRandomCharacter({ ...settings(), metaTags: ["不存在的筛选"] }, () => 0)
    ).rejects.toMatchObject({ code: "CEE_NO_SUBJECT" });
  });

  test("总榜和年榜都先截取前 N，榜首无主角时不拿榜外作品补位", async () => {
    const { repository, dbPath } = create();
    const db = new Database(dbPath);
    try {
      // 2020 年热度顺序为 17（仅配角）、10、18。
      db.exec(`UPDATE subjects SET date='2020-02-01',heat=2000 WHERE id=17;
        INSERT INTO character_subject_relations VALUES (2,17,2,0)`);
    } finally {
      db.close();
    }
    for (const useSubjectPerYear of [false, true]) {
      const scope = { ...settings(), startYear: 2020, endYear: 2020, useSubjectPerYear };
      await expect(repository.chooseRandomCharacter(scope, () => 0)).rejects.toMatchObject({
        code: "CEE_NO_CHARACTER",
      });
      for (const roll of [0, 0.99]) {
        const answer = await repository.chooseRandomCharacter(
          { ...scope, topNSubjects: 2 },
          () => roll
        );
        expect(answer.id).toBe(1);
      }
      const supporting = await repository.chooseRandomCharacter(
        { ...scope, mainCharacterOnly: false, characterNum: 1 },
        () => 0
      );
      expect(supporting.id).toBe(2);
    }
  });

  test("年榜在有题年份间等概率，再在当年可用作品间等概率", async () => {
    const { repository } = create();
    const scope = {
      ...settings(),
      startYear: 2020,
      endYear: 2023,
      useSubjectPerYear: true,
      topNSubjects: 20,
    };
    // 2020 有两部，2021 没有动画，2022 唯一的动画无角色，2023 有一部、三位主角。
    // 穷举等宽随机区间：首次四选一，余下最多三选一或二选一，选作品最多二选一。
    const groups = [[1], [5], [6, 7, 8]];
    const counts = [0, 0, 0];
    for (let first = 0; first < 4; first++) {
      for (let second = 0; second < 6; second++) {
        for (const third of [0.25, 0.75]) {
          for (const fourth of [0.25, 0.75]) {
            const rolls = [(first + 0.5) / 4, 0, (second + 0.5) / 6, third, fourth, 0];
            const answer = await repository.chooseRandomCharacter(scope, () => rolls.shift()!);
            const group = groups.findIndex((ids) => ids.includes(answer.id));
            expect(group).toBeGreaterThanOrEqual(0);
            counts[group]++;
          }
        }
      }
    }
    expect(counts).toEqual([24, 24, 48]);
  });

  test("无效追加作品不阻断原榜，原榜全空时只允许显式追加的可用作品", async () => {
    const { repository } = create();
    for (const useSubjectPerYear of [false, true]) {
      const scope = {
        ...settings(),
        startYear: 2020,
        endYear: 2022,
        useSubjectPerYear,
        addedSubjects: [15, 999, 17],
      };
      expect((await repository.chooseRandomCharacter(scope, () => 0.99)).id).toBe(1);
      const empty = { ...scope, startYear: 2021 };
      await expect(repository.chooseRandomCharacter(empty, () => 0)).rejects.toMatchObject({
        code: "CEE_NO_CHARACTER",
      });
      const withGame = { ...empty, addedSubjects: [17, 11] };
      expect((await repository.chooseRandomCharacter(withGame, () => 0)).id).toBe(3);
    }
  });

  test("年份全在将来时仍从显式追加作品里抽题，不放宽年份也不绕过可用性检查", async () => {
    const { repository } = create();
    for (const useSubjectPerYear of [false, true]) {
      const scope = { ...settings(), startYear: 2027, endYear: 2028, useSubjectPerYear };
      const choose = (addedSubjects: number[], roll = 0) =>
        repository.chooseRandomCharacter({ ...scope, addedSubjects }, () => roll);
      await expect(choose([])).rejects.toMatchObject({ code: "CEE_NO_SUBJECT" });
      await expect(choose([15, 999])).rejects.toMatchObject({ code: "CEE_SUBJECT_NOT_FOUND" });
      await expect(choose([17])).rejects.toMatchObject({ code: "CEE_NO_CHARACTER" });
      expect((await choose([17, 11, 10, 15])).id).toBe(3);
      expect((await choose([17, 11, 10, 15], 0.99)).id).toBe(1);
      await expect(
        repository.chooseRandomCharacter({ ...scope, endYear: 2026, addedSubjects: [11] })
      ).rejects.toMatchObject({ code: "CEE_NO_SUBJECT" });
    }
  });

  test("本地不可用、主角超限和没有作品保留不同错误，仍有合格作品时继续出题", async () => {
    const { repository, dbPath } = create();
    const db = new Database(dbPath);
    try {
      db.exec(`WITH RECURSIVE ids(n) AS (VALUES (100) UNION ALL SELECT n+1 FROM ids WHERE n<2100)
        INSERT INTO characters SELECT n,1,'角色','角色','?','[]','',0,0 FROM ids;
        INSERT INTO character_subject_relations SELECT id,17,1,id FROM characters WHERE id>=100;
        UPDATE subjects SET heat=2000 WHERE id=17`);
    } finally {
      db.close();
    }
    const scope = { ...settings(), startYear: 2022, endYear: 2023 };
    await expect(repository.chooseRandomCharacter(scope)).rejects.toMatchObject({
      code: "CEE_SUBJECT_TOO_LARGE",
    });
    const playable = { ...scope, topNSubjects: 2 };
    expect((await repository.chooseRandomCharacter(playable, () => 0)).id).toBe(6);
    expect(
      (await repository.listRankedCandidates(playable)).map((row) => row.character.id)
    ).toEqual([6, 7, 8]);
    const empty = { ...scope, startYear: 2021, endYear: 2021 };
    await expect(repository.chooseRandomCharacter(empty)).rejects.toMatchObject({
      code: "CEE_NO_SUBJECT",
    });
    await expect(
      repository.chooseRandomCharacter({ ...empty, addedSubjects: [999, 15] })
    ).rejects.toMatchObject({
      code: "CEE_SUBJECT_NOT_FOUND",
    });
  });

  test("未经协议校验的榜单和角色数量不能扩大查询范围", async () => {
    const { repository } = create();
    for (const override of [
      { topNSubjects: -1 },
      { topNSubjects: 1001 },
      { mainCharacterOnly: false, characterNum: -1 },
      { addedSubjects: Array<number>(501).fill(10) },
    ]) {
      await expect(
        repository.chooseRandomCharacter({ ...settings(), ...override })
      ).rejects.toMatchObject({
        code: "INVALID_SETTINGS",
      });
    }
  });

  test("目录只在显式导入时联网，完整分页落库后抽题且报告缺失作品", async () => {
    const requested: number[] = [];
    const { repository, dbPath, enrichmentPath } = create({
      apiBase: "https://bgm.invalid",
      fetcher: async (input) => {
        const offset = Number(new URL(requestUrlText(input)).searchParams.get("offset"));
        requested.push(offset);
        return Response.json({
          total: 4,
          data: offset === 0 ? [{ id: 17 }, { id: 11 }] : [{ id: 999 }, { id: 15 }],
        });
      },
    });
    const configuration = { ...settings(), useIndex: true, indexId: 8 };
    await expect(repository.chooseRandomCharacter(configuration)).rejects.toMatchObject({
      code: "CEE_DIRECTORY_NOT_IMPORTED",
    });
    expect(await repository.importDirectory(8)).toEqual({
      id: 8,
      subjectIds: [17, 11],
      missingSubjectIds: [999, 15],
      importedAt: now,
    });
    expect(requested).toEqual([0, 2]);
    expect((await repository.chooseRandomCharacter(configuration, () => 0)).id).toBe(3);
    await expect(
      repository.chooseRandomCharacter(configuration, () => 0, { min: 56, max: null })
    ).rejects.toMatchObject({ code: "CEE_NO_CHARACTER" });
    expect(
      (
        await repository.chooseRandomCharacter({ ...configuration, addedSubjects: [10] }, () => 0, {
          min: 107,
          max: 107,
        })
      ).id
    ).toBe(1);
    expect(
      (
        await repository.chooseRandomCharacter(
          { ...configuration, addedSubjects: [17] },
          () => 0.99
        )
      ).id
    ).toBe(3);
    const reopened = new CEECharacterRepository({ dbPath, enrichmentPath, now: () => now });
    try {
      expect((await reopened.chooseRandomCharacter(configuration, () => 0)).id).toBe(3);
    } finally {
      await reopened.close();
    }
  });

  test("头像请求合并并持久化白名单资料，旧快照不变、缺失字段不覆盖本地值", async () => {
    let calls = 0;
    const { repository, dbPath, enrichmentPath } = create({
      apiBase: "https://bgm.invalid",
      imageBase: "https://images.invalid",
      fetcher: async () => {
        calls++;
        return Response.json({
          name: "Updated",
          summary: "更新的简介",
          images: {
            large: "https://lain.bgm.tv/pic/crt/l/1.jpg?x=1#crop",
            grid: "https://lain.bgm.tv/pic/crt/g/1.jpg?x=1#crop",
          },
          infobox: [{ key: "别名", value: [{ k: "英文名", v: "NewAlias" }] }],
          stat: { collects: 500, comments: 2 },
        });
      },
    });
    const before = await repository.getCharacter(1, settings());
    const images = await Promise.all([
      repository.resolveCharacterImage(1),
      repository.resolveCharacterImage(1),
    ]);
    expect(calls).toBe(1);
    expect(images).toEqual([
      "https://images.invalid/r/400/pic/crt/l/1.jpg?x=1#crop",
      "https://images.invalid/r/400/pic/crt/l/1.jpg?x=1#crop",
    ]);
    // 一次回源写齐两档：随后按方格图再取，命中同一份缓存，不再打上游。
    expect(await repository.resolveCharacterImage(1, "grid")).toBe(
      "https://images.invalid/pic/crt/g/1.jpg?x=1#crop"
    );
    expect(calls).toBe(1);
    const after = await repository.getCharacter(1, settings());
    expect(before.name).toBe("Makise");
    expect(before.imageUrl).toBeUndefined();
    expect(before.popularity).toBe(107);
    expect(after.name).toBe("Updated");
    expect(after.popularity).toBe(502);
    expect(after.gender).toBe("female");
    expect(after.nameCn).toBe("牧濑红莉栖");
    expect((await repository.searchCharacters("NewAlias"))[0].id).toBe(1);
    const base = new Database(dbPath, { readonly: true });
    try {
      expect(base.query("SELECT name FROM characters WHERE id=1").get()).toEqual({
        name: "Makise",
      });
    } finally {
      base.close();
    }
    const reopened = new CEECharacterRepository({
      dbPath,
      enrichmentPath,
      imageBase: "https://other.invalid",
    });
    try {
      expect(await reopened.resolveCharacterImage(1)).toBe(
        "https://other.invalid/r/400/pic/crt/l/1.jpg?x=1#crop"
      );
    } finally {
      await reopened.close();
    }
  });

  describe("图片已经成批补好的角色", () => {
    /** 上游此刻的资料：入库之后才有人填上性别、译名，人气也涨了。 */
    const live = () =>
      Response.json({
        name: "Quiet hero",
        gender: "female",
        images: { large: "https://lain.bgm.tv/pic/crt/l/5.jpg" },
        infobox: [{ key: "简体中文名", value: "新译名" }],
        stat: { collects: 1500, comments: 200 },
      });
    const withPicture = (options: Partial<CEEDataOptions>) => {
      const created = create({ apiBase: "https://bgm.invalid", ...options });
      const store = new EnrichmentStore(created.enrichmentPath);
      store.merge("character", 5, { image: "https://lain.bgm.tv/pic/crt/l/5.jpg" }, now);
      store.close();
      return created.repository;
    };

    test("头一次用到时在后台补上资料，不让人等；补过就不再问", async () => {
      let calls = 0;
      let answer = (_: Response) => {};
      const repository = withPicture({
        fetcher: () => {
          calls++;
          return new Promise((resolve) => (answer = resolve));
        },
      });
      // 上游还没回，这次照样拿得到，用的是库里现有的。
      expect(await repository.getCharacter(5, settings())).toMatchObject({
        gender: "?",
        nameCn: "安静角色",
        popularity: 5,
      });
      await Bun.sleep(0);
      answer(live());
      await Bun.sleep(0);
      expect(await repository.getCharacter(5, settings())).toMatchObject({
        gender: "female",
        nameCn: "新译名",
        popularity: 1700,
      });
      expect((await repository.searchCharacters("新译名")).map(({ id }) => id)).toEqual([5]);
      expect(calls).toBe(1);
    });

    test("抽到的答案也补；一次只问一个，问不到不影响这一局，下次用到再问", async () => {
      const asked: string[] = [];
      const failures: string[] = [];
      const repository = withPicture({
        fetcher: async (input) => {
          asked.push(requestUrlText(input).split("/").at(-1)!);
          throw new Error("上游没有回应");
        },
        onBackgroundError: (message) => failures.push(message),
      });
      const only = { ...settings(), topNSubjects: 0, addedSubjects: [18] };
      expect((await repository.chooseRandomCharacter(only, () => 0)).id).toBe(5);
      await repository.getCharacter(1, settings());
      await Bun.sleep(0);
      expect(asked).toEqual(["5"]);
      expect(failures).toEqual(["角色资料补充失败"]);
      await repository.getCharacter(5, settings());
      await Bun.sleep(0);
      expect(asked).toEqual(["5", "5"]);
    });
  });

  test("目录回源失败保留上一完整快照，不污染已有本地资料", async () => {
    let failing = false;
    const { repository } = create({
      apiBase: "https://bgm.invalid",
      fetcher: async () => {
        if (failing) return new Response("失败", { status: 503 });
        return Response.json({ total: 1, data: [{ id: 11 }] });
      },
    });
    await repository.importDirectory(1);
    failing = true;
    await expect(repository.importDirectory(1)).rejects.toMatchObject({
      code: "CEE_IMPORT_FAILED",
    });
    expect(
      (
        await repository.chooseRandomCharacter(
          { ...settings(), useIndex: true, indexId: 1 },
          () => 0
        )
      ).id
    ).toBe(3);
    expect((await repository.getCharacter(1, settings())).name).toBe("Makise");
  });
});

test("角色搜索每个候选只读一次补充资料，冷热排序保留改名精确命中", async () => {
  for (const size of [20, 50]) {
    const { repository, dbPath } = create();
    const fixture = new Database(dbPath);
    try {
      const insert = fixture.query("INSERT INTO characters VALUES (?,1,?,?,'?','[]','',0,?)");
      fixture.transaction(() => {
        for (let index = 0; index < size; index++) {
          const name = `命中${index}`;
          insert.run(100 + index, name, name, index);
        }
      })();
    } finally {
      fixture.close();
    }
    const enrichment = (
      repository as unknown as {
        enrichment: {
          db: Database;
          readCharacter: (id: number) => unknown;
          readImage: (id: number) => unknown;
        };
      }
    ).enrichment;
    enrichment.db
      .query("INSERT INTO cee_character_enrichment VALUES (?,1,?,?)")
      .run(100, JSON.stringify({ name: "命", nameCn: "命" }), now);
    let reads = 0;
    const character = enrichment.readCharacter.bind(enrichment),
      image = enrichment.readImage.bind(enrichment);
    enrichment.readCharacter = (id) => {
      reads++;
      return character(id);
    };
    enrichment.readImage = (id) => {
      reads++;
      return image(id);
    };
    for (let pass = 0; pass < 2; pass++) {
      reads = 0;
      const results = await repository.searchCharacters("命", size);
      expect(results).toHaveLength(size);
      expect(results[0].id).toBe(100);
      expect(reads).toBe(size * 2);
      expect(results[1].id).toBe(100 + size - 1);
    }
  }
});

test("角色图请求只触发一次索引同步：图片命中的重复请求不再等待检索任务", async () => {
  const initialize = spyOn(BangumiSearchIndex.prototype, "initialize").mockResolvedValue(
    undefined as never
  );
  const update = spyOn(BangumiSearchIndex.prototype, "updateCharacter").mockResolvedValue(
    undefined as never
  );
  try {
    const { repository } = create({ meilisearch: { client: { index: () => ({}) } as never } });
    await repository.initialize();
    await repository.resolveCharacterImage(1);
    await repository.resolveCharacterImage(1);
    await repository.resolveCharacterImage(2);
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[0]?.[0]).toMatchObject({ id: 1 });
    expect(update.mock.calls[1]?.[0]).toMatchObject({ id: 2 });
  } finally {
    initialize.mockRestore();
    update.mockRestore();
  }
});

test("取图不等索引同步：检索任务卡住时图片照常返回，同步失败走后台出口且下次取图重试", async () => {
  const initialize = spyOn(BangumiSearchIndex.prototype, "initialize").mockResolvedValue(
    undefined as never
  );
  const update = spyOn(BangumiSearchIndex.prototype, "updateCharacter").mockImplementation(
    () => new Promise<never>(() => undefined)
  );
  const failures: string[] = [];
  try {
    const { repository } = create({
      meilisearch: { client: { index: () => ({}) } as never },
      onBackgroundError: (message) => failures.push(message),
    });
    await repository.initialize();
    // 检索任务永远不落定：取图仍然直接返回（夹具没有图源，结果为空；要等同步的话这里会挂到超时）。
    expect(await repository.resolveCharacterImage(1)).toBeUndefined();
    expect(update).toHaveBeenCalledTimes(1);

    update.mockImplementation(() => Promise.reject(new Error("检索服务不可用")));
    await repository.resolveCharacterImage(2);
    await new Promise((resolve) => setImmediate(resolve));
    expect(failures).toEqual(["角色检索索引同步失败"]);
    await repository.resolveCharacterImage(2);
    expect(update).toHaveBeenCalledTimes(3);
  } finally {
    initialize.mockRestore();
    update.mockRestore();
  }
});
