import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { CharacterIdScan, DiscoveryIdScan } from "../src/infrastructure/DiscoveryIdScan";

const DAY = 24 * 60 * 60 * 1_000;

const makeDb = (subjects: Array<[number, string]>) => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE subjects (id INTEGER PRIMARY KEY, date TEXT NOT NULL)");
  for (const [id, date] of subjects) db.query("INSERT INTO subjects VALUES (?,?)").run(id, date);
  return db;
};

test("首次扫描从基线启用前的老作品里取最大编号起扫，窗口发现的新番不抬高起点", () => {
  const baselineAt = Date.UTC(2026, 9, 1);
  const db = makeDb([
    [500, "2001-01-01"],
    [520, ""], // 日期未定的也是基线里的作品
    [530, "2026-08-20"], // 首播晚于（最早启用 − 60 天）：可能是窗口发现的，排除
    [540, "2026-11-01"],
  ]);
  db.exec(
    "CREATE TABLE bangumi_refresh (subject_id INTEGER PRIMARY KEY, tier INTEGER, refreshed_at INTEGER, failures INTEGER, next_at INTEGER)"
  );
  // 更新器每次启动都会给缺记录的作品补登基线，起点按最早那次算。
  db.query("INSERT INTO bangumi_refresh VALUES (500, -1, ?, 0, 0)").run(baselineAt);
  db.query("INSERT INTO bangumi_refresh VALUES (530, -1, ?, 0, 0)").run(baselineAt + 20 * DAY);
  const scan = new DiscoveryIdScan(db, () => baselineAt + 40 * DAY);
  expect(scan.cursor(600)).toBe(520);
  db.close();
});

test("起点推算不出时从目标起扫，回补跨度有上限；存过游标后按游标走", () => {
  const now = Date.UTC(2026, 10, 1);
  const empty = new DiscoveryIdScan(makeDb([]), () => now);
  expect(empty.cursor(700_000)).toBe(700_000);

  const db = makeDb([[10, "2001-01-01"]]);
  const scan = new DiscoveryIdScan(db, () => now);
  expect(scan.cursor(700_000)).toBe(600_000);
  scan.save(650_000);
  expect(scan.cursor(700_000)).toBe(650_000);
  db.close();
});

test("目标取几天前观测到的最大前沿，太新的观测不算", () => {
  let now = Date.UTC(2026, 10, 1);
  const db = makeDb([]);
  const scan = new DiscoveryIdScan(db, () => now);
  scan.observe(700);
  expect(scan.target()).toBeNull();
  now += 3 * DAY;
  scan.observe(800);
  expect(scan.target()).toBe(700);
  now += 3 * DAY;
  expect(scan.target()).toBe(800);
  db.close();
});

test("角色扫描：目标取库里最大角色编号；首次从基线连续区末端起扫，库很稀时从目标起扫", () => {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE characters (id INTEGER PRIMARY KEY)");
  const scan = new CharacterIdScan(db);
  expect(scan.target()).toBeNull();

  // 基线：1~3999 连续；之后只零星补进来几个（更新器与发现写的近期作品角色）。
  const insert = db.query("INSERT INTO characters VALUES (?)");
  for (let id = 1; id < 4_000; id += 1) insert.run(id);
  for (const id of [4_200, 5_100, 6_300]) insert.run(id);
  expect(scan.target()).toBe(6_300);
  expect(scan.cursor(6_300)).toBe(3_999);

  scan.save(5_000);
  expect(scan.cursor(6_300)).toBe(5_000);

  const sparse = new Database(":memory:");
  sparse.exec("CREATE TABLE characters (id INTEGER PRIMARY KEY)");
  for (const id of [10, 700_001]) sparse.query("INSERT INTO characters VALUES (?)").run(id);
  expect(new CharacterIdScan(sparse).cursor(700_001)).toBe(700_001);
  db.close();
  sparse.close();
});
