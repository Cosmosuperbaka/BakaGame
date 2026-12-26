import assert from "node:assert/strict";
import test from "node:test";
import { fontCacheKey } from "../../../scripts/FontCacheKey.mjs";
import { readRepoFile, stepsOf } from "./support/Workflow.mjs";

test("字体缓存只由一个作业写入，所有消费者在独立构建前恢复同一组受校验产物", () => {
  let expected;
  for (const [job, build] of [
    ["client", "Build client"],
    ["android", "Build client assets"],
    ["e2e", "Build isolated client and install Chromium"],
    ["storybook", "Build Storybook and install Chromium"],
  ]) {
    const steps = stepsOf(job);
    const caches = steps.filter(
      (step) =>
        step.uses?.startsWith("actions/cache") &&
        step.with?.path?.includes("Client/src/assets/fonts/")
    );
    assert.equal(caches.length, 1, job);
    const [cache] = caches;
    const key = steps.find((step) => step.id === "font_inputs");
    const install = steps.find((step) => step.run === "pnpm install --frozen-lockfile");
    assert.ok(install && key, job);
    assert.ok(
      steps.indexOf(install) < steps.indexOf(key) && steps.indexOf(key) < steps.indexOf(cache)
    );
    assert.equal(key.run, 'node scripts/FontCacheKey.mjs >> "$GITHUB_OUTPUT"');
    assert.equal(key.if, undefined);
    assert.equal(
      cache.uses.split("@")[0],
      job === "client" ? "actions/cache" : "actions/cache/restore"
    );
    expected ??= cache.with;
    assert.deepEqual(cache.with, expected, job);
    const compile = steps.find((step) => step.name === build);
    assert.ok(steps.indexOf(cache) < steps.indexOf(compile), job);
    assert.equal(compile.if, undefined, "不能因命中缓存而跳过构建");
  }
  assert.equal(expected["restore-keys"], undefined, "字体只允许精确匹配");
  assert.ok(expected.key.includes("hashFiles("));
  for (const input of [
    "Client/scripts/*font*.mjs",
    "Client/public/assets/fonts/**",
    "scripts/FontCacheKey.mjs",
    "steps.font_inputs.outputs.key",
    "pnpm-workspace.yaml",
  ]) {
    assert.ok(expected.key.includes(input), input);
  }
  assert.doesNotMatch(expected.key, /Client\/package\.json|pnpm-lock\.yaml/);
  const outputs = expected.path.trim().split("\n");
  assert.deepEqual(outputs, [
    "Client/src/assets/fonts/cjk",
    "Client/src/assets/fonts/cjk.css",
    "Client/src/assets/fonts/cjk.manifest.json",
  ]);
});

test("字体生成输入、工具与间接依赖改变时重建，改别的工具不失效", () => {
  const inputs = { inputHash: "source", toolVersions: { font: "1" } };
  const lock = {
    lockfileVersion: "9.0",
    importers: { Client: { devDependencies: { font: { specifier: "1", version: "1" } } } },
    packages: {
      "font@1": { resolution: { integrity: "tool" } },
      "codec@2": { resolution: { integrity: "nested" } },
      "optional@3": { resolution: { integrity: "optional" } },
    },
    snapshots: {
      "font@1": { dependencies: { codec: "2" } },
      "codec@2": { optionalDependencies: { optional: "3" } },
      "optional@3": { dependencies: { font: "1" } },
    },
  };
  const expected = fontCacheKey(inputs, lock);
  assert.match(expected, /^[0-9a-f]{64}$/);
  lock.importers.Client.devDependencies.lint = { version: "2" };
  lock.snapshots["lint@2"] = {};
  assert.equal(fontCacheKey(inputs, lock), expected);
  assert.notEqual(fontCacheKey({ ...inputs, inputHash: "changed" }, lock), expected);
  for (const pkg of Object.values(lock.packages)) {
    const original = pkg.resolution.integrity;
    pkg.resolution.integrity = "replaced";
    assert.notEqual(fontCacheKey(inputs, lock), expected);
    pkg.resolution.integrity = original;
  }
  // 无法识别的间接依赖回退整份锁，之后即使无关改动也不复用旧产物。
  delete lock.snapshots["codec@2"];
  const fallback = fontCacheKey(inputs, lock);
  assert.notEqual(fallback, expected);
  lock.snapshots["lint@3"] = {};
  assert.notEqual(fontCacheKey(inputs, lock), fallback);
});

test("跨检出复用格式缓存仍检查全仓，并按内容识别变化", () => {
  const script = JSON.parse(readRepoFile("package.json")).scripts["format:check"];
  assert.match(script, /--check \.(?: |$)/);
  assert.match(script, /--cache-strategy content/);
  const steps = stepsOf("format");
  const cache = steps.find((step) => step.uses?.startsWith("actions/cache@"));
  assert.ok(cache);
  assert.equal(cache.with.key, cache.with["restore-keys"].trim() + "${{ github.sha }}");
  for (const file of ["pnpm-lock.yaml", "prettier.config.mjs", ".prettierignore"]) {
    assert.ok(cache.with.key.includes(file), file);
  }
  const check = steps.find((step) => step.run === "pnpm format:check");
  assert.ok(steps.indexOf(cache) < steps.indexOf(check));
  assert.equal(check.if, undefined);
});
