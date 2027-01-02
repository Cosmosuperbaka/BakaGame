import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError } from "../src/domain/Errors";
import { unavailablePrincipalTypes } from "../src/infrastructure/cee/CEESubjectAccess";
import type { FetchJson } from "../src/infrastructure/SubjectRelations";
import { CharacterCatalogSync } from "../src/infrastructure/updater/CharacterCatalogSync";
import {
  ensureCharacterRelations,
  refreshCharacterVoices,
  refreshCharacterWorks,
} from "../src/infrastructure/updater/CharacterRelations";
import { UpdaterReport } from "../src/infrastructure/updater/UpdaterReport";
import { DAY_MS } from "../src/infrastructure/updater/RefreshPlanner";

function database() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE characters(id INTEGER PRIMARY KEY);
    INSERT INTO characters VALUES (7);
    CREATE TABLE subjects(id INTEGER PRIMARY KEY);
    INSERT INTO subjects VALUES (1),(2);
    CREATE TABLE character_vas(character_id,position,person_id,name,name_cn,PRIMARY KEY(character_id,person_id));
    INSERT INTO character_vas VALUES(7,0,101,'甲','甲译');
    CREATE TABLE character_subject_relations(character_id,subject_id,relation_type,relation_order,PRIMARY KEY(character_id,subject_id));
    INSERT INTO character_subject_relations VALUES (7,1,2,3),(7,2,1,1);`);
  ensureCharacterRelations(db);
  return db;
}
const get =
  (lookup: (path: string) => unknown): FetchJson =>
  async <T>(path: string) =>
    lookup(path) as T | null;
const voice = (id: number, name: string, subject_type = 2) => ({ id, name, subject_type });
const work = (id: number, staff: string, type = 2) => ({ id, staff, type });

test("作品选人只在后台按作品核对名册，重复打开合并，暂停、近期成功和失败退避都不抢跑", async () => {
  using db = database();
  let time = 10 * DAY_MS;
  let paused = true;
  const casts: number[] = [];
  const sync = new CharacterCatalogSync({
    db,
    now: () => time,
    paused: () => paused,
    report: new UpdaterReport(() => time),
    getJson: get(() => {
      throw new Error("不应逐人请求");
    }),
    acceptProfile: async () => {},
    refreshSubject: async (id) => {
      casts.push(id);
      return true;
    },
  });
  // 冷门角色已处理，观察打开作品名册本身产生的请求。
  for (const kind of ["profile", "works", "voices"])
    db.query("INSERT INTO cee_catalog_jobs(kind,id,due) VALUES (?,7,?)").run(
      kind,
      time + 30 * DAY_MS
    );
  sync.requestCast(1);
  sync.requestCast(1);
  sync.requestCast(-1);
  await sync.runBatch();
  expect(db.query("SELECT id FROM cee_catalog_jobs WHERE kind='subject'").values()).toEqual([]);
  paused = false;
  await sync.runBatch();
  expect(casts).toEqual([1]);
  sync.requestCast(1);
  await sync.runBatch();
  expect(casts).toEqual([1]);
  time += 3 * DAY_MS;
  sync.requestCast(1);
  await sync.runBatch();
  expect(casts).toEqual([1, 1]);
  db.run("UPDATE cee_catalog_jobs SET outcome='error',failures=1 WHERE kind='subject'");
  time += 3 * DAY_MS;
  sync.requestCast(1);
  await sync.runBatch();
  expect(casts).toEqual([1, 1]);
  expect(db.query("SELECT id FROM cee_catalog_jobs WHERE failures>0").values()).toEqual([[1]]);
});

test("玩家用过的编号可以越过存量积压，刚核对过的不重复，退避期间不插队", async () => {
  using db = database();
  let time = 10 * DAY_MS;
  const calls: string[] = [];
  const sync = new CharacterCatalogSync({
    db,
    now: () => time,
    paused: () => false,
    report: new UpdaterReport(() => time),
    getJson: get((path) => {
      calls.push(path);
      if (path.endsWith("/subjects")) return [work(1, "主角"), work(2, "配角")];
      if (path.endsWith("/persons")) return [voice(101, "甲")];
      return { id: 7, name: "角色" };
    }),
    acceptProfile: async () => {},
    refreshSubject: async () => true,
  });
  for (let id = 1; id <= 96; id++)
    db.query("INSERT INTO cee_catalog_jobs(kind,id,due) VALUES ('subject',?,0)").run(id);
  sync.requestCharacter(7);
  expect(await sync.runBatch()).toBe(true);
  expect(calls).toHaveLength(3);
  sync.requestCharacter(7);
  await sync.runBatch();
  expect(calls).toHaveLength(3);
  time += 3 * DAY_MS;
  db.query("UPDATE cee_catalog_jobs SET outcome='error',failures=2 WHERE kind='profile'").run();
  sync.requestCharacter(7);
  await sync.runBatch();
  expect(calls).toHaveLength(5);
  expect(db.query("SELECT failures FROM cee_catalog_jobs WHERE kind='profile'").values()).toEqual([
    [2],
  ]);
  db.run("INSERT INTO characters VALUES (6)");
  await sync.runBatch();
  await sync.runBatch();
  expect(calls).toContain("/v0/characters/6/subjects");
});

test("中止在途核对保留到期记录，恢复后可重新核对", async () => {
  using db = database();
  let cancelled = false;
  const sync = new CharacterCatalogSync({
    db,
    now: () => 1,
    paused: () => false,
    report: new UpdaterReport(() => 1),
    getJson: get(() => {
      cancelled = true;
      throw Error("取消");
    }),
    refreshSubject: async () => true,
    acceptProfile: async () => {},
  });
  await sync.runBatch(() => cancelled);
  expect(db.query("SELECT DISTINCT due,failures,outcome FROM cee_catalog_jobs").values()).toEqual([
    [0, 0, null],
  ]);
});

test("人物清单按动画与游戏的原始位置去重，缩短需重新确认，失败不改资料", async () => {
  using db = database();
  const read = () =>
    db.query("SELECT person_id,name,name_cn FROM character_vas ORDER BY position").values();
  const refresh = (data: unknown, now = 0) =>
    refreshCharacterVoices(
      db,
      get(() => data),
      7,
      now
    );
  const rows = [voice(102, "乙", 4), voice(101, "甲"), voice(102, "乙"), voice(103, "作曲", 3)];
  expect(await refresh(rows)).toBe("ok");
  const expected = [
    [102, "乙", ""],
    [101, "甲", "甲译"],
  ];
  expect(read()).toEqual(expected);
  expect(await refresh(rows)).toBe("ok");
  expect(await refresh(null)).toBe("missing");
  for (const bad of [{}, [{}], [voice(0, "乙")], [voice(1, "")]])
    await expect(refresh(bad)).rejects.toThrow();
  expect(await refresh([])).toBe("confirm");
  expect(await refresh([], 120_000)).toBe("confirm");
  expect(read()).toEqual(expected);
  expect(await refresh(rows)).toBe("ok");
  expect(await refresh([voice(101, "甲")], 600_000)).toBe("confirm");
  expect(read()).toEqual(expected);
  expect(await refresh([voice(101, "甲")], 900_000)).toBe("ok");
  expect(read()).toEqual([[101, "甲", "甲译"]]);
});
test("配音的空关联占位不产生标签，也不能独自覆盖有效名单", async () => {
  using db = database();
  const refresh = (data: unknown, at = 0) =>
    refreshCharacterVoices(
      db,
      get(() => data),
      7,
      at
    );
  const blank = { ...voice(0, ""), subject_id: 1 };
  const read = () =>
    db.query("SELECT person_id,name FROM character_vas ORDER BY position").values();
  for (const rows of [
    [blank],
    [voice(0, "")],
    [blank, voice(5, "音乐", 3)],
    [voice(0, "甲"), voice(1, "乙")],
  ])
    await expect(refresh(rows)).rejects.toThrow();
  expect(read()).toEqual([[101, "甲"]]);
  expect(await refresh([blank, voice(101, "甲"), voice(102, "乙"), blank])).toBe("ok");
  expect(read()).toEqual([
    [101, "甲"],
    [102, "乙"],
  ]);
  expect(await refresh([blank, voice(102, "乙")])).toBe("confirm");
  expect(read()).toHaveLength(2);
  expect(await refresh([blank, voice(102, "乙")], 300_000)).toBe("ok");
  expect(read()).toEqual([[102, "乙"]]);
});

test("双向清单复核撤销，旧关系可改级，新作品要等反查；空表、单侧缺项和损坏不清库", async () => {
  using db = database();
  const requests: number[] = [];
  const refresh = (data: unknown, reverse: unknown) =>
    refreshCharacterWorks(
      db,
      get((path) => (path.startsWith("/v0/characters/") ? data : reverse)),
      7,
      (id) => requests.push(id)
    );
  const read = () =>
    db
      .query("SELECT subject_id,relation_type FROM character_subject_relations ORDER BY subject_id")
      .values();
  expect(await refresh(null, [])).toBe("missing");
  await refresh([], []);
  for (const bad of [false, [{}], [work(1, "主角"), work(1, "配角")]])
    await expect(refresh(bad, [])).rejects.toThrow();
  expect(read()).toEqual([
    [1, 2],
    [2, 1],
  ]);
  const cast = [work(1, "闲角"), work(3, "主角", 4), work(5, "客串")];
  await refresh(cast, [{ id: 7, relation: "主角" }]);
  expect(read()).toEqual([
    [1, 4],
    [2, 1],
  ]);
  expect(requests).toEqual([3]);
  expect(unavailablePrincipalTypes(db, 7)).toEqual([4]);
  await refresh(cast, []);
  await refresh(cast, null);
  await refresh(cast, [{ id: 8 }]);
  expect(read()).toEqual([
    [1, 4],
    [2, 1],
  ]);
  await refresh(cast, [{ id: 9, relation: "配角" }]);
  expect(read()).toEqual([[1, 4]]);
  db.run("INSERT INTO character_subject_relations VALUES (7,3,3,0)");
  expect(unavailablePrincipalTypes(db, 7)).toEqual([4]);
  await refresh(cast, []);
  expect(requests.at(-1)).toBe(3);
  db.run("INSERT INTO subjects VALUES (3)");
  expect(unavailablePrincipalTypes(db, 7)).toEqual([]);
});

test("待办清单只收编号，暂停和退避不抢跑，重启不重放已完成清单，限流后续跑", async () => {
  using db = database();
  const dir = mkdtempSync(join(tmpdir(), "cee-checklist-"));
  const path = join(dir, "jobs.json");
  const calls: string[] = [];
  let time = 1_000;
  let paused = true;
  let limited = true;
  let failed = true;
  let saved = 0;
  const notices: string[] = [];
  const report = new UpdaterReport(() => time, { warn: (text) => notices.push(text) });
  const options = {
    db,
    report,
    now: () => time,
    paused: () => paused,
    checklistPath: path,
    refreshSubject: async (id: number) => {
      calls.push("work" + id);
      return id !== 99;
    },
    acceptProfile: async () => {
      saved++;
    },
    getJson: get((url) => {
      calls.push(url);
      if (url.endsWith("/subjects")) return [work(1, "主角"), work(2, "主角"), work(81, "配角")];
      if (url.endsWith("/persons")) {
        if (limited) throw new AppError("BANGUMI_RATE_LIMITED", "冷却");
        return [voice(101, "甲"), voice(102, "乙")];
      }
      if (failed) throw Error("断网");
      return { id: 7, name: "角色", gender: null };
    }),
  };
  try {
    writeFileSync(
      path,
      JSON.stringify([
        ["subject", 99],
        ["voices", 7],
        ["profile", 7],
        ["works", 7],
      ])
    );
    const sync = new CharacterCatalogSync(options);
    sync.requestCharacter(7);
    sync.requestCharacter(-1);
    await sync.runBatch();
    expect(calls).toHaveLength(0);
    paused = false;
    await sync.runBatch();
    expect(calls).toHaveLength(4);
    expect(saved).toBe(0);
    expect(
      db.query("SELECT kind,failures FROM cee_catalog_jobs WHERE failures>0").values()
    ).toEqual([["profile", 1]]);
    limited = false;
    failed = false;
    const restart = new CharacterCatalogSync(options);
    await restart.runBatch();
    expect(calls.slice(4).sort()).toEqual(["/v0/characters/7/persons", "work81"]);
    expect(db.query("SELECT count(*) FROM character_vas").values()).toEqual([[2]]);
    time += 60_000;
    await restart.runBatch();
    expect(saved).toBe(1);
    await restart.runBatch();
    expect(saved).toBe(1);
    time += 31 * DAY_MS;
    await restart.runBatch(() => true);
    expect(saved).toBe(1);
    await restart.runBatch();
    expect(saved).toBe(2);
    writeFileSync(
      path,
      JSON.stringify([
        ["subject", 999],
        ["profile", "文本"],
      ])
    );
    const broken = new CharacterCatalogSync(options);
    broken.start();
    await broken.stop();
    expect(db.query("SELECT 1 FROM cee_catalog_jobs WHERE id=999").get()).toBeNull();
    report.flush();
    expect(notices.join("")).toContain("核对清单格式无效");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
