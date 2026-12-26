import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { changedFiles, fileBatches, testPlan } from "../../../scripts/TestImpact.mjs";
import { repoRoot } from "./support/Workflow.mjs";

function fixture(t, files) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "test-impact-")));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const write = (file, content) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  git("init", "--quiet");
  for (const [file, content] of Object.entries(files)) write(file, content);
  git("add", "--", ...Object.keys(files));
  const commit = () =>
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.com",
      "commit",
      "--quiet",
      "--no-gpg-sign",
      "-m",
      "test(Core): 隔离夹具"
    );
  commit();
  return { root, write, git, commit };
}

test("改动集包含暂存、工作树与新文件，改名保留旧路径，指定基线也包含本地修改", (t) => {
  const { root, write, git, commit } = fixture(t, {
    "Server/test/Old.test.ts": "",
    "工作 目录/说明.md": "",
    "Client/src/A.ts": "",
    ".gitignore": "*.log\n",
  });
  write("Client/src/A.ts", "export {}");
  git("add", "--", "Client/src/A.ts");
  commit();
  renameSync(join(root, "Server/test/Old.test.ts"), join(root, "Server/test/New.test.ts"));
  git("add", "--", "Server/test/Old.test.ts", "Server/test/New.test.ts");
  write("工作 目录/说明.md", "文档");
  write("Client/src/New.ts", "export {}");
  write("ignored.log", "忽略");
  const current = [
    "Client/src/New.ts",
    "Server/test/New.test.ts",
    "Server/test/Old.test.ts",
    "工作 目录/说明.md",
  ];
  assert.deepEqual(changedFiles(root), current);
  assert.deepEqual(changedFiles(root, "HEAD~1"), ["Client/src/A.ts", ...current]);
});

test("服务端追踪转出、类型、动态导入、Worker 与环，保留源码守卫，排除无关夹具", async (t) => {
  const { root } = fixture(t, {
    "Server/tsconfig.json": "{}",
    "Server/src/A.ts": 'import "./B"; export const value = 1; export type A = string;',
    "Server/src/B.ts": 'export * from "./A";',
    "Server/src/IndexOfA.ts": 'export { value } from "./B";',
    "Server/src/Sub.ts": 'import "./A";',
    "Server/src/Load.ts": 'new Worker(new URL("./Sub.ts", import.meta.url));',
    "Server/test/Use.test.ts": 'import { value } from "../src/IndexOfA";',
    "Server/test/Async.test.ts": 'const 提示 = "中文"; await import("../src/B");',
    "Server/test/Types.test.ts": 'import type { A } from "../src/A";',
    "Server/test/Worker.test.ts": 'import "../src/Load";',
    "Server/test/Source.test.ts": 'readFileSync("../src/A.ts");',
    "Server/test/Scan.test.ts": 'readdirSync("../src");',
    "Server/test/Other.test.ts": "export {};",
    "Server/scripts/Unrelated.test.ts": 'readFileSync("fixture.json");',
    "Server/test/ci/Fixture.mjs": 'new URL("./NotABunModule.ts", import.meta.url);',
  });
  const [entry] = (await testPlan(root, ["Server/src/A.ts"])).packages;
  assert.equal(entry.name, "server");
  assert.deepEqual(
    entry.tests,
    ["Async", "Scan", "Source", "Types", "Use", "Worker"].map(
      (name) => "./test/" + name + ".test.ts"
    )
  );
  assert.deepEqual(entry.lint, ["./src/A.ts"]);
});

test("本地依赖记录能识别懒加载，冷缓存和无命中回退，新测试与直接读源码的测试不漏选", async (t) => {
  const { root, write } = fixture(t, {
    "Client/package.json": '{"type":"module"}',
    "Client/src/Lazy.ts": "export const value = 42;",
    "Client/src/Unrelated.ts": "export {};",
    "Client/src/Use.test.ts":
      'test("use", async () => expect((await import("./Lazy")).value).toBe(42));',
    "Client/src/Static.test.ts": 'test("static", () => expect(1).toBe(1));',
    "Client/src/Guard.test.ts":
      'import { readdirSync } from "node:fs"; test("scan", () => expect(readdirSync("src")).toContain("Lazy.ts"));',
  });
  const planFor = async (...files) => (await testPlan(root, files)).packages[0];
  const lazy = "Client/src/Lazy.ts";
  assert.equal((await planFor(lazy)).tests, undefined);
  const require = createRequire(join(repoRoot, "Client/package.json"));
  const bin = join(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
  execFileSync(
    process.execPath,
    [bin, "run", "--globals", "--experimental.recordDependencies", "--maxWorkers=1"],
    {
      cwd: join(root, "Client"),
      timeout: 30_000,
    }
  );
  assert.deepEqual((await planFor(lazy)).tests, ["./src/Guard.test.ts", "./src/Use.test.ts"]);
  write("Client/src/New.test.ts", 'test("new", () => {});');
  assert.deepEqual((await planFor(lazy)).tests, [
    "./src/Guard.test.ts",
    "./src/New.test.ts",
    "./src/Use.test.ts",
  ]);
  assert.equal((await planFor(lazy, "Client/src/Unrelated.ts")).tests, undefined);
});

test("分批传参不遗漏、不重复、不拆开带空格和中文的文件名", () => {
  const files = ["./Room.test.ts", "./带 空格.test.ts", "./App.test.ts"];
  assert.deepEqual(
    fileBatches(files, 22),
    files.map((file) => [file])
  );
  assert.deepEqual(fileBatches(files), [files]);
  assert.deepEqual(fileBatches([]), [[]]);
});

test("预览不启动包脚本，包脚本失败时保留退出码并停止后续检查", (t) => {
  const { root, write } = fixture(t, { "package.json": "{}" });
  const command = join(repoRoot, "scripts/TestChanged.mjs");
  const pnpm = join(root, "pnpm.mjs");
  write("pnpm.mjs", "console.log(JSON.stringify(process.argv.slice(2))); process.exit(17);");
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [command, "--verify", ...args, "Server/test/CEERankedRating.test.ts"],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, npm_execpath: pnpm },
      }
    );
  const preview = run("--list");
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /类型检查/);
  const failure = run();
  assert.equal(failure.status, 17, failure.stderr);
  assert.ok(
    failure.stdout.includes('["--filter","server","test","./test/CEERankedRating.test.ts"]')
  );
  assert.doesNotMatch(failure.stdout, /类型检查/);
});

