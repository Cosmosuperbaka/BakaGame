import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { changedFiles, fileBatches, testPlan } from "./TestImpact.mjs";

const root = path.resolve(import.meta.dirname, "..");
// Vitest 加载 Vite 配置时可能给当前进程设置 NODE_ENV=development。
// 后续包脚本必须拿到调用者原本的环境，尤其不能让生产构建打入开发版 React。
const taskEnv = { ...process.env };
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: "string" },
    list: { type: "boolean" },
    verify: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help) {
  console.log(
    [
      "pnpm test:changed [--base <分支或提交> | 文件…] [--list]",
      "pnpm verify:changed 加跑所属包类型检查和改动文件 lint，客户端产品改动还会构建。",
      "默认比较 HEAD 与工作树（含暂存和未跟踪）。--base 从共同祖先算，点名文件时只看指定路径。",
      "--list 仅预览。覆盖率、构建与完整浏览器回归仍由 pnpm verify 和 CI 执行。",
    ].join("\n")
  );
  process.exit(0);
}
if (values.base && positionals.length) throw new Error("不能同时指定 --base 和文件");
const files = positionals.length
  ? positionals.map((file) => {
      const name = path.relative(root, path.resolve(root, file)).replaceAll("\\", "/");
      if (!name || name === ".." || name.startsWith("../") || path.isAbsolute(name))
        throw new Error("请指定仓库内的文件：" + file);
      return name;
    })
  : changedFiles(root, values.base);
if (!files.length) {
  console.log("工作树没有改动，未运行测试。已提交的改动可用 --base HEAD~1 检查。");
  process.exit(0);
}

function run(label, executable, args) {
  console.log("\n▶ " + label);
  if (values.list) return;
  const child = spawnSync(executable, args, { cwd: root, stdio: "inherit", env: taskEnv });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

// 由 pnpm 解析工作区二进制和转发参数，不拼接 shell 命令。
function task(name, args, label) {
  const pnpm = taskEnv.npm_execpath;
  if (!values.list && !pnpm) throw new Error("请使用 pnpm test:changed 或 pnpm verify:changed");
  run(label, process.execPath, [pnpm, "--filter", name, ...args]);
}

const plan = await testPlan(root, files);
console.log("按 " + files.length + " 个改动文件选择检查。");
if (plan.docs) run("文档检查", process.execPath, ["scripts/CheckDocs.mjs"]);
if (plan.ci) task("server", ["test:ci"], "工作流与工具链检查");
for (const { name, tests, reason } of plan.packages) {
  const scope = tests ? tests.length + " 个相关测试文件" : "完整单测（" + reason + "）";
  for (const batch of fileBatches(tests ?? []))
    task(name, ["test", ...batch], name + " · " + scope);
  if (values.list && tests) console.log(tests.join("\n"));
}

// 只改用例时才按文件缩小浏览器回归。改了共用夹具、产品代码或删除用例，仍走完整入口。
const only = (pattern) =>
  files.every((file) => pattern.test(file) && existsSync(path.join(root, file)));
if (plan.e2e) {
  if (only(/^Client\/e2e\/[\w-]+\.spec\.ts$/)) {
    const main = files.filter((file) => file !== "Client/e2e/SongLyrics.spec.ts");
    if (main.length) {
      task("client", ["exec", "node", "scripts/e2e-build.mjs"], "隔离生产构建");
      const specs = main.map((file) => path.basename(file).replaceAll(".", "\\.") + "$");
      task("client", ["exec", "playwright", "test", ...specs], "浏览器回归 · " + main.join("、"));
    } else {
      task("client", ["check"], "client · 类型检查");
      task("client", ["fonts:build"], "准备歌词夹具字体");
    }
    if (main.length < files.length) task("client", ["test:lyrics"], "歌词浏览器回归");
  } else task("client", ["test:e2e"], "隔离浏览器回归");
}
if (plan.stories) {
  task("client", ["build-storybook"], "构建 Storybook");
  if (only(/^Client\/src\/.*\.stories\.tsx$/)) {
    const sources = files.flatMap((file) => ["--source", file.slice("Client/".length)]);
    task("client", ["storybook:health", ...sources], "检查故事 · " + files.join("、"));
  } else task("client", ["storybook:health"], "检查全部故事");
}
if (values.verify) {
  if ((plan.e2e || plan.stories) && !plan.packages.some(({ name }) => name === "client"))
    plan.packages.push({ name: "client" });
  for (const { name, lint, reason } of plan.packages) {
    const build =
      name === "client" && (reason || lint?.some((file) => !/\.(test|spec)\.tsx?$/.test(file)));
    if (build && !plan.e2e) {
      task(name, ["build"], "client · 类型检查与生产构建");
      task(name, ["check:bundle"], "client · 首屏包体检查");
    } else if (name !== "client" || !plan.e2e) task(name, ["check"], name + " · 类型检查");
    const scoped =
      name === "client" && (plan.e2e || plan.stories)
        ? files
            .filter(
              (file) => /^Client\/.*\.(?:tsx?|mjs)$/.test(file) && existsSync(path.join(root, file))
            )
            .map((file) => "./" + file.slice("Client/".length))
        : lint;
    if (!reason && scoped?.length) {
      const lintArgs = name === "server" ? ["lint"] : ["exec", "eslint"];
      for (const batch of fileBatches(scoped))
        task(name, [...lintArgs, ...batch], name + " · 改动文件 lint");
    } else task(name, ["lint"], name + " · 完整 lint");
  }
}
