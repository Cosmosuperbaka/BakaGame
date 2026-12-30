import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { repoRoot } from "./support/Workflow.mjs";

test("发布脚本经目录联接执行也必须检查参数、写出产物，导入时不应执行", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "script-entry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const real = join(root, "scripts");
  const link = join(root, "linked");
  const file = "StageNpmLock.mjs";
  mkdirSync(real);
  copyFileSync(join(repoRoot, "Server", "scripts", file), join(real, file));
  symlinkSync(real, link, process.platform === "win32" ? "junction" : "dir");
  const entry = join(link, file);
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: "utf8" });

  const missing = run();
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /用法/);

  const lock = join(root, "lock.json");
  const output = join(root, "out");
  writeFileSync(
    lock,
    JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { demo: "1.2.3" } } } })
  );
  const staged = run(lock, output);
  assert.equal(staged.status, 0, staged.stderr);
  assert.equal(JSON.parse(staged.stdout).staged, true);
  assert.equal(readFileSync(join(output, "npm-pins.txt"), "utf8").trim(), "demo@1.2.3");

  const module = await import(pathToFileURL(entry).href);
  assert.equal(typeof module.stage, "function");
});
