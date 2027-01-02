import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CEECharacterWorkerProvider } from "../src/infrastructure/CEECharacterWorkerProvider";
import { BangumiWorkerProvider } from "../src/infrastructure/BangumiWorkerProvider";
import { BangumiDataWorkerClient } from "../src/infrastructure/BangumiDataWorkerClient";
import { createBangumiData } from "../src/infrastructure/CreateBangumiData";
import * as sentry from "../src/infrastructure/Sentry";
import { createDefaultCEESettings } from "../src/shared/CEE";
import { createCEECharacterFixture } from "./CEECharacterFixtures";

// Windows Bun 1.3.14 的 rejects 匹配器会阻塞 Worker 的异步错误回包；先原生 await 再断言。
const rejectionOf = (request: Promise<unknown>) =>
  request.then(
    () => null,
    (error: unknown) => error
  );

/**
 * CEE 与猜歌共用同一个 Worker、**同一个数据集文件**（单库）。
 * 初始化仍分别容错：库缺失时两个门面各报自己的错误码，不互相顶替。
 */
const startCee = (dbPath: string) => {
  const client = new BangumiDataWorkerClient();
  const ready = client.init({ method: "init", dataset: { dbPath } });
  return { client, provider: new CEECharacterWorkerProvider(client, ready) };
};

test("图片查询在真实数据线程计时，主线程只发送有限维度的耗时指标", async () => {
  const fixture = createCEECharacterFixture();
  const enabled = spyOn(sentry, "isServerSentryEnabled").mockReturnValue(true);
  const metric = spyOn(sentry, "recordServerMetric").mockImplementation(() => {});
  const { client, cee } = createBangumiData({ dataset: { dbPath: fixture.dbPath } });
  try {
    expect(await cee.resolveSubjectImage(10)).toBeUndefined();
    expect(metric.mock.calls).toEqual([
      [
        "bakagame.cee.image_lookup.duration",
        expect.any(Number),
        { entity: "subject", source: "offline", outcome: "empty" },
      ],
    ]);
    expect(metric.mock.calls[0][1]).toBeGreaterThanOrEqual(0);
  } finally {
    enabled.mockRestore();
    metric.mockRestore();
    await client.close();
    await rm(fixture.directory, { recursive: true, force: true });
  }
}, 30_000);

test("真实数据线程对玩家返回完整名册，只对内部显式指定的范围截取", async () => {
  const fixture = createCEECharacterFixture();
  {
    using db = new Database(fixture.dbPath);
    db.exec(`
      WITH RECURSIVE ids(id) AS (VALUES (100) UNION ALL SELECT id+1 FROM ids WHERE id<400)
      INSERT INTO characters SELECT id,1,'配角'||id,'','?','[]','',0,0 FROM ids;
      INSERT INTO character_subject_relations SELECT id,10,2,id FROM characters WHERE id>=100;
    `);
  }
  const { client, provider } = startCee(fixture.dbPath);
  try {
    const all = await provider.getSubjectCharacters(10);
    expect(all).toHaveLength(303);
    expect(all.at(-1)?.id).toBe(400);
    expect(await provider.getSubjectCharacters(10, 50)).toEqual(all.slice(0, 50));
  } finally {
    await client.close();
    await rm(fixture.directory, { recursive: true, force: true });
  }
}, 30_000);

test("角色工作线程并发查询隔离对象且关闭后拒绝请求", async () => {
  const fixture = createCEECharacterFixture();
  const { client, provider } = startCee(fixture.dbPath);
  try {
    const settings = {
      ...createDefaultCEESettings(),
      startYear: 2020,
      endYear: 2020,
      topNSubjects: 1,
    };
    const [characters, subjects, selected] = await Promise.all([
      provider.searchCharacters("牧濑"),
      provider.searchSubjects("游戏"),
      provider.chooseRandomCharacter(settings, () => 0),
    ]);
    expect(characters.map((row) => row.id)).toEqual([1]);
    expect(subjects.map((row) => row.id)).toEqual([11]);
    expect(selected.id).toBe(1);
    const scope = { ...settings, mainCharacterOnly: false, characterNum: 2 };
    expect(
      await provider.chooseRandomCharacter(scope, () => 0, { min: 203, max: 203 })
    ).toMatchObject({ id: 2, popularity: 203 });
    expect(
      await rejectionOf(provider.chooseRandomCharacter(scope, () => 0, { min: null, max: 0 }))
    ).toMatchObject({ code: "CEE_NO_CHARACTER" });
    expect((await provider.chooseRandomCharacter(scope, () => 0)).id).toBe(1);
    // 连续跳过一百多个空年份，最后一年才有题，不能耗尽主线程提供的随机数。
    const sparse = { ...settings, startYear: 1900, useSubjectPerYear: true };
    expect((await provider.chooseRandomCharacter(sparse, () => 0)).id).toBe(1);
    expect(
      await rejectionOf(provider.chooseRandomCharacter({ ...sparse, endYear: 2019 }, () => 0))
    ).toMatchObject({ code: "CEE_NO_SUBJECT" });
    selected.characterTags.push("客户端修改");
    expect((await provider.getCharacter(1, settings)).characterTags).toEqual(["蓝发", "眼镜"]);
    expect((await provider.getRawCharacter(1)).aliases).toEqual(["助手", "Christina"]);
    expect((await provider.getSubjectCharacters(10)).map((row) => row.id)).toEqual([1, 2]);
    expect(await provider.resolveCharacterImage(1)).toBeUndefined();
    expect(await rejectionOf(provider.importDirectory(1))).toMatchObject({
      code: "CEE_IMPORT_UNAVAILABLE",
    });
    expect(await rejectionOf(provider.getCharacter(999, settings))).toMatchObject({
      code: "CEE_CHARACTER_NOT_FOUND",
    });
  } finally {
    await client.close();
    await rm(fixture.directory, { recursive: true, force: true });
  }
  expect(await rejectionOf(provider.searchCharacters("牧濑"))).toMatchObject({
    code: "BANGUMI_DATA_UNAVAILABLE",
  });
  // 真实 Worker 的一次 init 要同时建两条数据链路， bun test 里加载 TS Worker 另有转译开销。
}, 30_000);

test("缺失数据文件的初始化失败以业务错误返回，不产生未处理拒绝", async () => {
  const { client, provider } = startCee(join(tmpdir(), `missing-${crypto.randomUUID()}.sqlite`));
  expect(await rejectionOf(provider.searchCharacters("角色"))).toMatchObject({
    code: "CEE_DATA_UNAVAILABLE",
  });
  await client.close();
});

test("库缺失时两个门面各报自己的错误码，不互相顶替", async () => {
  const missing = join(tmpdir(), `missing-${crypto.randomUUID()}.sqlite`);
  const client = new BangumiDataWorkerClient();
  const ready = client.init({
    method: "init",
    dataset: { dbPath: missing },
  });
  const song = new BangumiWorkerProvider(client, ready);
  const cee = new CEECharacterWorkerProvider(client, ready);
  try {
    // 两侧初始化各自记错：猜歌报 BANGUMI_*、CEE 报 CEE_*，错误码不会串到对面。
    expect(await rejectionOf(song.searchSubjects("测试"))).toMatchObject({
      code: "BANGUMI_DATA_UNAVAILABLE",
    });
    expect(await rejectionOf(cee.searchCharacters("角色"))).toMatchObject({
      code: "CEE_DATA_UNAVAILABLE",
    });
  } finally {
    await client.close();
  }
}, 30_000);