test("解析客户端用例不能把 Vite 的开发环境传给后续生产构建", (t) => {
  const { root, write } = fixture(t, { "package.json": "{}" });
  const env = { ...process.env, npm_execpath: join(root, "pnpm.mjs") };
  delete env.NODE_ENV;
  write("pnpm.mjs", "if (process.env.NODE_ENV) process.exit(23); console.log(process.argv[4]);");
  const result = spawnSync(
    process.execPath,
    [join(repoRoot, "scripts/TestChanged.mjs"), "--verify", "Client/src/lib/Changelog.ts"],
    { cwd: root, encoding: "utf8", env, timeout: 30_000 }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^build\r?$/m);
});

test("任一源码没有测试、解析失败或删除时回到所属包完整单测，不接受空列表", async (t) => {
  const { root, write } = fixture(t, {
    "Server/tsconfig.json": "{}",
    "Server/src/Used.ts": "export {};",
    "Server/test/Used.test.ts": 'import "../src/Used";',
    "Server/src/Alone.ts": "export {};",
  });
  for (const [file, content, reason] of [
    ["Alone", "export {};", /没有关联/],
    ["Broken", 'import "./Missing";', /无法解析/],
    ["Broken", "export const =", /解析失败/],
    ["Broken", "import(name);", /动态导入/],
    ["Deleted", null, /Deleted/],
  ]) {
    const name = "Server/src/" + file + ".ts";
    if (content !== null) write(name, content);
    const plan = await testPlan(root, ["Server/src/Used.ts", name]);
    assert.equal(plan.packages.length, 1);
    assert.equal(plan.packages[0].tests, undefined);
    assert.match(plan.packages[0].reason, reason);
  }
});

test("工具链和共享协议触发两端，纯文档、故事、浏览器与工作流测试分别路由", async () => {
  for (const file of [
    "Server/src/shared/Values.ts",
    "pnpm-lock.yaml",
    "package.json",
    ".github/workflows/ci.yml",
  ]) {
    const { packages } = await testPlan(".", [file]);
    assert.deepEqual(
      packages.map(({ name }) => name),
      ["server", "client"]
    );
    assert.ok(packages.every((item) => item.tests === undefined));
  }
  const plan = await testPlan(".", [
    "Agents/Testing.md",
    "Server/test/ci/Example.mjs",
    "Client/src/Example.stories.tsx",
    "Client/e2e/Example.spec.ts",
  ]);
  assert.deepEqual(plan, { docs: true, ci: true, stories: true, e2e: true, packages: [] });
});

test("单改测试文件只运行自身，入口与声明文件不能退化成零条测试", async (t) => {
  const { root } = fixture(t, {
    "Client/src/Unit.test.tsx": "export {};",
    "Client/src/test/Setup.ts": "export {};",
    "Client/src/vite-env.d.ts": "export {};",
  });
  const { packages } = await testPlan(root, ["Client/src/Unit.test.tsx"]);
  assert.deepEqual(packages[0].tests, ["./src/Unit.test.tsx"]);
  for (const path of [
    "Client/src/test/Setup.ts",
    "Client/src/vite-env.d.ts",
    "Client/vitest.config.ts",
  ])
    assert.equal((await testPlan(root, [path])).packages[0].tests, undefined);
});

test("页面与壳的交接约束同时由两端检查，共用故事夹具会触发故事检查", async (t) => {
  const unit = "Client/src/stories/fixtures/Guard.test.ts";
  const { root } = fixture(t, {
    "Client/src/lib/BakaChannel.ts": "export {};",
    [unit]: "export {};",
  });
  const { packages } = await testPlan(root, ["Client/src/lib/BakaChannel.ts"]);
  assert.deepEqual(
    packages.map((pkg) => pkg.name),
    ["server", "client"]
  );
  assert.deepEqual(packages[0].tests, ["./test/ShellContract.test.ts"]);
  assert.equal((await testPlan(root, ["Client/src/stories/fixtures/A.ts"])).stories, true);
  const plan = await testPlan(root, [unit]);
  assert.equal(plan.stories, false);
  assert.deepEqual(plan.packages[0].tests, ["./src/stories/fixtures/Guard.test.ts"]);
});
