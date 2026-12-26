import assert from "node:assert/strict";
import test from "node:test";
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
    "Client/package.json",
    "pnpm-lock.yaml",
  ]) {
    assert.ok(expected.key.includes(input), input);
  }
  const outputs = expected.path.trim().split("\n");
  assert.deepEqual(outputs, [
    "Client/src/assets/fonts/cjk",
    "Client/src/assets/fonts/cjk.css",
    "Client/src/assets/fonts/cjk.manifest.json",
  ]);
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
