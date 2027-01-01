import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCCBExtraTags, parseCCBRoleTags, syncCCBTags } from "../src/infrastructure/CCBTagSync";
import { CEETagStore } from "../src/infrastructure/cee/CEETagStore";
import { syncTagDiff } from "../src/infrastructure/TagDiffSync";
import subjects from "../src/shared/CEEExtraSubjects.json";
import { fakeFetch } from "./support/Fetch";
import { requestUrlText } from "./RequestFixtures";

const treeUrl = "https://example.com/repos/a/b/git/trees/main";
const roleFile = 'export const idToTags = {\n2:["短发","粉发"],\n3:[],\n};';
const extraFile = (id: number) =>
  JSON.stringify({
    2: { _name: "角色", 星级: { "": "", [`五星${id}`]: "<span>不入库</span>" }, 属性: { 火: "" } },
  });
function database() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE character_tags(character_id,position,tag,PRIMARY KEY(character_id,tag));
    CREATE TABLE character_extra_tags(character_id,subject_id,section_position,tag_position,section,tag,
      PRIMARY KEY(character_id,subject_id,section_position,tag_position));
    INSERT INTO character_tags VALUES(1,0,'旧词'),(2,0,'另一个词'),(3,0,'移除');`);
  return db;
}
function fixture() {
  const requests: string[] = [];
  const blobs = new Map<string, string>();
  const tree = [0, ...subjects].map((id) => {
    const content = id ? extraFile(id) : roleFile;
    const size = Buffer.byteLength(content);
    const sha = createHash("sha1").update(`blob ${size}\0${content}`).digest("hex");
    blobs.set(sha, content);
    return {
      sha,
      type: "blob",
      size,
      path: id ? `client/public/data/extra_tags/${id}.json` : "client/src/data/id_tags.js",
    };
  });
  const manifest = { tree, truncated: false };
  const fetcher = fakeFetch((input, init) => {
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.redirect).toBe("error");
    const url = new URL(requestUrlText(input));
    requests.push(url.pathname);
    if (url.pathname.endsWith("/main")) {
      expect(url.searchParams.get("recursive")).toBe("1");
      return Response.json(manifest);
    }
    const id = url.pathname.split("/").at(-1)!;
    expect(url.pathname).toBe(`/repos/a/b/git/blobs/${id}`);
    return blobs.has(id) ? new Response(blobs.get(id)) : new Response(null, { status: 404 });
  });
  return { fetcher, requests, blobs, manifest };
}

test("原版角色和游戏标签一起切换，只重新下载变化或与库内指纹不符的文件", async () => {
  using db = database();
  const store = new CEETagStore(db);
  const { fetcher, requests } = fixture();
  expect(await syncCCBTags(store, treeUrl, fetcher)).toMatchObject({
    applied: true,
    replaced: 1,
    removed: 2,
  });
  expect(requests.length).toBe(subjects.length + 2);
  const roles = () => db.query("SELECT * FROM character_tags ORDER BY position").values();
  expect(roles()).toEqual([
    [2, 0, "短发"],
    [2, 1, "粉发"],
  ]);
  const extras = () =>
    db
      .query("SELECT * FROM character_extra_tags WHERE subject_id=? ORDER BY section_position")
      .values(subjects[0]!);
  expect(extras()).toEqual([
    [2, subjects[0], 1, 1, "星级", `五星${subjects[0]}`],
    [2, subjects[0], 2, 0, "属性", "火"],
  ]);
  requests.length = 0;
  expect((await syncCCBTags(store, treeUrl, fetcher)).applied).toBe(false);
  expect(requests).toHaveLength(1);
  db.run("UPDATE character_tags SET tag='错误' WHERE position=1");
  db.query("DELETE FROM character_extra_tags WHERE subject_id=?").run(subjects[0]!);
  requests.length = 0;
  expect((await syncCCBTags(store, treeUrl, fetcher)).applied).toBe(true);
  expect(requests).toHaveLength(3);
  expect(roles()[1]).toEqual([2, 1, "粉发"]);
  expect(extras()).toHaveLength(2);
});
test("任一文件缺失、校验失败、树被截断或落库异常都保留旧词表和位点", async () => {
  using db = database();
  const store = new CEETagStore(db);
  const { fetcher, manifest, blobs } = fixture();
  const last = manifest.tree.at(-1)!;
  manifest.truncated = true;
  await expect(syncCCBTags(store, treeUrl, fetcher)).rejects.toThrow("不完整");
  manifest.truncated = false;
  const good = blobs.get(last.sha)!;
  blobs.delete(last.sha);
  await expect(syncCCBTags(store, treeUrl, fetcher)).rejects.toThrow("404");
  blobs.set(last.sha, good.replace("五星", "六星"));
  await expect(syncCCBTags(store, treeUrl, fetcher)).rejects.toThrow("校验失败");
  blobs.set(last.sha, good);
  db.run(
    "CREATE TRIGGER fail BEFORE INSERT ON character_extra_tags BEGIN SELECT RAISE(ABORT,'写入失败'); END"
  );
  await expect(syncCCBTags(store, treeUrl, fetcher)).rejects.toThrow("写入失败");
  expect(db.query("SELECT tag FROM character_tags ORDER BY character_id").values()).toEqual([
    ["旧词"],
    ["另一个词"],
    ["移除"],
  ]);
  expect(store.readTagVersion(0)).toBeUndefined();
  expect(store.readTagVersion(subjects[0]!)).toBeUndefined();
});
test("不执行脚本，拒绝无效编号、空产物和损坏的分组", () => {
  for (const text of [
    roleFile + "alert(1)",
    roleFile.replace("2:", "0:"),
    roleFile.replace('"短发"', "false"),
    "export const idToTags = {};",
  ])
    expect(() => parseCCBRoleTags(text)).toThrow();
  for (const data of [
    null,
    {},
    { 1: [] },
    { 1: { a: "坏分组" } },
    { 1: { "": {} } },
    { 1: { a: { "": "空" } } },
  ])
    expect(() => parseCCBExtraTags(data)).toThrow();
});
test("旧词表搭配新版外部位点必须用有校验的全量恢复，数据集自己带版本后才能跳过", async () => {
  using db = database();
  const store = new CEETagStore(db);
  const dir = mkdtempSync(join(tmpdir(), "cee-versions-"));
  try {
    const statePath = join(dir, "state.json");
    const body = JSON.stringify({ 1: ["粉发"] });
    const payload = {
      baseSha256: "v1",
      targetSha256: "v2",
      fullSha256: createHash("sha256").update(body).digest("hex"),
    };
    writeFileSync(statePath, JSON.stringify({ appliedSha256: "v2" }));
    const sync = () =>
      syncTagDiff({
        statePath,
        diffUrl: "https://example.com/diff.json",
        repository: {
          readTagVersion: (id) => store.readTagVersion(id),
          replaceAllTags: async (...args) => store.replaceAllTags(...args),
          applyTagChanges: async () => {
            throw Error("不应应用增量");
          },
        },
        fetcher: fakeFetch((url) =>
          requestUrlText(url).endsWith("/diff.json") ? Response.json(payload) : new Response(body)
        ),
      });
    expect((await sync()).applied).toBe(true);
    expect((await sync()).applied).toBe(false);
    db.run("UPDATE character_tags SET tag='旧词'");
    expect((await sync()).applied).toBe(true);
    expect(db.query("SELECT tag FROM character_tags").values()).toEqual([["粉发"]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
