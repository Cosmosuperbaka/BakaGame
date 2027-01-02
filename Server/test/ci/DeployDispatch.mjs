import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import {
  conditionOf,
  evaluate,
  job,
  readRepoFile,
  repoRoot,
  workflow,
} from "./support/Workflow.mjs";
import { BACKEND_GATE_JOBS, SERVER_JOB } from "../../scripts/DeploymentGate.mjs";

const deploy = parse(readRepoFile(".github/workflows/deploy.yml"));
const caller = job("backend-deploy");
const steps = deploy.jobs.deploy.steps;
const gateStep = steps.find((step) => step.id === "decide");
const names = [SERVER_JOB, ...BACKEND_GATE_JOBS];
const checks = names.map((name) => {
  const ids = Object.keys(workflow.jobs).filter((id) => job(id).name === name);
  assert.equal(ids.length, 1, `门禁作业「${name}」必须唯一`);
  return ids[0];
});
const push = { "github.event_name": "push", "github.ref": "refs/heads/main" };
const ready = {
  ...push,
  "cancelled()": false,
  "needs.changes.outputs.checks_only": "false",
  ...Object.fromEntries(["changes", ...checks].map((id) => [`needs.${id}.result`, "success"])),
};
const shouldDeploy = (values = {}) => evaluate(conditionOf(caller), { ...ready, ...values });

test("后端只有同一修订的获验部署和显式选择的手动部署，不再由推送抢跑", () => {
  assert.deepEqual(Object.keys(deploy.on).sort(), ["workflow_call", "workflow_dispatch"]);
  assert.equal(deploy.on.workflow_dispatch.inputs.ci_run_id.required, true);
  assert.deepEqual(Object.keys(deploy.on.workflow_dispatch.inputs), ["ci_run_id"]);
  assert.equal(caller.uses, "./.github/workflows/deploy.yml");
  assert.deepEqual(caller.permissions, { actions: "read", contents: "read" });
  assert.deepEqual([...caller.needs].sort(), ["changes", ...checks].sort());
  assert.equal(deploy.concurrency["cancel-in-progress"], false);
  assert.equal(steps[0].with.ref, "${{ github.sha }}");
  assert.equal(steps[1], gateStep);
  assert.equal(gateStep.if, undefined);
  assert.equal(gateStep["continue-on-error"], undefined);
  assert.equal(deploy.on.workflow_call.inputs.client_changed.type, "boolean");
  for (const changed of ["true", "false"])
    assert.equal(
      evaluate(caller.with.client_changed, { "needs.changes.outputs.client": changed }),
      changed === "true"
    );
});

test("只有主分支推送实际通过所有必过检查才发布，不等浏览器，纯测试不重启", () => {
  assert.equal(shouldDeploy(), true);
  assert.equal(shouldDeploy({ "cancelled()": true }), false);
  assert.equal(shouldDeploy({ "github.ref": "refs/heads/topic" }), false);
  for (const event of ["pull_request", "workflow_dispatch"])
    assert.equal(shouldDeploy({ "github.event_name": event }), false);
  for (const value of ["true", ""])
    assert.equal(shouldDeploy({ "needs.changes.outputs.checks_only": value }), false);
  for (const id of caller.needs) {
    for (const result of ["failure", "cancelled", "skipped", ""])
      assert.equal(
        shouldDeploy({ [`needs.${id}.result`]: result }),
        id === "knip" && result === "skipped",
        `${id}: ${result}`
      );
  }
  assert.ok(!caller.needs.includes("e2e"));
  assert.deepEqual(job("e2e").needs, ["changes"]);
});

test("主分支浏览器失败会告警并上传报告，PR 与手动运行仍失败", () => {
  const e2e = job("e2e");
  const warning = e2e.steps.find((step) => step.run?.includes("::warning::浏览器"));
  const report = e2e.steps.find((step) => step.name === "Upload Playwright report");
  assert.match(warning.run, /GITHUB_STEP_SUMMARY/);
  assert.equal(evaluate(conditionOf(report), { "cancelled()": false }), true);
  for (const event of ["push", "pull_request", "workflow_dispatch"]) {
    const context = { ...push, "github.event_name": event };
    assert.equal(evaluate(e2e["continue-on-error"], context), event === "push");
    for (const failed of [true, false])
      assert.equal(
        evaluate(conditionOf(warning), { ...context, "failure()": failed }),
        failed && event === "push"
      );
  }
});

// 在隔离的上下文运行实际的 github-script，只有列表读取可用，不创建工作流或连接部署环境。
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const verify = new AsyncFunction(
  "github",
  "context",
  "core",
  "process",
  "setTimeout",
  gateStep.with.script
);
const sha = "b".repeat(40);
const encodedManifest = (revision) =>
  Buffer.from(
    JSON.stringify({ devDependencies: { bun: revision === sha ? "1.2.3" : "1.2.2" } })
  ).toString("base64");
