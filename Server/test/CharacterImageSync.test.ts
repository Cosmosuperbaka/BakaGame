import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import type { ApiCharacter } from "../src/infrastructure/BangumiApiTypes";
import { CEEEnrichment } from "../src/infrastructure/CEEEnrichment";
import { EnrichmentStore } from "../src/infrastructure/EnrichmentStore";
import { CharacterImageSync } from "../src/infrastructure/updater/CharacterImageSync";
import { UpdaterReport } from "../src/infrastructure/updater/UpdaterReport";
import { requestUrlText } from "./RequestFixtures";
import { fakeFetch } from "./support/Fetch";

const HOUR = 60 * 60 * 1_000;
const MONTH = 30 * 24 * HOUR;
const large = (id: number, version = 1) => `https://lain.bgm.tv/pic/crt/l/${id}_${version}.jpg`;
const grid = (id: number) => `https://lain.bgm.tv/pic/crt/g/${id}.jpg`;
const row = (id: number, version = 1): ApiCharacter => ({
  id,
  images: { large: large(id, version), grid: grid(id) },
});

/** 作品编号就是热度；每部作品各有一个同号的角色。`answers` 没列出的作品一律请求失败。 */
function setup(
  subjectIds: number[],
  answers: Record<number, ApiCharacter[] | null>,
  roundLimit?: number
) {
  const db = new Database(":memory:");
  db.run("CREATE TABLE subjects (id INTEGER PRIMARY KEY, heat INTEGER NOT NULL)");
  db.run("CREATE TABLE character_subject_relations (character_id INTEGER, subject_id INTEGER)");
  for (const id of subjectIds) {
    db.run("INSERT INTO subjects VALUES (?,?)", [id, id]);
    db.run("INSERT INTO character_subject_relations VALUES (?,?)", [id, id]);
  }
  const store = new EnrichmentStore();
  const clock = { now: 1_800_000_000_000 };
  const asked: number[] = [];
  const logs: string[] = [];
  const report = new UpdaterReport(() => clock.now, {
    info: (message) => logs.push(message),
    warn: (message) => logs.push(message),
  });
  const sync = new CharacterImageSync({
    db,
    store,
    report,
    roundLimit,
    now: () => clock.now,
    getJson: async <T>(path: string) => {
      const id = Number(/^\/v0\/subjects\/(\d+)\/characters$/u.exec(path)?.[1]);
      asked.push(id);
      const answer = answers[id];
      if (answer === undefined) throw new Error("HTTP 502");
      return answer as T | null;
    },
  });
  return {
    db,
    store,
    clock,
    asked,
    answers,
    run: async (isPaused = () => false) => {
      asked.length = 0;
      await sync.run(isPaused);
      return [...asked];
    },
    summary: () => {
      logs.length = 0;
      report.flush();
      return logs.join();
    },
  };
}

describe("成批补齐角色图片地址", () => {
  test("热门作品先问，一部一个请求；问过的隔一个月才重问，换过的图跟着更新", async () => {
    const h = setup([1, 2, 3], { 1: [row(1)], 2: [row(2), row(20)], 3: null });
    h.db.run("INSERT INTO subjects VALUES (9, 9)");
    // 9 号作品没有角色，不必去问。
    expect(await h.run()).toEqual([3, 2, 1]);
    expect(h.store.read("character", 20)).toEqual({ image: large(20), grid: grid(20) });
    expect(h.summary()).toContain("角色图片地址 3");

    h.clock.now += MONTH - HOUR;
    expect(await h.run()).toEqual([]);
    h.answers[1] = [row(1, 2)];
    h.clock.now += HOUR;
    expect(await h.run()).toEqual([3, 2, 1]);
    expect(h.store.read("character", 1)).toEqual({ image: large(1, 2), grid: grid(1) });
  });

  test("没有图的角色记成问过了：取图时不再回源，满一个月才再问", async () => {
    const blank = { large: "", grid: null };
    const h = setup([1], { 1: [{ id: 1, images: blank }, { id: 2, images: null }, row(3)] });
    await h.run();
    const requested: string[] = [];
    const enrichment = new CEEEnrichment({
      dbPath: ":memory:",
      apiBase: "https://api.invalid",
      enrichment: h.store,
      now: () => h.clock.now,
      fetcher: fakeFetch(async (input) => {
        requested.push(requestUrlText(input));
        return Response.json({ images: { large: large(2) } });
      }),
    });
    expect(await enrichment.resolveCharacterImage(1)).toBeUndefined();
    expect(await enrichment.resolveCharacterImage(2, "grid")).toBeUndefined();
    expect(await enrichment.resolveCharacterImage(3, "grid")).toBe(grid(3));
    expect(requested).toEqual([]);
    h.clock.now += MONTH;
    expect(await enrichment.resolveCharacterImage(2)).toBe(large(2));
    expect(requested).toHaveLength(1);
  });

  test("一部没问到不挡别的，隔一小时再问；这回没有图也不抹掉早先存的", async () => {
    // 一轮只问一部：没问到的要是还排在最前面，后面的就永远轮不到。
    const h = setup([1, 2], { 1: [row(1)] }, 1);
    expect(await h.run()).toEqual([2]);
    expect(await h.run()).toEqual([1]);
    expect(await h.run()).toEqual([]);
    expect(h.store.read("character", 1)).toBeDefined();
    expect(h.summary()).toMatch(/角色图片地址没问到 1；样本：作品 2 的角色图：HTTP 502/u);
    h.answers[2] = [{ id: 1, images: null }];
    h.clock.now += HOUR - 1;
    expect(await h.run()).toEqual([]);
    h.clock.now += 1;
    expect(await h.run()).toEqual([2]);
    expect(h.store.read("character", 1)).toEqual({ image: large(1), grid: grid(1) });
  });

  test("上游接连失败就停下这一轮；备份期间不发请求", async () => {
    const h = setup(
      Array.from({ length: 50 }, (_, index) => index + 1),
      {}
    );
    expect(await h.run(() => true)).toEqual([]);
    h.clock.now += HOUR;
    expect((await h.run()).length).toBeLessThan(10);
  });
});
