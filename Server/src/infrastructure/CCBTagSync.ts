import { createHash } from "node:crypto";
import { BANGUMI_TAG_FULL_TIMEOUT_MS } from "../config/Constants";
import { AppError } from "../domain/Errors";
import extraSubjectIds from "../shared/CEEExtraSubjects.json";
import { BANGUMI_USER_AGENT } from "./BangumiUserAgent";
import type { CEETagStore, ExtraTagRow, TagSnapshot } from "./cee/CEETagStore";
import { TAG_DIFF_UP_TO_DATE, type TagDiffResult } from "./TagDiffSync";

const ROLE_FILE = "client/src/data/id_tags.js";
const EXTRA_PATH = "client/public/data/extra_tags/";
const MAX_FILE_BYTES = 8 * 1024 * 1024;
type TagSource = { sha: string; size: number };
type TagRepository = Pick<CEETagStore, "readTagVersion" | "applyTagSnapshot">;

function invalid(reason: string): never {
  throw new AppError("BANGUMI_DATA_INVALID", reason);
}
function entries(value: unknown): [string, unknown][] {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("原版标签应为对象");
  return Object.entries(value);
}
function characterId(key: string): number {
  const id = Number(key);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== key) invalid("原版标签角色编号无效");
  return id;
}

async function readFileBytes(response: Response): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > MAX_FILE_BYTES) {
    await response.body?.cancel();
    invalid("原版标签文件过大");
  }
  const reader = response.body?.getReader();
  if (!reader) invalid("原版标签文件为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FILE_BYTES) {
      await reader.cancel();
      invalid("原版标签文件过大");
    }
    chunks.push(value);
  }
  if (!size) invalid("原版标签文件为空");
  return Buffer.concat(chunks);
}

/** 只解析对象字面量，绝不导入或执行下载的脚本。 */
export function parseCCBRoleTags(source: string): Array<[number, string[]]> {
  const literal = /^\s*export\s+const\s+idToTags\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(source)?.[1];
  if (!literal) invalid("原版角色标签导出格式无效");
  const json = literal.replace(/^(\s*)(\d+)\s*:/gm, '$1"$2":').replace(/,\s*}$/, "}");
  const result: Array<[number, string[]]> = [];
  for (const [key, tags] of entries(JSON.parse(json))) {
    if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string" || !tag.trim()))
      invalid("原版角色标签必须是非空字符串数组");
    if (new Set(tags).size !== tags.length) invalid("原版角色标签重复");
    result.push([characterId(key), tags]);
  }
  if (!result.some(([, tags]) => tags.length)) invalid("原版角色标签为空");
  return result;
}

/** 专属标签只取分区名与键。值包含上游用于展示的 HTML，不能保存或下发。 */
export function parseCCBExtraTags(payload: unknown): ExtraTagRow[] {
  const rows: ExtraTagRow[] = [];
  for (const [key, sections] of entries(payload)) {
    const id = characterId(key);
    for (const [sectionPosition, [section, tags]] of entries(sections).entries()) {
      if (section === "_name") continue;
      if (!section.trim()) invalid("专属标签分区名为空");
      for (const [tagPosition, [tag]] of entries(tags).entries()) {
        if (tag.trim()) rows.push([id, sectionPosition, tagPosition, section, tag]);
      }
    }
  }
  if (!rows.length) invalid("游戏专属标签为空");
  return rows;
}

/** 整轮只解析一次分支。即便拉取期间原版发布，也只会读到同一棵树里的文件。 */
export async function syncCCBTags(
  repository: TagRepository,
  treeUrl: string,
  fetcher: typeof fetch = fetch
): Promise<TagDiffResult> {
  const url = new URL(treeUrl);
  if (!url.pathname.includes("/git/trees/")) invalid("原版标签清单地址无效");
  const read = async (target: URL, accept: string): Promise<Buffer> => {
    const response = await fetcher(target, {
      headers: { Accept: accept, "User-Agent": BANGUMI_USER_AGENT },
      signal: AbortSignal.timeout(BANGUMI_TAG_FULL_TIMEOUT_MS),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError("BANGUMI_DATA_UNAVAILABLE", `原版标签下载失败：HTTP ${response.status}`);
    }
    return readFileBytes(response);
  };
  url.searchParams.set("recursive", "1");
  const tree = JSON.parse((await read(url, "application/vnd.github+json")).toString("utf8")) as {
    truncated?: boolean;
    tree?: Array<TagSource & { path: string; type: string }>;
  };
  if (tree?.truncated !== false || !Array.isArray(tree.tree)) invalid("原版标签清单不完整");
  const files = new Map(
    tree.tree.filter((file) => file.type === "blob").map((file) => [file.path, file])
  );
  const snapshot: TagSnapshot = { extras: [] };
  const blob = new URL(url);
  blob.search = "";
  for (const id of [0, ...extraSubjectIds]) {
    const path = id ? `${EXTRA_PATH}${id}.json` : ROLE_FILE;
    const file = files.get(path);
    if (
      !file ||
      !/^[a-f0-9]{40}$/.test(file.sha) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 1 ||
      file.size > MAX_FILE_BYTES
    )
      invalid(`原版标签缺少有效文件：${path}`);
    const version = `ccb:${file.sha}`;
    if (repository.readTagVersion(id) === version) continue;
    blob.pathname = url.pathname.replace(/\/git\/trees\/.+$/, `/git/blobs/${file.sha}`);
    const bytes = await read(blob, "application/vnd.github.raw+json");
    // Git 对象标识包含类型和长度。文件来自同一清单，缓存错版或截断时整轮放弃。
    const objectId = createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex");
    if (bytes.length !== file.size || objectId !== file.sha) invalid(`原版标签校验失败：${path}`);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (id) snapshot.extras.push({ id, version, rows: parseCCBExtraTags(JSON.parse(text)) });
    else snapshot.roles = { version, entries: parseCCBRoleTags(text) };
  }
  if (!snapshot.roles && !snapshot.extras.length)
    return { applied: false, reason: TAG_DIFF_UP_TO_DATE, replaced: 0, removed: 0 };
  const changes = repository.applyTagSnapshot(snapshot);
  return {
    applied: true,
    ...changes,
    summary: `同步 ${changes.replaced} 个角色，移除 ${changes.removed} 个旧词表，更新 ${snapshot.extras.length} 款游戏的专属标签`,
  };
}