async function decide({
  event = "push",
  selected = "99",
  revision = sha,
  failed,
  mixed = false,
  missingManifest = false,
  rating,
} = {}) {
  const run = {
    path: ".github/workflows/ci.yml",
    name: "CI",
    event: "push",
    head_branch: "main",
    head_repository: { full_name: "owner/example" },
    head_sha: revision,
    created_at: new Date().toISOString(),
  };
  const id = event === "push" ? 12 : Number(selected);
  const github = {
    rest: {
      repos: {
        getContent: async (query) => {
          assert.deepEqual(query, {
            owner: "owner",
            repo: "example",
            path: "Server/package.json",
            ref: revision,
          });
          return {
            data: missingManifest
              ? []
              : { type: "file", encoding: "base64", content: `${encodedManifest(revision)}\n` },
          };
        },
      },
      actions: {
        getWorkflowRun: async ({ run_id }) => {
          assert.equal(run_id, id);
          return { data: { ...run, id } };
        },
      },
    },
    paginate: async (_, { run_id, filter }) => {
      assert.equal(run_id, id);
      assert.equal(filter, "latest");
      return [...names, "End-to-End Tests"].map((name) => ({
        name,
        status: "completed",
        conclusion: name === failed ? "failure" : "success",
      }));
    },
  };
  const output = {};
  let delay = 0;
  await verify(
    github,
    { eventName: event, runId: 12, sha, repo: { owner: "owner", repo: "example" } },
    {
      info() {},
      setSecret(value) {
        assert.equal(value, rating);
      },
      setOutput(key, value) {
        output[key] = value;
      },
    },
    {
      env: {
        GITHUB_WORKSPACE: pathToFileURL(repoRoot).href,
        SELECTED_RUN_ID: selected,
        CLIENT_CHANGED: String(mixed),
        CEE_TOURNAMENT_RATING_11: rating,
      },
    },
    (resolve, ms) => {
      delay += ms;
      resolve();
    }
  );
  return { output, delay };
}

test("只有显式设置了本届评分生效时间才传给发布步骤", async () => {
  const rating = "ABCDEFGH@1700000000000";
  assert.equal((await decide({ rating })).output.rating11, rating);
  assert.equal("rating11" in (await decide({ rating: "" })).output, false);
  await assert.rejects(decide({ rating: "not-a-window" }));
});

test("自动部署锁定当前推送并容忍浏览器失败，手动部署仍须通过同一门禁", async () => {
  const automatic = await decide({ failed: "End-to-End Tests" });
  assert.deepEqual(automatic, {
    output: {
      intent: "verified",
      revision: sha,
      run_id: "12",
      server_manifest: encodedManifest(sha),
    },
    delay: 0,
  });
  assert.ok((await decide({ mixed: true })).delay > 0);
  await assert.rejects(decide({ revision: "a".repeat(40) }), /not deployable/);
  for (const event of ["push", "workflow_dispatch"])
    for (const failed of names) await assert.rejects(decide({ event, failed }), /not deployable/);
  const manual = await decide({
    event: "workflow_dispatch",
    mixed: true,
    revision: "a".repeat(40),
  });
  assert.deepEqual(manual, {
    output: {
      intent: "manual",
      revision: "a".repeat(40),
      run_id: "99",
      server_manifest: encodedManifest("a".repeat(40)),
    },
    delay: 0,
  });
  for (const selected of ["", "0", "-1", "main", "1e2", "9007199254740992"])
    await assert.rejects(decide({ event: "workflow_dispatch", selected }), /Invalid CI run ID/);
  await assert.rejects(decide({ missingManifest: true }), /Server\/package\.json/);
});

test("获验依赖锁的导出、上传、下载与远端准备失败会阻断部署", () => {
  const required = (steps, name) => {
    const step = steps.find((entry) => entry.name === name);
    assert.ok(step, name);
    assert.equal(step["continue-on-error"], undefined);
    assert.equal(step.if, undefined);
    return step;
  };
  required(job("server").steps, "Run server coverage and export the npm-compatible runtime lock");
  const upload = required(job("server").steps, "Upload npm runtime lock");
  assert.equal(upload.with["if-no-files-found"], "error");
  const download = required(steps, "Fetch the verified npm runtime lock");
  assert.equal(download.with["run-id"], "${{ steps.decide.outputs.run_id }}");
  const setup = required(steps, "Set up Node for release staging");
  const stage = required(steps, "Stage the npm runtime lock for the container");
  assert.ok(steps.indexOf(setup) < steps.indexOf(stage));
  assert.equal(
    setup.uses,
    job("server").steps.find((entry) => entry.uses?.startsWith("actions/setup-node@")).uses
  );
  assert.equal(setup.with["node-version"], workflow.env.NODE_VERSION);
  assert.equal(stage.env.VERIFIED_SERVER_MANIFEST, "${{ steps.decide.outputs.server_manifest }}");
  assert.match(stage.run, /StageNpmLock\.mjs "\$LOCK" npm-lock-stage "\$MANIFEST"/);
  assert.match(stage.run, /NPM_BUN_VERSION=.*\.bunVersion/);
  required(steps, "Upload the npm runtime lock");
  for (const name of ["Prepare the runtime dependencies", "Deploy via SSH"]) {
    const step = required(steps, name);
    assert.equal(step.env.DEPLOY_REV, "${{ steps.decide.outputs.revision }}");
    assert.equal(step.env.DEPLOY_INTENT, "${{ steps.decide.outputs.intent }}");
    for (const key of ["NPM_BUN_VERSION", "NPM_PIN_VERIFY_B64", "RUNTIME_CHECK_B64"])
      assert.ok(step.with.envs.split(",").includes(key), key);
  }
});
