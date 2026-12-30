import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { conditionOf, evaluate, job, readRepoFile, stepsOf } from "./support/Workflow.mjs";

const chromium = "pnpm exec playwright install --with-deps --only-shell chromium";
const groups = [
  [
    "server",
    "Verify workflow gates, types and server lint",
    ["pnpm --filter server test:ci", "pnpm --filter server check", "pnpm --filter server lint"],
  ],
  [
    "server",
    "Run server coverage and export the npm-compatible runtime lock",
    [
      "node Server/scripts/ExportNpmLock.mjs --out Server/build/server-npm-lock.json --verify-install",
      "pnpm --filter server test:coverage",
    ],
  ],
  ["storybook", "Build Storybook and install Chromium", [chromium, "pnpm run build-storybook"]],
  ["e2e", "Build isolated client and install Chromium", [chromium, "node scripts/e2e-build.mjs"]],
];

for (const [job, name, commands] of groups) {
  test(`${name}：实际脚本等待所有任务，任一失败都不能被最后一条成功覆盖`, () => {
    const step = stepsOf(job).find((item) => item.name === name);
    assert.ok(step);
    assert.equal(step.if, undefined);
    assert.equal(step["continue-on-error"], undefined);
    assert.equal(step["working-directory"], job === "server" ? undefined : "Client");
    assert.equal(step.run.match(/& \w+=\$!/g)?.length, commands.length - 1);
    // 只模拟退出码，不联网安装浏览器或生成发布制品。命令拼错也要使测试失败。
    const stub = `
      PATH=/unavailable
      record() {
        printf '%s\\n' "$*"
        if [[ "$*" == "$FAIL" ]]; then return 23; fi
        return 0
      }
      pnpm() { record pnpm "$@"; }
      node() { record node "$@"; }
    `;
    for (const fail of ["", ...commands]) {
      const result = spawnSync("bash", ["--noprofile", "--norc", "-s"], {
        encoding: "utf8",
        timeout: 5000,
        env: { ...process.env, BASH_ENV: "", FAIL: fail },
        input: stub + step.run,
      });
      assert.equal(result.status, fail ? 23 : 0, `${fail}: ${result.error ?? result.stderr}`);
      assert.deepEqual(result.stdout.trim().split(/\r?\n/).sort(), [...commands].sort());
    }
  });
}

test("端到端回归先等构建和浏览器安装，再用同一份配置跑互补的两组", () => {
  const steps = stepsOf("e2e");
  const build = steps.findIndex(
    (step) => step.name === "Build isolated client and install Chromium"
  );
  const run = steps[build + 1];
  assert.equal(run.name, "Run Playwright E2E tests");
  assert.equal(run["working-directory"], "Client");
  assert.equal(run.if, undefined);
  const script = JSON.parse(readRepoFile("Client/package.json")).scripts["test:e2e"];
  const [compile, regression] = script.split(" && ");
  assert.ok(steps[build].run.includes(compile));
  assert.equal(run.run, `pnpm exec ${regression}` + ' "${{ matrix.select }}" "$ROOM_SPECS"');
  const strategy = job("e2e").strategy;
  assert.equal(strategy["fail-fast"], false);
  assert.deepEqual(strategy.matrix, {
    include: [
      { suite: "rooms", select: "--grep" },
      { suite: "pages", select: "--grep-invert" },
    ],
  });
  const rooms = new RegExp(run.env.ROOM_SPECS);
  assert.ok(rooms.test("chromium App.spec.ts 多人房间"));
  assert.ok(!rooms.test("chromium CEE.spec.ts 角色检索"));
  assert.ok(!rooms.test("chromium New.spec.ts 新文件提到 App.spec.ts 也不能误选"));
  const dataset = steps.find((step) => step.name === "Download bangumi data");
  const report = steps.find((step) => step.name === "Upload Playwright report");
  assert.ok(report.with.name.includes("${{ matrix.suite }}"));
  for (const { suite } of strategy.matrix.include) {
    assert.equal(evaluate(conditionOf(dataset), { "matrix.suite": suite }), suite === "pages");
  }
});
