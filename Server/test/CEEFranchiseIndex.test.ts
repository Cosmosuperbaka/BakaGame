import { Database } from "bun:sqlite";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CEEFranchiseIndex,
  deriveCEEFranchisesInWorker,
} from "../src/infrastructure/cee/CEEFranchiseIndex";
import {
  readCEEFranchises,
  type CEEFranchiseTable,
} from "../src/infrastructure/cee/CEEFranchiseReader";

const HOUR = 60 * 60_000;

/** 一份只有两个系列的小数据集，外加一张音乐条目与一个只客串过的角色。 */
function fill(db: Database): void {
  db.exec(`
    CREATE TABLE subjects (id INTEGER PRIMARY KEY, type INTEGER, name TEXT, name_cn TEXT,
      aliases TEXT, raw_tags TEXT, meta_tags TEXT, heat INTEGER, nsfw INTEGER DEFAULT 0);
    CREATE TABLE character_subject_relations (character_id INTEGER, subject_id INTEGER, relation_type INTEGER);
    INSERT INTO subjects(id,type,name,name_cn,aliases,raw_tags,meta_tags,heat) VALUES
      (1, 2, 'けいおん!', '轻音少女', '[]', '{"轻音":90}', '["TV"]', 900),
      (2, 2, 'けいおん!!', '轻音少女 第二季', '["K-ON!!"]', '{"轻音":80}', '["TV"]', 800),
      (3, 2, 'CLANNAD', '', '[]', '{"key":50}', '["TV"]', 700),
      (4, 3, '合同角色歌', '', '[]', '{}', '[]', 9000);
    INSERT INTO character_subject_relations VALUES
      (10, 1, 1), (10, 2, 1), (10, 4, 1), (11, 1, 2), (11, 2, 2),
      (30, 3, 1), (30, 1, 3), (30, 4, 1),
      (40, 3, 3);
  `);
}

const paths: string[] = [];
afterEach(() => {
  for (const path of paths.splice(0)) rmSync(path, { force: true });
});
/** 写成文件的那一份，用完就删。 */
function fileOf(name: string): string {
  const path = join(tmpdir(), `cee-franchises-${process.pid}-${name}.sqlite`);
  paths.push(path);
  const db = new Database(path);
  fill(db);
  db.close();
  return path;
}
const tableOf = (...entries: [character: number, franchise: number, name: string][]) =>
  ({
    characters: Int32Array.from(entries, ([character]) => character),
    franchises: Int32Array.from(entries, ([, franchise]) => franchise),
    names: new Map(entries.map(([, franchise, name]) => [franchise, name])),
  }) satisfies CEEFranchiseTable;

describe("从数据集读出作品系列", () => {
  test("音乐条目不作数；客串只在没有别的登场时才看", () => {
    const db = new Database(":memory:");
    fill(db);
    const { characters, franchises, names } = readCEEFranchises(db);
    db.close();
    expect([...characters]).toEqual([10, 11, 30, 40]);
    expect([...franchises]).toEqual([1, 1, 3, 3]);
    expect([...names]).toEqual([
      [1, "轻音少女"],
      [3, "CLANNAD"],
    ]);
  });

  test("边算边放掉读锁：这时别的连接照样写得进去", () => {
    const path = fileOf("lock");
    const reader = new Database(path, { readonly: true });
    // 不设等待时限，读锁还占着的话当场报错。
    const writer = new Database(path);
    const parse = JSON.parse;
    const spy = spyOn(JSON, "parse").mockImplementation((text: string) => {
      writer.run("UPDATE subjects SET heat = heat WHERE id = 1");
      return parse(text) as unknown;
    });
    try {
      expect(readCEEFranchises(reader).characters).toHaveLength(4);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      reader.close();
      writer.close();
    }
  });

  test("在单独的线程里算，结果原样交回；数据集不存在、线程没有回音时报错而不是一直等", async () => {
    const path = fileOf("worker");
    const table = await deriveCEEFranchisesInWorker(path);
    expect([...table.characters]).toEqual([10, 11, 30, 40]);
    expect(table.names.get(3)).toBe("CLANNAD");
    await expect(
      deriveCEEFranchisesInWorker(join(tmpdir(), "没有这个文件.sqlite"))
    ).rejects.toThrow("不存在");
    await expect(deriveCEEFranchisesInWorker(path, 0)).rejects.toThrow("超时");
  });
});

describe("查角色的作品系列", () => {
  const open = (derive: () => Promise<CEEFranchiseTable>) => {
    const errors: string[] = [];
    const clock = { now: 0 };
    const index = new CEEFranchiseIndex({
      derive,
      now: () => clock.now,
      logger: { info: () => {}, error: (message) => void errors.push(message) },
    });
    return { index, clock, errors };
  };

  test("第一次等算完，同时来的几次只算一遍；没有系列的角色为空", async () => {
    let runs = 0;
    const { index } = open(async () => {
      runs += 1;
      return tableOf([10, 1, "轻音少女"], [30, 3, "CLANNAD"]);
    });
    expect(await Promise.all([index.of(10), index.of(30), index.of(20)])).toEqual([
      { id: "1", name: "轻音少女" },
      { id: "3", name: "CLANNAD" },
      null,
    ]);
    expect(runs).toBe(1);
  });

  test("过了一天在后台重算，重算期间沿用旧的", async () => {
    const tables = [tableOf([10, 1, "旧名"]), tableOf([10, 1, "新名"])];
    const { index, clock } = open(async () => tables.shift()!);
    await index.of(10);
    clock.now += 23 * HOUR;
    expect(await index.of(10)).toMatchObject({ name: "旧名" });
    clock.now += 2 * HOUR;
    expect(await index.of(10)).toMatchObject({ name: "旧名" });
    await Bun.sleep(0);
    expect(await index.of(10)).toMatchObject({ name: "新名" });
  });

  test("算不出来时按没有系列处理并记错误，隔一会儿再试", async () => {
    let broken = true;
    const { index, clock, errors } = open(async () => {
      if (broken) throw new Error("读不了");
      return tableOf([10, 1, "轻音少女"]);
    });
    expect(await index.of(10)).toBeNull();
    broken = false;
    expect(await index.of(10)).toBeNull();
    expect(errors).toEqual(["作品系列推算失败，暂时沿用上一份结果"]);
    clock.now += HOUR;
    expect(await index.of(10)).toEqual({ id: "1", name: "轻音少女" });
  });
});
