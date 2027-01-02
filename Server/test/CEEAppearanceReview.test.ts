import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { ceeCharacters, ceeRelations } from "../src/infrastructure/cee/CEEAppearanceAccess";
import { writeRelations, type FetchJson } from "../src/infrastructure/SubjectRelations";
import {
  ensureCharacterRelations,
  refreshCharacterWorks,
} from "../src/infrastructure/updater/CharacterRelations";
import { CharacterCatalogSync } from "../src/infrastructure/updater/CharacterCatalogSync";
import { UpdaterReport } from "../src/infrastructure/updater/UpdaterReport";
import { SubjectUpdater } from "../src/infrastructure/SubjectUpdater";
import { fakeFetch } from "./support/Fetch";
import { requestUrlText } from "./RequestFixtures";

const wait = 5 * 60_000;
const role = (id: number, relation = "配角") => ({ id, relation });
const work = (id: number, staff = "配角") => ({ id, type: 2, staff });
const fetchRows =
  (fn: (path: string) => unknown): FetchJson =>
  async <T>(path: string) =>
    fn(path) as T | null;
function fixture() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE characters(id INTEGER PRIMARY KEY);
 INSERT INTO characters VALUES(1),(2),(3);
 CREATE TABLE subjects(id INTEGER PRIMARY KEY);
 INSERT INTO subjects VALUES(10),(11);
 CREATE TABLE character_subject_relations(character_id,subject_id,relation_type,relation_order, PRIMARY KEY(character_id,subject_id));
 INSERT INTO character_subject_relations VALUES (1,10,2,0),(2,10,2,1);
 CREATE TABLE character_vas(character_id,position,person_id,name,name_cn,PRIMARY KEY(character_id,person_id));`);
  ensureCharacterRelations(db);
  return db;
}
const active = (db: Database) =>
  db
    .query(`SELECT subject_id FROM ${ceeRelations(db)} WHERE character_id=1 ORDER BY subject_id`)
    .values();
const visible = (db: Database) =>
  !!db.query(`SELECT id FROM ${ceeCharacters(db)} WHERE id=1`).get();
const raw = (db: Database) =>
  db
    .query(
      "SELECT character_id,subject_id,relation_type FROM character_subject_relations WHERE character_id=1"
    )
    .values();
const reviews = (db: Database) =>
  db
    .query("SELECT source,target,confirmed FROM cee_appearance_reviews WHERE character_id=1")
    .values();
const moved = async () => ({ id: 2, name: "新角色" });

function refresh(
  db: Database,
  works: unknown,
  cast: unknown,
  now: number,
  targetWorks: unknown = [work(10)],
  profile?: { id: number; name: string }
) {
  const read = fetchRows((path) => {
    if (path === "/v0/characters/1/subjects") return works;
    if (path === "/v0/characters/2/subjects") return targetWorks;
    if (path.startsWith("/v0/subjects/")) return cast;
    throw new Error("不应调用其他端点");
  });
  return refreshCharacterWorks(
    db,
    read,
    1,
    () => {},
    now,
    profile ? async () => profile : undefined
  );
}
function publish(db: Database, id: number, characterRows: ReturnType<typeof role>[]) {
  writeRelations(
    db,
    id,
    { characterRows, relationRows: [] },
    { characterDetails: new Map(), musicDetails: new Map() }
  );
}

test("作品或角色一侧空表时要分两次核对，保留原行，恢复时立刻可见", async () => {
  for (const [works, cast, key] of [
    [[work(11)], [], "empty-cast"],
    [[], [role(2)], "empty-works"],
  ] as const) {
    using db = fixture();
    expect(await refresh(db, works, cast, 1)).toBe("confirm");
    expect(reviews(db)).toEqual([[key, 0, 0]]);
    expect(await refresh(db, works, cast, wait)).toBe("confirm");
    expect(active(db)).toEqual([[10]]);
    expect(await refresh(db, works, cast, wait + 1)).toBe("ok");
    expect(reviews(db)).toEqual([[key, 0, 1]]);
    expect(active(db)).toEqual([]);
    expect(visible(db)).toBe(true);
    expect(raw(db)).toEqual([[1, 10, 2]]);
    await refresh(db, works, cast, wait * 2);
    expect(active(db)).toEqual([]);
    await refresh(db, [], [], wait * 3);
    expect(active(db)).toEqual([]);
    publish(db, 10, [role(1, "未知")]);
    expect(active(db)).toEqual([]);
    publish(db, 10, [role(1)]);
    expect(active(db)).toEqual([[10]]);
    expect(reviews(db)).toEqual([]);
  }
});

test("双空、反查失败、重复行和不认识的关系不能停用，证据改变重新计时", async () => {
  using db = fixture();
  const wrong = [[], null, [role(2, "未知")], [role(0)], [role(2), role(2)]];
  for (const cast of wrong) {
    await refresh(db, [], [role(2)], 0);
    await refresh(db, [], cast, wait);
    expect(reviews(db)).toEqual([]);
  }
  await refresh(db, [work(11, "未知")], [role(2)], 0);
  expect(raw(db)).toHaveLength(1);
  await refresh(db, [], [role(2)], 0);
  await refresh(db, [work(11)], [], wait);
  expect(active(db)).toEqual([[10]]);
  await refresh(db, [work(10)], [], wait + 1);
  expect(reviews(db)).toEqual([]);
  await refresh(db, [], [role(2)], wait * 2);
  await refresh(db, [], [role(1)], wait * 3);
  expect(active(db)).toEqual([[10]]);
  await refresh(db, [work(11)], [role(2)], wait * 4);
  expect(raw(db)).toEqual([]);
});

test("编号合并要求跳转和双向主配角证据，编号不匹配、单侧与无效响应不生效", async () => {
  using db = fixture();
  const target = await moved();
  const reverse = [role(2)];
  const check = async (cast: unknown, works: unknown, detail?: typeof target) => {
    for (const t of [0, wait]) {
      expect(await refresh(db, null, cast, t, works, detail)).toBe("missing");
      expect(visible(db)).toBe(true);
      expect(reviews(db)).toEqual([]);
    }
  };
  for (const p of [
    undefined,
    { id: 1, name: "原角色" },
    { id: 4, name: "未入库" },
    { id: 2, name: " " },
    { id: -2, name: "坏编号" },
  ])
    await check(reverse, [work(10)], p);
  for (const x of [
    null,
    [],
    [work(10, "未知")],
    [work(10), work(10)],
    [work(10, "客串")],
    [work(10, "主角")],
    [work(11)],
    [work(-1)],
  ])
    await check(reverse, x, target);
  for (const x of [[], [role(2, "主角")], [role(1), role(2)], null, [role(3)]])
    await check(x, [work(10)], target);
  db.run("INSERT INTO character_subject_relations VALUES (1,11,2,3)");
  await check(reverse, [work(10)], target);
  expect(raw(db)).toHaveLength(2);
});

test("合并旧号只暂停可见性，原号重新出现后可逆，未确认的跳转不能提前生效", async () => {
  using db = fixture();
  const target = await moved();
  const check = (now: number) => refresh(db, null, [role(2)], now, [work(10)], target);
  expect(await check(30)).toBe("confirm");
  expect(visible(db)).toBe(true);
  expect(await check(wait + 30)).toBe("ok");
  expect(active(db)).toEqual([]);
  expect(visible(db)).toBe(false);
  expect(reviews(db)).toEqual([["redirect", 2, 1]]);
  expect(raw(db)).toEqual([[1, 10, 2]]);
  expect(db.query(`SELECT id FROM ${ceeCharacters(db)} ORDER BY id`).values()).toEqual([[2], [3]]);
  await refresh(db, null, [], wait * 2);
  expect(visible(db)).toBe(false);
  await refresh(db, [work(10)], [], wait * 3);
  expect(visible(db)).toBe(true);
  await check(wait * 4);
  await check(wait * 5);
  expect(visible(db)).toBe(false);
  publish(db, 11, [role(1)]);
  expect(visible(db)).toBe(true);
  expect(active(db)).toEqual([[10], [11]]);
});

test("后台遇到错号但请求没有真正跳转时不登记合并", async () => {
  using db = fixture();
  let redirected = false;
  let now = 0;
  const calls: string[] = [];
  const updater = new SubjectUpdater({
    db,
    base: "https://example.com",
    now: () => now,
    sleep: async () => {},
    catalog: { readProfile: () => ({}), acceptProfile: async () => false },
    fetcher: fakeFetch(async (input) => {
      const path = new URL(requestUrlText(input)).pathname;
      calls.push(path);
      if (path === "/v0/characters/1/subjects") return new Response(null, { status: 404 });
      if (path === "/v0/characters/1") {
        const response = Response.json(await moved());
        Object.defineProperty(response, "redirected", { value: redirected });
        return response;
      }
      if (path === "/v0/characters/2/subjects") return Response.json([work(10)]);
      if (path === "/v0/subjects/10/characters") return Response.json([role(2)]);
      return new Response(null, { status: 404 });
    }),
  });
  const task = updater["catalog"]!;
  await task.runBatch();
  expect(calls).toContain("/v0/characters/1");
  expect(reviews(db)).toEqual([]);
  redirected = true;
  db.run("UPDATE cee_catalog_jobs SET due=0 WHERE kind='works' AND id=1");
  await task.runBatch();
  expect(reviews(db)).toEqual([["redirect", 2, 0]]);
  now += wait;
  await task.runBatch();
  expect(visible(db)).toBe(false);
  await updater.stop();
});

test("角色核对按到期时间复查合并，不能把目标人物资料写给旧号", async () => {
  using db = fixture();
  let now = 100;
  let saved = 0;
  let canRedirect = true;
  const sync = new CharacterCatalogSync({
    db,
    now: () => now,
    paused: () => false,
    report: new UpdaterReport(() => now),
    getJson: fetchRows((path) => {
      if (path === "/v0/characters/1/subjects") return null;
      if (path === "/v0/characters/1") return { id: 2, name: "新角色" };
      if (path === "/v0/characters/2/subjects") return [work(10)];
      if (path === "/v0/subjects/10/characters") return [role(2)];
      return null;
    }),
    redirectedProfile: async () => (canRedirect ? moved() : null),
    refreshSubject: async () => false,
    acceptProfile: async () => {
      saved++;
    },
  });
  sync.requestCharacter(1);
  await sync.runBatch();
  const read = () =>
    db.query("SELECT outcome FROM cee_catalog_jobs WHERE kind='works' AND id=1").values();
  expect(read()).toEqual([["confirm"]]);
  now += wait - 1;
  await sync.runBatch();
  expect(visible(db)).toBe(true);
  now++;
  await sync.runBatch();
  expect(read()).toEqual([["ok"]]);
  expect(visible(db)).toBe(false);
  expect(saved).toBe(0);
  canRedirect = false;
  db.run("UPDATE cee_catalog_jobs SET due=0 WHERE kind='profile' AND id=1");
  await sync.runBatch();
  expect(
    db.query("SELECT outcome FROM cee_catalog_jobs WHERE kind='profile' AND id=1").values()
  ).toEqual([["error"]]);
  expect(saved).toBe(0);
});
