import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseSync } from "oxc-parser";
import { ResolverFactory } from "oxc-resolver";

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
const paths = (text) => text.split("\0").filter(Boolean);
const source = /\.(?:ts|tsx|mjs)$/;
const testFile = /\.(?:test|spec)\.tsx?$/;
const shared = "Server/src/shared/";

/** 相对基线看最终工作树，包括暂存、未暂存、新文件。改名保留旧路径，按删除处理。 */
export function changedFiles(root, base) {
  const revision = base
    ? git(
        root,
        "merge-base",
        "HEAD",
        git(root, "rev-parse", "--verify", "--end-of-options", base + "^{commit}").trim()
      ).trim()
    : "HEAD";
  return [
    ...new Set([
      ...paths(
        git(
          root,
          "diff",
          "--name-only",
          "-z",
          "--no-renames",
          "--ignore-submodules=all",
          revision,
          "--"
        )
      ),
      ...paths(git(root, "ls-files", "-z", "--others", "--exclude-standard")),
    ]),
  ].sort();
}

// 模块图只用于快速反馈。类型依赖也保留，避免漏掉只从类型入口消费的契约。
function imports(file, text) {
  const parsed = parseSync(file, text);
  if (parsed.errors.length) throw new Error(file + " 解析失败：" + parsed.errors[0].message);
  const { staticImports, staticExports, dynamicImports } = parsed.module;
  const requests = new Set(staticImports.map((item) => item.moduleRequest.value));
  for (const group of staticExports)
    for (const entry of group.entries)
      if (entry.moduleRequest) requests.add(entry.moduleRequest.value);
  for (const {
    moduleRequest: { start, end },
  } of dynamicImports) {
    const literal = text.slice(start, end);
    if (!/^(["'])[^"'\\]+\1$/.test(literal)) throw new Error(file + " 含无法静态解析的动态导入");
    requests.add(literal.slice(1, -1));
  }
  // Worker 入口以 URL 传给运行时，模块表里只有 import.meta，没有 import 边。
  for (const [, target] of text.matchAll(
    /new\s+URL\(\s*["'](\.\.?\/[^"']+\.tsx?)["'],\s*import\.meta\.url/g
  ))
    requests.add(target);
  return requests;
}

function serverGraph(root, changes) {
  const roots = ["Server/src", "Server/test", "Server/scripts"];
  const files = paths(
    git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...roots)
  );
  const resolver = new ResolverFactory({
    extensions: [".ts", ".tsx", ".mjs", ".js", ".json"],
    extensionAlias: { ".js": [".ts", ".tsx", ".js"] },
    tsconfig: { configFile: path.join(root, "Server/tsconfig.json") },
  });
  const users = new Map();
  const guards = new Set();
  for (const file of files) {
    // 工作流检查由 node --test 独立收集，不属于 Bun 模块图。
    if (!source.test(file) || file.endsWith(".d.ts") || file.startsWith("Server/test/ci/"))
      continue;
    const absolute = path.join(root, file);
    const text = readFileSync(absolute, "utf8");
    // 目录扫描覆盖新文件。按路径读取的测试只在引用相应源码时额外加入，
    // 不能把仅在临时目录里读写夹具的整套部署回归算到每次玩法修改上。
    if (
      testFile.test(file) &&
      (/\b(?:readdirSync|globSync)\s*\(/.test(text) ||
        (/\b(?:readFileSync|readFile|Bun\.file)\s*\(/.test(text) &&
          changes.some((name) => text.includes(path.basename(name)))))
    )
      guards.add(file);
    for (const request of imports(file, text)) {
      if (!request.startsWith(".") && !request.startsWith("@/")) continue;
      const result = resolver.sync(path.dirname(absolute), request);
      if (!result.path) throw new Error(file + " 无法解析 " + request);
      const dependency = path.relative(root, result.path).replaceAll("\\", "/");
      if (!users.has(dependency)) users.set(dependency, new Set());
      users.get(dependency).add(file);
    }
  }
  return { users, guards };
}

async function relatedTests(root, pkg, changes) {
  if (changes.every((file) => testFile.test(file))) return changes;
  if (pkg === "Client") {
    const { relatedClientTests } = await import("../Client/scripts/related-tests.mjs");
    return relatedClientTests(root, changes);
  }
  const { users, guards } = serverGraph(root, changes);
  const tests = new Set(guards);
  for (const file of changes) {
    const queue = new Set([file]);
    let covered = false;
    for (const dependency of queue) {
      if (testFile.test(dependency)) {
        tests.add(dependency);
        covered = true;
      }
      for (const user of users.get(dependency) ?? []) queue.add(user);
    }
    if (!covered) throw new Error(file + " 没有关联单测");
  }
  return [...tests].sort();
}

/** 只有能追到测试的局部源码允许缩小范围。未知输入、删除、运行时入口一律保守处理。 */
export async function testPlan(root, files) {
  const plan = { docs: false, ci: false, e2e: false, stories: false, packages: [] };
  const changes = { Client: [], Server: [] };
  const full = {};
  for (const file of files) {
    if (/\.md$/i.test(file) || file === "scripts/CheckDocs.mjs") {
      plan.docs = true;
      continue;
    }
    if (
      /^scripts\/Test(?:Changed|Impact)\.mjs$|^Server\/test\/ci\/|^Client\/scripts\/related-tests\.mjs$/.test(
        file
      )
    ) {
      plan.ci = true;
      continue;
    }
    if (/^Client\/(?:e2e\/|playwright\.config\.ts$)/.test(file)) {
      plan.e2e = true;
      continue;
    }
    if (/^Client\/(?:\.storybook\/|src\/.*\.stories\.tsx$|scripts\/storybook-)/.test(file)) {
      plan.stories = true;
      continue;
    }
    if (file.startsWith("Client/src/stories/") && !testFile.test(file)) plan.stories = true;
    // 与 Client CI 补跑的跨端契约一致。只有这个文件影响该服务端用例。
    if (file === "Client/src/lib/BakaChannel.ts")
      changes.Server.push("Server/test/ShellContract.test.ts");
    if (
      file.startsWith(shared) ||
      /^Client\/(?:src\/data\/changelog\.json|public\/(?:\.well-known\/|llms\.txt))/.test(file)
    ) {
      full.Client = full.Server = file;
    } else if (/^(Client\/src|Server\/(?:src|test|scripts))\/.*\.tsx?$/.test(file)) {
      const pkg = file.split("/")[0];
      if (
        !existsSync(path.join(root, file)) ||
        file.endsWith(".d.ts") ||
        /^(Client\/src\/(?:test\/Setup|main)|Server\/src\/(?:Index|.*Worker))\.tsx?$/.test(file)
      )
        full[pkg] = file;
      else changes[pkg].push(file);
    } else if (file.startsWith("Client/")) {
      full.Client = file;
    } else if (/^(Server|Mobile|Desktop)\//.test(file)) {
      plan.ci = true;
      full.Server = file;
    } else {
      full.Client = full.Server = file;
      plan.ci = true;
    }
  }
  for (const pkg of ["Server", "Client"]) {
    const local = [...new Set(changes[pkg])];
    if (!full[pkg] && !local.length) continue;
    let tests;
    let reason = full[pkg];
    if (!reason) {
      try {
        tests = await relatedTests(root, pkg, local);
      } catch (error) {
        reason = error.message;
      }
    }
    const relative = (file) => "./" + file.slice(pkg.length + 1);
    plan.packages.push({
      name: pkg.toLowerCase(),
      tests: tests?.map(relative),
      lint: tests ? local.map(relative) : undefined,
      reason,
    });
  }
  return plan;
}

/** Windows 上 pnpm 转给包脚本时还要经过 cmd，按带引号的长度分批，不牵入无关套件。 */
export function fileBatches(files, limit = 7000) {
  const batches = [[]];
  let length = 0;
  for (const file of files) {
    const width = file.length + 3;
    if (length && length + width > limit) {
      batches.push([]);
      length = 0;
    }
    batches.at(-1).push(file);
    length += width;
  }
  return batches;
}
