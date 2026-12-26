import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import { readRepoFile, repoRoot } from "./support/Workflow.mjs";

test("服务端 lint 在真实反例中拦住类型、复杂度、文件名和脚本错误", (t) => {
  // 规则按配置所在目录匹配。复制到独立工程才能检测 test / scripts 的例外是否越界。
  const temp = join(repoRoot, "test-results");
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, "server-lint-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (name, source) => {
    const path = join(cwd, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  };
  write(".oxlintrc.json", readRepoFile("Server/.oxlintrc.json"));
  write("tsconfig.json", readRepoFile("Server/tsconfig.json"));
  write(
    "src/bad-name.ts",
    [
      "export async function broken(n: number) {",
      "  Promise.resolve(n);",
      "  [n].forEach(async () => { await Promise.resolve(n) });",
      "  await n;",
      "  String({});",
      "  if (n) throw 1;",
      "  return Promise.reject('oops');",
      "}",
      "class Counter { value = 1; read() { return this.value } }",
      "export const unbound = new Counter().read;",
      "export const unsafe: any = 0;",
      "export function deep(n: number) {" +
        "if (n) {".repeat(7) +
        "return 1;" +
        "}".repeat(7) +
        "}",
    ].join("\n")
  );
  write("scripts/Build.mjs", "export const value = missingName;");
  write("scripts/Check.ts", "export async function check() { await 1; }");
  write(
    "test/Guard.test.ts",
    "export async function check(n: any) { await 1; Promise.resolve(n); }"
  );
  write("scripts/Guard.test.ts", "export async function check(n: any) { await 1; return n; }");
  write("integration/Smoke.ts", "export async function smoke() { await 1; }");

  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve("oxlint/package.json")), "bin/oxlint");
  const result = spawnSync(process.execPath, [cli, "--no-ignore=vcs", "--format=json", "."], {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  const { diagnostics } = JSON.parse(result.stdout);
  const rules = (file) =>
    diagnostics
      .filter((entry) => entry.filename.replaceAll("\\", "/") === file)
      .map((entry) => entry.code)
      .sort();
  assert.deepEqual(rules("src/bad-name.ts"), [
    "check-file(filename-naming-convention)",
    "sonarjs(cognitive-complexity)",
    "typescript(await-thenable)",
    "typescript(no-base-to-string)",
    "typescript(no-explicit-any)",
    "typescript(no-floating-promises)",
    "typescript(no-misused-promises)",
    "typescript(only-throw-error)",
    "typescript(prefer-promise-reject-errors)",
    "typescript(unbound-method)",
  ]);
  assert.deepEqual(rules("scripts/Build.mjs"), ["eslint(no-undef)"]);
  assert.deepEqual(rules("scripts/Check.ts"), ["typescript(await-thenable)"]);
  assert.deepEqual(rules("test/Guard.test.ts"), ["typescript(no-floating-promises)"]);
  assert.deepEqual(rules("scripts/Guard.test.ts"), []);
  assert.deepEqual(rules("integration/Smoke.ts"), []);
});
