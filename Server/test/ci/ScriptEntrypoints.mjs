import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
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

test("从联接进入 Storybook 时，真实包目录和命令参数传入同一个入口", (t) => {
  const root = mkdtempSync(join(tmpdir(), "story-entry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const client = join(root, "Client");
  const link = join(root, "linked");
  const pkg = join(client, "node_modules", "storybook");
  mkdirSync(join(client, "scripts"), { recursive: true });
  mkdirSync(pkg, { recursive: true });
  copyFileSync(
    join(repoRoot, "Client", "scripts", "storybook.mjs"),
    join(client, "scripts", "storybook.mjs")
  );
  writeFileSync(
    join(pkg, "package.json"),
    JSON.stringify({ exports: { "./internal/bin/dispatcher": "./cli.mjs" } })
  );
  writeFileSync(
    join(pkg, "cli.mjs"),
    "console.log(JSON.stringify([process.cwd(), ...process.argv.slice(2)])); process.exitCode = 7;"
  );
  symlinkSync(client, link, process.platform === "win32" ? "junction" : "dir");
  for (const args of [
    ["build", "--output-dir", "out"],
    ["dev", "--no-open"],
  ]) {
    const run = spawnSync(process.execPath, [join(link, "scripts", "storybook.mjs"), ...args], {
      cwd: link,
      encoding: "utf8",
    });
    assert.equal(run.status, 7, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [realpathSync.native(client), ...args]);
  }
});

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
  const manifest = join(root, "target-package.json");
  writeFileSync(
    lock,
    JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { demo: "1.2.3" } } } })
  );
  assert.equal(run(lock, output).status, 1);
  writeFileSync(manifest, JSON.stringify({ devDependencies: { bun: "1.2.3" } }));
  const staged = run(lock, output, manifest);
  assert.equal(staged.status, 0, staged.stderr);
  assert.equal(JSON.parse(staged.stdout).staged, true);
  assert.equal(JSON.parse(staged.stdout).bunVersion, "1.2.3");
  assert.equal(readFileSync(join(output, "npm-pins.txt"), "utf8").trim(), "demo@1.2.3");

  writeFileSync(
    lock,
    JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { bun: "1.2.2" } } } })
  );
  const drift = run(lock, output, manifest);
  assert.notEqual(drift.status, 0);
  assert.match(drift.stderr, /Bun/);

  const module = await import(pathToFileURL(entry).href);
  assert.equal(typeof module.stage, "function");
  for (const bun of [undefined, 1, "", "latest", "^1.2.3", "1.2", "v1.2.3", "01.2.3", "1.2.3\n"]) {
    assert.throws(() => module.extractBunVersion({ devDependencies: { bun } }), /Bun/);
  }
});
