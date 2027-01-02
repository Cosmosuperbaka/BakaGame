import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { mkdtemp, rm, access, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isolatedEnvironment, availablePort, startIsolatedServer } from "./IsolatedServer";
import { UNIFIED_WS_PATH } from "../src/transport/UnifiedSocket";
import {
  probeDeployment,
  HEALTH_QUOTA_REQUESTS,
  HEALTH_QUOTA_SHARE,
  HEALTH_WINDOW_MS,
  HEALTH_MIN_INTERVAL_MS,
} from "./DeploymentProbe";
// @ts-expect-error Node workflow helper intentionally remains native ESM JavaScript.
import * as deploymentGate from "./DeploymentGate.mjs";

const { deploymentRatingWindow, deploymentRevision, deploymentWaitMs } = deploymentGate;
// @ts-expect-error Node helper intentionally remains native ESM JavaScript.
import { stage as stageNpmLock, DEFAULT_MAX_B64_CHARS } from "./StageNpmLock.mjs";

/** 部署作业里带内嵌脚本的有两步，按步骤名定位，不按「第一个带 script 的」。 */
const DEPLOY_STEP = "Deploy via SSH";
const UPLOAD_STEP = "Upload the npm runtime lock";
const PREPARE_STEP = "Prepare the runtime dependencies";

const repository = "Cosmosuperbaka/BakaGame";
const run = {
  path: ".github/workflows/ci.yml",
  name: "CI",
  event: "push",
  head_branch: "main",
  status: "completed",
  conclusion: "success",
  head_sha: "a".repeat(40),
  head_repository: { full_name: repository },
};
// 门禁只认后端必过的几道检查：客户端、Storybook 与壳打包失败或仍在跑都不挡后端部署。
const jobs = [
  { name: "Server CI", status: "completed", conclusion: "success" },
  { name: "Shutdown Smoke", status: "completed", conclusion: "success" },
  { name: "End-to-End Tests", status: "completed", conclusion: "success" },
  { name: "Docs Check", status: "completed", conclusion: "success" },
  { name: "Format Check", status: "completed", conclusion: "success" },
  { name: "Dependency Audit", status: "completed", conclusion: "success" },
  { name: "Knip", status: "completed", conclusion: "skipped" },
  { name: "Client CI", status: "completed", conclusion: "failure" },
  { name: "Desktop Build (Tauri · Windows)", status: "in_progress", conclusion: null },
];
const withJob = (name: string, patch: Record<string, unknown>) =>
  jobs.map((job) => (job.name === name ? { ...job, ...patch } : job));
test("门禁仅接受同仓 main push 的获验完整 SHA，手动选择不能绕过", () => {
  expect(deploymentRevision(run, jobs, repository)).toBe(run.head_sha);
  // 整条 CI 还没跑完、或因客户端失败而整体失败，只要后端必过项全绿就能部署。
  for (const patch of [{ status: "in_progress", conclusion: null }, { conclusion: "failure" }])
    expect(deploymentRevision({ ...run, ...patch }, jobs, repository)).toBe(run.head_sha);
  for (const patch of [
    { path: ".github/workflows/other.yml" },
    { event: "pull_request" },
    { head_branch: "other" },
    { head_repository: { full_name: "fork/BakaGame" } },
    { head_sha: "main" },
  ]) {
    expect(deploymentRevision({ ...run, ...patch }, jobs, repository)).toBeNull();
  }
  for (const name of [
    "Server CI",
    "Shutdown Smoke",
    "Docs Check",
    "Format Check",
    "Dependency Audit",
    "Knip",
  ]) {
    const skipped = withJob(name, { conclusion: "skipped" });
    expect(deploymentRevision(run, skipped, repository)).toBe(
      name === "Knip" ? run.head_sha : null
    );
    for (const conclusion of ["failure", "cancelled", "timed_out", "neutral", null])
      expect(deploymentRevision(run, withJob(name, { conclusion }), repository)).toBeNull();
    for (const status of ["in_progress", "queued", "waiting", undefined])
      expect(deploymentRevision(run, withJob(name, { status }), repository)).toBeNull();
    expect(
      deploymentRevision(
        run,
        jobs.filter((job) => job.name !== name),
        repository
      )
    ).toBeNull();
    expect(
      deploymentRevision(run, [...jobs, jobs.find((job) => job.name === name)], repository)
    ).toBeNull();
  }
  expect(deploymentRevision(run, [], repository)).toBeNull();
  for (const conclusion of ["failure", "cancelled", "skipped", null])
    expect(deploymentRevision(run, withJob("End-to-End Tests", { conclusion }), repository)).toBe(
      run.head_sha
    );
  expect(
    deploymentRevision(
      run,
      jobs.filter((job) => job.name !== "End-to-End Tests"),
      repository
    )
  ).toBe(run.head_sha);
});

test("仅同批前后端推送补齐前端构建时间，慢检查、重跑与异常时钟不再等", () => {
  const start = "2026-01-01T00:00:00Z";
  const now = Date.parse(start);
  const wait = deploymentWaitMs(start, true, now);
  expect(wait).toBeGreaterThan(0);
  expect(wait).toBeLessThan(120_000);
  expect(deploymentWaitMs(start, false, now)).toBe(0);
  expect(deploymentWaitMs(start, true, now + 10_000)).toBe(wait - 10_000);
  expect(deploymentWaitMs(start, true, now + wait)).toBe(0);
  expect(deploymentWaitMs(start, true, now + 300_000)).toBe(0);
  expect(deploymentWaitMs(start, true, now - 1)).toBe(0);
  expect(deploymentWaitMs("invalid", true, now)).toBe(0);
});

test("main 推进后仍 fetch/reset 获验 SHA，数据下载经 manifest 校验", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "bakagame-git-fixture-"));
  const git = (...args: string[]) => {
    return execFileSync("git", args, {
      cwd: directory,
      encoding: "utf-8",
      timeout: 5_000,
      env: {
        ...isolatedEnvironment(process.env, 1, directory, "git-fixture"),
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      },
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  };
  try {
    git("init", "-b", "main");
    git("config", "user.name", "fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "A");
    const sha = git("rev-parse", "HEAD");
    const revision = deploymentRevision({ ...run, head_sha: sha }, jobs, repository);
    git("-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "B");
    expect(git("rev-parse", "main")).not.toBe(sha);
    git("remote", "add", "origin", directory);
    git("fetch", "--no-tags", "origin", revision);
    git("reset", "--hard", revision);
    expect(git("rev-parse", "HEAD")).toBe(sha);
    const workflow = await Bun.file(
      path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")
    ).text();
    expect(workflow).toContain('REF="$DEPLOY_REV"');
    expect(workflow).toContain('git reset --hard "$DEPLOY_REV"');
    expect(workflow).not.toContain("origin/$REF");
    // 数据实体不再随代码分发：部署绝不搬走/替换服务器上的库（后端在持续更新它），
    // 只有「缺库 + 清单提供 dataset」时才按基线补发——下载地址取自 runner 从 manifest
    // 解析的变量，脚本只做格式校验、落盘按 sha256 兜底，数据引用同样不可被移动引用替换。
    expect(workflow).toContain('check_url "$BG_DATA_URL"');
    expect(workflow).toContain('"$(want_url "$b")"');
    expect(workflow).toContain("保留服务器现有数据库");
    expect(workflow).toContain("DATA_SYNC");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);

test("赛事 Rating 发布前校验单届窗口，只有部署步骤接收已校验的值", async () => {
  const active = "ABCD2345@1700000000000";
  const closed = active + "-1700000000100";
  const now = 1700000000101;
  for (const raw of [undefined, "", active, closed])
    expect(deploymentRatingWindow(raw, now)).toBe(raw ?? "");
  for (const raw of [
    "*",
    "ABCD2340@1700000000000",
    active + "\n",
    active + "\nX=1",
    active + "-1699999999999",
    active + "-1700000000000",
    active + "-1700000000102",
    "ABCD2345@1700000000102",
  ])
    expect(() => deploymentRatingWindow(raw, now)).toThrow("无效的赛事 Rating 发布配置");

  const workflow = Bun.YAML.parse(
    await Bun.file(path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")).text()
  ) as {
    jobs: {
      deploy: {
        steps: {
          id?: string;
          name: string;
          env?: Record<string, string>;
          with?: { envs?: string; script?: string };
        }[];
      };
    };
  };
  const steps = workflow.jobs.deploy.steps;
  const gate = steps.find((step) => step.id === "decide")!;
  expect(gate.env?.CEE_TOURNAMENT_RATING_11).toBe("${{ vars.CEE_TOURNAMENT_RATING_11 }}");
  expect(gate.with?.script).toContain(
    "gate.deploymentRatingWindow(process.env.CEE_TOURNAMENT_RATING_11)"
  );
  expect(gate.with?.script).toContain("core.setOutput('rating11', rating)");
  const receives = steps.filter((step) =>
    step.with?.envs?.split(",").includes("CEE_TOURNAMENT_RATING_11")
  );
  expect(receives.map((step) => step.name)).toEqual([DEPLOY_STEP]);
  expect(receives[0].env?.CEE_TOURNAMENT_RATING_11).toBe("${{ steps.decide.outputs.rating11 }}");
});

test("部署数据变量在写入侧与转发侧同名（GITHUB_ENV 大小写敏感）", async () => {
  const workflow = await Bun.file(
    path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")
  ).text();
  // 写入 $GITHUB_ENV 的名称必须与 appleboy envs 转发名完全一致：Linux 环境变量大小写敏感，
  // 曾经以 BG_CHAR_url 写入、以 BG_CHAR_URL 转发，真实部署在脚本首行校验即中止。
  const writes = workflow.match(/echo "\$\{var\}_[A-Za-z]+=/g) ?? [];
  expect(writes).toEqual(['echo "${var}_URL=', 'echo "${var}_SHA=', 'echo "${var}_SIZE=']);
  // resolve_one 的 var 实参、跳过分支写入的空值占位与转发名必须逐字同名（单库后为 BG_DATA_*）。
  expect(workflow).toContain("resolve_one dataset BG_DATA");
  expect(workflow).toContain(
    "envs: DEPLOY_REV,VERIFIED_RUN_ID,BG_DATA_URL,BG_DATA_SHA,BG_DATA_SIZE"
  );
  for (const name of ["BG_DATA_URL", "BG_DATA_SHA", "BG_DATA_SIZE"]) {
    expect(workflow).toContain(`echo "${name}=" >> "$GITHUB_ENV"`);
  }
});

test("环境白名单拒绝合成账号、遥测与代理，数据库落临时目录", () => {
  const env = isolatedEnvironment(
    {
      PATH: "fixture-path",
      SENTRY_DSN: "https://dummy.invalid",
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://dummy.invalid",
      HTTPS_PROXY: "https://dummy.invalid",
      NETEASE_COOKIE: "dummy",
    },
    12345,
    tmpdir(),
    "owner"
  );
  expect(env.PATH).toBe("fixture-path");
  expect(env.SENTRY_DSN).toBe("");
  expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBe("");
  expect(env.NETEASE_COOKIE).toBe("");
  expect(env.HTTPS_PROXY).toBeUndefined();
  expect(env.DATABASE_URL).toBe("");
});

// 与真实进程生命周期一致：15s 探活 + 最多 3s 停机，不能被 Bun 默认 5s 提前中断。
test("合成健康进程响应带自有标记，停止后临时目录已回收", async () => {
  const server = await startIsolatedServer(
    await availablePort(),
    path.join(import.meta.dir, "fixtures/OwnedServer.ts")
  );
  try {
    await server.ready();
    expect(await (await fetch(`${server.baseUrl}/__bakagame_test_owner`)).text()).toMatch(
      /^[0-9a-f-]{36}$/
    );
  } finally {
    await server.stop();
  }
  await expect(access(server.directory)).rejects.toThrow("ENOENT");
}, 20_000);

test("子进程退出时旧健康实例不能造成假绿", async () => {
  const port = await availablePort();
  const unrelated = Bun.serve({
    hostname: "127.0.0.1",
    port,
    fetch: () => Response.json({ status: "ok" }),
  });
  const server = await startIsolatedServer(
    port,
    path.join(import.meta.dir, "fixtures/ExitServer.ts")
  );
  try {
    await expect(server.ready()).rejects.toThrow(/自有服务|并非自有/);
  } finally {
    await server.stop();
    await unrelated.stop(true);
  }
});

test("只读发布探针拒绝 ready:false，不仅依赖 health ok", async () => {
  // 该断言验证 readiness 判定，不把真实调度窗口当作分支到达保证。
  // 使用与生产同一探针与总预算逻辑；其他用例继续验证真实 HTTP/三协议 ACK。
  let now = 0;
  const paths: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input)).pathname;
    paths.push(pathname);
    return Response.json(
      pathname === "/readyz" ? { status: "ok", ready: false } : { status: "ok" }
    );
  }) as typeof fetch;
  await expect(
    probeDeployment("http://127.0.0.1:1", 500, undefined, {
      fetch: fetcher,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
    })
  ).rejects.toThrow("/readyz ready!=true");
  // /health 观察到一次 ok 后不再提问（/livez 与 /readyz 无额度，继续每轮问）。
  expect(paths).toEqual(["/health", "/livez", "/readyz", "/livez", "/readyz"]);
  expect(now).toBe(500);
});

/**
 * 夹具 WebSocket：收到命令立刻回一个 id 对应的 ack，让「订阅往返」这条分支
 * 在没有真实服务端的额度/退避用例里也能走通。
 */
const installAckWebSocket = () => {
  const original = globalThis.WebSocket;
  class AckSocket {
    private readonly listeners = new Map<string, Array<(event?: unknown) => void>>();
    constructor(readonly url: string) {
      setTimeout(() => this.dispatch("open"), 0);
    }
    addEventListener(type: string, handler: (event?: unknown) => void): void {
      const list = this.listeners.get(type) ?? [];
      list.push(handler);
      this.listeners.set(type, list);
    }
    removeEventListener(type: string, handler: (event?: unknown) => void): void {
      const list = this.listeners.get(type) ?? [];
      const at = list.indexOf(handler);
      if (at >= 0) list.splice(at, 1);
    }
    private dispatch(type: string, event?: unknown): void {
      for (const handler of [...(this.listeners.get(type) ?? [])]) handler(event);
    }
    send(raw: string): void {
      const packet = JSON.parse(raw) as { id: string; type: string };
      setTimeout(
        () =>
          this.dispatch("message", {
            data: JSON.stringify({
              id: packet.id,
              type: "ack",
              requestType: packet.type,
            }),
          }),
        0
      );
    }
    close(): void {}
  }
  globalThis.WebSocket = AckSocket as unknown as typeof WebSocket;
  return () => {
    globalThis.WebSocket = original;
  };
};

/** 假时钟：sleep 直接把 now 推前，用例因此可以在毫秒预算里走完整条退避链。 */
const fakeClock = () => {
  const clock = { now: 0 };
  return {
    clock,
    io: {
      now: () => clock.now,
      sleep: async (ms: number) => {
        clock.now += ms;
      },
    },
  };
};

const healthCalls = (paths: string[]): number => paths.filter((p) => p === "/health").length;

for (const [name, headers, earliest] of [
  ["未给退避提示", {}, HEALTH_WINDOW_MS / 2],
  ["只给重置时刻", { "x-ratelimit-reset": "150" }, 50_000],
  ["空提示不覆盖重置时刻", { "retry-after": " ", "x-ratelimit-reset": "150" }, 50_000],
  ["明确允许立即重试", { "retry-after": "0", "x-ratelimit-reset": "150" }, HEALTH_MIN_INTERVAL_MS],
] as const)
  test(`部署探针遇到限流时按有效的退避提示重试：${name}`, async () => {
    const { clock, io } = fakeClock();
    const start = (clock.now = 100_000);
    const attempts: number[] = [];
    const fetcher = (async (input: string | URL | Request) => {
      if (new URL(input instanceof Request ? input.url : String(input)).pathname === "/health") {
        attempts.push(clock.now - start);
        if (attempts.length === 1) return new Response(null, { status: 429, headers });
      }
      return Response.json({ status: "ok", ready: true });
    }) as typeof fetch;
    const restore = installAckWebSocket();
    try {
      await probeDeployment("http://127.0.0.1:9", earliest + 2_000, undefined, {
        fetch: fetcher,
        ...io,
      });
      expect(attempts).toHaveLength(2);
      expect(attempts[1]).toBeGreaterThanOrEqual(earliest);
      expect(attempts[1]).toBeLessThan(earliest + 1_000);
    } finally {
      restore();
    }
  });

test("F82：/health 被限流 429 时探针继续等待而不是判失败，且提问次数受额度自我限速约束", async () => {
  const restore = installAckWebSocket();
  const paths: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input)).pathname;
    paths.push(pathname);
    if (pathname === "/health" && healthCalls(paths) <= 2) {
      // 与生产 429 同形：rateLimitHeaders() 会带 retry-after（秒）。
      return new Response(JSON.stringify({ status: "RATE_LIMITED" }), {
        status: 429,
        headers: { "retry-after": "1", "content-type": "application/json" },
      });
    }
    return Response.json({ status: "ok", ready: true });
  }) as typeof fetch;
  const { clock, io } = fakeClock();
  try {
    await probeDeployment("http://127.0.0.1:9", 30_000, undefined, { fetch: fetcher, ...io });
  } finally {
    restore();
  }
  // 30s 预算内旧实现会打出约 150 次 /health（超过单 IP 120 次/分的额度）；
  // 现在按额度自我限速，提问次数必须落在额度的一半以内。
  expect(healthCalls(paths)).toBeLessThanOrEqual(Math.floor(30_000 / HEALTH_MIN_INTERVAL_MS));
  expect(clock.now).toBeLessThan(30_000);
});

test("F82：/readyz 在停机窗口返回 503 时探针等待其转绿，不判失败", async () => {
  const restore = installAckWebSocket();
  const paths: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input)).pathname;
    paths.push(pathname);
    if (pathname === "/readyz" && paths.filter((p) => p === "/readyz").length <= 2)
      return Response.json({ status: "shutting_down", ready: false }, { status: 503 });
    return Response.json({ status: "ok", ready: true });
  }) as typeof fetch;
  const { io } = fakeClock();
  try {
    await probeDeployment("http://127.0.0.1:9", 30_000, undefined, { fetch: fetcher, ...io });
  } finally {
    restore();
  }
  expect(paths.filter((p) => p === "/readyz").length).toBeGreaterThanOrEqual(3);
});

test("F82：/health 请求超时同样只是「还没就绪」，恢复后探针通过", async () => {
  const restore = installAckWebSocket();
  const paths: string[] = [];
  const fetcher = (async (input: string | URL | Request) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input)).pathname;
    paths.push(pathname);
    if (pathname === "/health" && healthCalls(paths) === 1)
      throw new Error("TimeoutError: The operation was aborted due to timeout");
    return Response.json({ status: "ok", ready: true });
  }) as typeof fetch;
  const { io } = fakeClock();
  try {
    await probeDeployment("http://127.0.0.1:9", 30_000, undefined, { fetch: fetcher, ...io });
  } finally {
    restore();
  }
  expect(healthCalls(paths)).toBe(2);
});

test("F82：额度始终打不开时报错带限流线索，供运维分辨「慢」与「坏」", async () => {
  const restore = installAckWebSocket();
  const fetcher = (async (input: string | URL | Request) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input)).pathname;
    if (pathname === "/health")
      return new Response(JSON.stringify({ status: "RATE_LIMITED" }), {
        status: 429,
        headers: { "retry-after": "2", "content-type": "application/json" },
      });
    return Response.json({ status: "ok", ready: true });
  }) as typeof fetch;
  const { io } = fakeClock();
  try {
    await expect(
      probeDeployment("http://127.0.0.1:9", 5_000, undefined, { fetch: fetcher, ...io })
    ).rejects.toThrow(/限流 429[\s\S]*服务仍在启动/);
  } finally {
    restore();
  }
});

test("探针镜像的 /health 额度与 System.ts 的实现一致", async () => {
  // DeploymentProbe.ts 经 stdin 喂给容器，不能 import 应用代码，只能镜像额度。
  // 这条断言把镜像钉回真相源：改了 System.ts 的额度忘了这里，测试直接变红。
  const source = await Bun.file(
    path.resolve(import.meta.dir, "../src/transport/routes/System.ts")
  ).text();
  const window = /PROBE_WINDOW_MS\s*=\s*([\d_]+)/.exec(source)?.[1]?.replace(/_/g, "");
  const quota = /PROBE_IP_MAX_REQUESTS\s*=\s*([\d_]+)/.exec(source)?.[1]?.replace(/_/g, "");
  expect(window, "System.ts 里找不到 PROBE_WINDOW_MS，探针镜像常量需要人工核对").toBe(
    String(HEALTH_WINDOW_MS)
  );
  expect(quota, "System.ts 里找不到 PROBE_IP_MAX_REQUESTS，探针镜像常量需要人工核对").toBe(
    String(HEALTH_QUOTA_REQUESTS)
  );
  // 自我限速必须真的低于额度：一半的额度换算成间隔。
  expect(
    HEALTH_MIN_INTERVAL_MS * (HEALTH_QUOTA_REQUESTS / HEALTH_QUOTA_SHARE)
  ).toBeGreaterThanOrEqual(HEALTH_WINDOW_MS);
});

import { notifyDeployment } from "./DeploymentNotify";

test("Elysia 原生 routes/reload 保留测试所有者端点", async () => {
  const server = await startIsolatedServer(
    await availablePort(),
    path.join(import.meta.dir, "fixtures/ElysiaServer.ts")
  );
  try {
    await server.ready();
    expect(await (await fetch(`${server.baseUrl}/native-route`)).text()).toBe("ok");
  } finally {
    await server.stop();
  }
}, 20_000);

test("preload 拒绝全部登记出口，--no-env-file 不加载合成凭据", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "bakagame-env-fixture-"));
  try {
    await Bun.write(
      path.join(directory, ".env"),
      "FIXTURE_ENV_MARKER=dummy\nSENTRY_DSN=https://dummy.invalid\n"
    );
    const child = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        "--preload",
        path.join(import.meta.dir, "fixtures/IsolatedPreload.ts"),
        path.join(import.meta.dir, "fixtures/DeniedEgress.ts"),
      ],
      {
        cwd: directory,
        env: isolatedEnvironment(process.env, 1, directory, "fixture"),
        stdout: "pipe",
        stderr: "pipe",
      }
    );
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect(stderr).toBe("");
    expect(exit).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ checks: 16, marker: null, sentry: "" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);

test("部署预算块的求和与作业硬超时自洽（审查 F59）", async () => {
  const workflow = Bun.YAML.parse(
    await Bun.file(path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")).text()
  ) as {
    jobs: {
      deploy: {
        "timeout-minutes"?: number;
        steps: {
          id?: string;
          name?: string;
          "timeout-minutes"?: number;
          with?: { script?: unknown; command_timeout?: string };
        }[];
      };
    };
  };
  const deployStep = workflow.jobs.deploy.steps.find((step) => step.name === DEPLOY_STEP);
  const script = deployStep?.with?.script;
  if (typeof script !== "string") throw new Error("未找到内嵌部署脚本");
  const constant = (name: string): number => {
    const raw = new RegExp(`^\\s*${name}=(\\d+)(?:\\s|$)`, "m").exec(script)?.[1];
    if (raw === undefined) throw new Error(`预算块里找不到常量 ${name}`);
    return Number(raw);
  };
  const shardS =
    constant("BUDGET_NOTIFY_S") +
    constant("BUDGET_DRAIN_S") +
    constant("BUDGET_RESTART_S") +
    constant("BUDGET_PROBE_MAX_MS") / 1000;
  // 两片是「拆片回滚」时的上限（主片 + CEE 片）；当前已收敛为单片，
  // 这里仍按两片算，保证脚本在重新拆片时不必回来改预算就能闭合。
  const worst =
    constant("BUDGET_SYNC_S") +
    constant("BUDGET_DL_MAX_S") +
    constant("BUDGET_CHECK_S") +
    constant("BUDGET_RELEASE_S") +
    constant("BUDGET_RATING_S") +
    constant("BUDGET_DEPS_S") +
    shardS * 2 +
    constant("BUDGET_RESERVE_S");
  const jobS = constant("BUDGET_JOB_S");
  const timeoutMinutes = workflow.jobs.deploy["timeout-minutes"];
  expect(timeoutMinutes, "deploy job 必须保留硬超时").toBeNumber();
  expect(worst, `最坏路径 ${worst}s 必须落在远端预算 ${jobS}s 内`).toBeLessThanOrEqual(jobS);
  // 部署那一步的 command_timeout 是作业信封里属于它的那一份（远端预算 + runner 侧开销），
  // 核验和依赖准备各有独立预算，不挤占部署脚本的运行时间。
  const deployMinutes = Number(/^(\d+)m$/.exec(deployStep?.with?.command_timeout ?? "")?.[1]);
  expect(deployMinutes, "SSH 部署步骤必须保留以分钟计的 command_timeout").toBeGreaterThan(0);
  expect(jobS, "远端预算必须落在部署那一步的信封内").toBeLessThanOrEqual(deployMinutes * 60);
  const PREPARE_ENVELOPE_MINUTES = 5;
  const gateMinutes = workflow.jobs.deploy.steps.find((step) => step.id === "decide")?.[
    "timeout-minutes"
  ];
  expect(gateMinutes).toBeGreaterThan(0);
  expect(timeoutMinutes, "作业硬超时应涵盖检查、依赖准备与部署").toBe(
    deployMinutes + PREPARE_ENVELOPE_MINUTES + gateMinutes!
  );
  // 依赖准备：脚本内各段预算之和 ≤ command_timeout，连接超时与余量一起落在它那 5 分钟里。
  const prepare = workflow.jobs.deploy.steps.find((step) => step.name === PREPARE_STEP);
  const prepareScript = prepare?.with?.script;
  if (typeof prepareScript !== "string") throw new Error("未找到依赖准备脚本");
  const prepareTimeout = Number(/^(\d+)s$/.exec(prepare?.with?.command_timeout ?? "")?.[1]);
  expect(prepareTimeout, "依赖准备步骤必须以秒计 command_timeout").toBeGreaterThan(0);
  const prepareBudget = [...prepareScript.matchAll(/^\s*BUDGET_PREP_\w+=(\d+)(?:\s|$)/gm)].reduce(
    (sum, match) => sum + Number(match[1]),
    0
  );
  expect(prepareBudget, "依赖准备脚本要声明各段预算").toBeGreaterThan(0);
  expect(prepareBudget).toBeLessThanOrEqual(prepareTimeout);
  expect(prepareTimeout + 10).toBeLessThanOrEqual(PREPARE_ENVELOPE_MINUTES * 60);
  // 锁本体上传是信封里另一次 SSH：必须自带短超时，卡住时不能把远端部署脚本挤出信封。
  const upload = workflow.jobs.deploy.steps.find((step) => step.name === UPLOAD_STEP);
  expect(upload?.with?.command_timeout, "锁上传步骤必须自带短超时").toMatch(/^\d+s$/);
  expect(Number.parseInt(upload?.with?.command_timeout ?? "", 10)).toBeLessThanOrEqual(30);
  // 下载余量由预算块推导，不再是与总时长脱钩的独立常数。
  expect(script).toContain("DL_DEADLINE=$(( BUDGET_JOB_S");
  expect(script).toContain("- BUDGET_RATING_S - BUDGET_DEPS_S - SHARD_S * SHARDS ))");
  // 单片部署：清点列表只留主容器。CEE 片已下线，写回去会让脚本去滚动一个不存在的容器；
  // 若将来重新拆片，应当同时在服务器上重建容器，而不是只改这一行。
  expect(script).toContain("for c in BakaGame; do");
  expect(script, "CEE 片已下线，容器清点不得再列它").not.toContain(
    "for c in BakaGame BakaGame-cee; do"
  );
  // 每片探针预算取剩余时间，保证「等就绪」不会把整段脚本拖到被取消。
  expect(script).toContain("DEPLOY_PROBE_BUDGET_MS=$PROBE_MS");
});

test("核验器只认实际运行的 Bun 版本，包装清单匹配也不能掩盖运行器漂移", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "runtime-pins-"));
  try {
    const verifier = await Bun.file(path.join(import.meta.dir, "NpmPinVerify.ts")).text();
    for (const [name, version] of [
      ["demo", "2.0.0"],
      ["bun", "0.0.0"],
    ]) {
      await mkdir(path.join(directory, name));
      await Bun.write(
        path.join(directory, name, "package.json"),
        JSON.stringify({ name, version })
      );
    }
    const check = (bunVersion: string, pin = "demo@2.0.0") =>
      Bun.spawnSync([process.execPath, "--no-env-file", "-"], {
        cwd: directory,
        env: {
          ...isolatedEnvironment(process.env, 1, directory, "runtime-pins"),
          NPM_MODULES: directory,
          NPM_PINS: pin,
          NPM_BUN_VERSION: bunVersion,
        },
        stdin: Buffer.from(verifier),
        stdout: "pipe",
        stderr: "pipe",
      });
    expect(check(Bun.version).exitCode).toBe(0);
    for (const invalid of ["", "0.0.0", `^${Bun.version}`]) {
      const rejected = check(invalid);
      expect(rejected.exitCode).toBe(1);
      expect(rejected.stderr.toString()).toContain("Bun");
    }
    expect(check(Bun.version, "demo@1.0.0").exitCode).toBe(1);
    expect(check(Bun.version, "").exitCode).toBe(1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);

test("npm 运行时锁只做搬运与校验，不重新解析（审查 F51）", async () => {
  const good = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "bakagame-server-runtime", dependencies: { elysia: "1.4.30" } },
      "node_modules/elysia": { version: "1.4.30", resolved: "https://example.invalid/elysia.tgz" },
    },
  });
  const result = stageNpmLock(good, DEFAULT_MAX_B64_CHARS);
  expect(result.lockSha256).toMatch(/^[0-9a-f]{64}$/);
  expect(result.pins).toBe("elysia@1.4.30");
  // 制品必须能原样还原：部署侧只认这一枚锁，不再产生第二套真相。
  expect(gunzipSync(Buffer.from(result.blob as string, "base64")).toString("utf8")).toBe(good);
  // 区间而非精确版本 = CI 侧 ExportNpmLock 的产物口径被破坏，必须失败而不是悄悄放过。
  expect(() =>
    stageNpmLock(
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { dependencies: { elysia: "^1.4.30" } },
          "node_modules/elysia": { resolved: "x" },
        },
      })
    )
  ).toThrow(/精确版本/);
  expect(() =>
    stageNpmLock(
      JSON.stringify({ lockfileVersion: 2, packages: { "": { dependencies: { a: "1.0.0" } } } })
    )
  ).toThrow(/lockfileVersion/);
  expect(() =>
    stageNpmLock(
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { dependencies: { a: "1.0.0" } }, "node_modules/a": { version: "1.0.0" } },
      })
    )
  ).toThrow(/resolved/);
  expect(() => stageNpmLock(good, 32)).toThrow(/超出传递上限/);

  // 部署作业必须真的消费制品：取 → 暂存 → 落到挂载树 → 容器内核对，缺一环都算回退。
  const workflow = Bun.YAML.parse(
    await Bun.file(path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")).text()
  ) as {
    jobs: {
      deploy: { steps: Array<{ name?: string; with?: { envs?: string; script?: string } }> };
    };
  };
  const steps = workflow.jobs.deploy.steps;
  const text = JSON.stringify(steps);
  expect(text).toContain("server-npm-lock");
  expect(text).toContain("StageNpmLock.mjs");
  expect(text).toContain("npm ci");
  // 锁本体只走单独的上传那一步；部署那一步不能再带它。远端 shell 以 `-c` 收下整条命令
  // （envs 的 export 行 + 脚本），单个参数不得超过 128 KiB，两者挤在一起，锁一长部署就起不来。
  const envsOf = (name: string) =>
    (steps.find((step) => step.name === name)?.with?.envs ?? "").split(",");
  expect(envsOf(UPLOAD_STEP)).toEqual(["NPM_LOCK_B64", "NPM_LOCK_SHA"]);
  expect(envsOf(DEPLOY_STEP)).toContain("NPM_LOCK_SHA");
  expect(envsOf(DEPLOY_STEP)).toContain("NPM_PINS");
  expect(envsOf(DEPLOY_STEP)).not.toContain("NPM_LOCK_B64");
  const uploadIndex = steps.findIndex((step) => step.name === UPLOAD_STEP);
  expect(uploadIndex, "锁要先于部署送到").toBeLessThan(
    steps.findIndex((step) => step.name === DEPLOY_STEP)
  );
  // 两条远端命令各自落在单参数上限之内：上传那条 = 上限内的锁 + 上传脚本 + export 行的零头；
  // 两段核验脚本经 base64 搬运，除此以外再留 16 KiB 给 pins 与其余 envs。
  const ARG_MAX_BYTES = 128 * 1024;
  const helpers = ["NpmPinVerify.ts", "VerifyRuntime.sh", "DeploymentPolicy.sh"];
  const helperBytes = (
    await Promise.all(
      helpers.map(
        async (file) =>
          Buffer.from(await Bun.file(path.join(import.meta.dir, file)).bytes()).toString("base64")
            .length
      )
    )
  ).reduce((sum, size) => sum + size, 0);
  const uploadScript = steps[uploadIndex]?.with?.script ?? "";
  expect(DEFAULT_MAX_B64_CHARS + Buffer.byteLength(uploadScript) + 512).toBeLessThan(ARG_MAX_BYTES);
  const deployScript = steps.find((step) => step.name === DEPLOY_STEP)?.with?.script ?? "";
  expect(Buffer.byteLength(deployScript) + helperBytes + 16 * 1024).toBeLessThan(ARG_MAX_BYTES);
  // 依赖准备不带锁本体（从暂存区读上传件），只带 pins 这类小变量。
  expect(envsOf(PREPARE_STEP)).not.toContain("NPM_LOCK_B64");
  const prepareIndex = steps.findIndex((step) => step.name === PREPARE_STEP);
  expect(prepareIndex, "依赖准备在锁上传之后").toBeGreaterThan(uploadIndex);
  expect(prepareIndex, "依赖准备在部署之前").toBeLessThan(
    steps.findIndex((step) => step.name === DEPLOY_STEP)
  );
  const prepareScript = steps[prepareIndex]?.with?.script ?? "";
  expect(Buffer.byteLength(prepareScript) + helperBytes + 16 * 1024).toBeLessThan(ARG_MAX_BYTES);
});

test("维护通知只向合成回环发送 Bearer，缺 token/拒绝均失败且不回显凭据", async () => {
  const received: string[] = [];
  const fixture = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      received.push(request.headers.get("Authorization") ?? "");
      expect(request.headers.get("X-Real-IP")).toBeNull();
      return request.headers.get("Authorization") === "Bearer fixture-secret"
        ? Response.json({ status: "ok" })
        : new Response(null, { status: 401 });
    },
  });
  try {
    const url = `http://127.0.0.1:${fixture.port}`;
    await expect(notifyDeployment(undefined, url)).rejects.toThrow("未配置 MAINTENANCE_TOKEN");
    expect(received).toHaveLength(0);
    await notifyDeployment("fixture-secret", url);
    await expect(notifyDeployment("wrong-fixture", url)).rejects.toThrow("维护通知被拒绝 (401)");
    expect(received).toEqual(["Bearer fixture-secret", "Bearer wrong-fixture"]);
  } finally {
    await fixture.stop(true);
  }
});

for (const mode of ["成功", "拒绝", "仅旧地址可用"] as const)
  test(`统一入口三款游戏部署 ACK ${mode}`, async () => {
    const received: string[] = [];
    const fixture = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, server) {
        if (request.headers.get("upgrade") === "websocket") {
          const unified = new URL(request.url).pathname === UNIFIED_WS_PATH;
          if (unified === (mode === "仅旧地址可用")) return new Response(null, { status: 503 });
          if (server.upgrade(request)) return;
        }
        return Response.json({ status: "ok", ready: true });
      },
      websocket: {
        message(socket, message) {
          const request = JSON.parse(String(message));
          received.push(`${request.game}:${request.type}`);
          socket.send(
            JSON.stringify({
              type: mode === "拒绝" && request.game === "cee" ? "error" : "ack",
              id: request.id,
              requestType: request.type,
            })
          );
        },
      },
    });
    try {
      const probe = probeDeployment(`http://127.0.0.1:${fixture.port}`, 300);
      if (mode === "仅旧地址可用") {
        await expect(probe).rejects.toThrow(/协议连接失败|协议提前关闭/);
        expect(received).toHaveLength(0);
        return;
      }
      if (mode === "成功") await probe;
      else await expect(probe).rejects.toThrow(/订阅 ACK 无效.*cee/);
      expect(received.sort()).toEqual([
        "cee:cee.lobby.subscribeRooms",
        "faker:lobby.subscribeRooms",
        "song:song.lobby.subscribeRooms",
      ]);
    } finally {
      await fixture.stop(true);
    }
  });

test("工作流 YAML 可解析且 E2E 数据取用与部署入口契约明确", async () => {
  const root = path.resolve(import.meta.dir, "../..");
  // 数据集不再由 CI 生产（每周发布流程已删除，tools/ 不进版本控制），工作流仅剩 ci 与 deploy。
  for (const name of ["ci", "deploy"]) {
    const parsed = Bun.YAML.parse(
      await Bun.file(path.join(root, `.github/workflows/${name}.yml`)).text()
    ) as { jobs: Record<string, unknown>; on: Record<string, unknown> };
    expect(Object.keys(parsed.jobs).length).toBeGreaterThan(0);
    expect(Object.keys(parsed.on).length).toBeGreaterThan(0);
    if (name === "ci") {
      const ci = JSON.stringify(parsed);
      // E2E 起真实服务端：从基线清单取数据集并按 sha256 校验；缺条目时给出可操作报错。
      expect(ci).toContain("fetch_one dataset bangumi.sqlite");
      expect(ci).toContain("sha256sum --check --strict");
      expect(ci).toContain("manifest 缺少 $id 条目");
      // 冒烟必须经工作区固定版 bun 调用：裸 `bun` 在 pnpm 化后的 PATH 上解析不到。
      expect(ci).toContain(
        "pnpm --filter server exec bun --no-env-file run scripts/IsolatedSmoke.ts"
      );
    }
    if (name === "deploy") {
      expect(parsed.on).toHaveProperty("workflow_dispatch.inputs.ci_run_id.required", true);
      const deploy = JSON.stringify(parsed);
      expect(deploy).not.toContain("X-Real-IP");
      expect(deploy).toContain("DeploymentNotify.ts");
      expect(deploy).toContain("DeploymentProbe.ts");
      // 自动和手动部署都只看各作业最近一次尝试。
      expect(deploy).toContain("gate.verifiedRevisionOfRun");
      expect(await Bun.file(path.join(root, "Server/scripts/DeploymentGate.mjs")).text()).toContain(
        'filter: "latest"'
      );
    }
  }
});

test("Worker 继承出口守卫，不能跨线程访问第三方", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--preload",
      path.join(import.meta.dir, "fixtures/IsolatedPreload.ts"),
      path.join(import.meta.dir, "fixtures/WorkerEgress.ts"),
    ],
    {
      cwd: import.meta.dir,
      env: isolatedEnvironment(process.env, 1, tmpdir(), "fixture"),
      stdout: "pipe",
      stderr: "pipe",
    }
  );
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect(stderr).toBe("");
  expect(exit).toBe(0);
  expect(stdout.trim()).toBe("隔离测试禁止主动网络出口");
}, 20_000);

test("停机容器先隔离生成本轮元数据，原子发布后才拉起", async () => {
  const workflow = Bun.YAML.parse(
    await Bun.file(path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")).text()
  ) as { jobs: { deploy: { steps: { name?: string; with?: { script?: unknown } }[] } } };
  const script = workflow.jobs.deploy.steps.find((step) => step.name === DEPLOY_STEP)?.with?.script;
  if (typeof script !== "string") throw new Error("未找到内嵌部署脚本");
  const revive = script.indexOf('sudo docker start "$c"');
  const inspect = script.indexOf("docker inspect -f '{{.State.Running}}'");
  const align = script.indexOf('git reset --hard "$DEPLOY_REV"');
  const release = script.indexOf("生成获验修订的无秘密 release 元数据");
  const publish = script.indexOf('mv -f "$RELEASE_TMP" Server/build/release.json');
  expect(inspect, "要先看容器是否在运行").toBeGreaterThan(-1);
  expect(align).toBeGreaterThan(-1);
  expect(align, "拉起之前代码树必须已对齐到本轮修订").toBeLessThan(inspect);
  expect(release).toBeGreaterThan(inspect);
  expect(publish).toBeGreaterThan(release);
  expect(revive, "服务启动时必须已经能读到本轮元数据").toBeGreaterThan(publish);
  expect(script.slice(release, publish)).toContain('timeout "${BUDGET_RELEASE_S}s"');
  // 刚拉起的那一片没有在线玩家：跳过预告、排空与重启，直接进探针验收。
  expect(script).toContain('if [ "$SHARD_REVIVED" = true ]; then');
  const skip = script.indexOf('if [ "$SHARD_REVIVED" = true ]; then');
  expect(script.indexOf("DeploymentNotify.ts"), "停机预告在跳过分支之后").toBeGreaterThan(skip);
  expect(script.indexOf("DeploymentProbe.ts"), "探针对两种路径都要跑").toBeGreaterThan(
    script.indexOf('sudo docker restart -t "$SHUTDOWN_STOP_GRACE_S" "$SHARD"')
  );
});

test("部署内嵌 Bash 仅语法检查，不执行发布命令", async () => {
  const workflow = Bun.YAML.parse(
    await Bun.file(path.resolve(import.meta.dir, "../../.github/workflows/deploy.yml")).text()
  ) as { jobs: { deploy: { steps: { name?: string; with?: { script?: unknown } }[] } } };
  // 带内嵌脚本的不止部署这一步（锁上传也有），按步骤名定位，不依赖下标与先后。
  const script = workflow.jobs.deploy.steps.find((step) => step.name === DEPLOY_STEP)?.with?.script;
  if (typeof script !== "string") throw new Error("deploy.yml 的 deploy job 中未找到内嵌部署脚本");
  const uploadScript = workflow.jobs.deploy.steps.find((step) => step.name === UPLOAD_STEP)?.with
    ?.script;
  if (typeof uploadScript !== "string")
    throw new Error("deploy.yml 的 deploy job 中未找到锁上传脚本");
  const prepareScript = workflow.jobs.deploy.steps.find((step) => step.name === PREPARE_STEP)?.with
    ?.script;
  if (typeof prepareScript !== "string")
    throw new Error("deploy.yml 的 deploy job 中未找到依赖准备脚本");
  const inner = script.split("<<'BAKA_DEPLOY_EOF'\n")[1].split("\nBAKA_DEPLOY_EOF")[0];
  expect(inner).toContain('git reset --hard "$DEPLOY_REV"');
  // 大段脚本经同步 stdin 交给 Git Bash 时可能堵在管道上。每段单独交给 -n，保留逐段限时。
  const directory = await mkdtemp(path.join(tmpdir(), "deploy-syntax-"));
  try {
    for (const [name, body] of Object.entries({
      prepare: prepareScript,
      dependencies: prepareScript.split("<<'BAKA_DEPS_EOF'\n")[1].split("\nBAKA_DEPS_EOF")[0],
      upload: uploadScript,
      deploy: script,
      inner,
      runtime: (await Bun.file(path.join(import.meta.dir, "VerifyRuntime.sh")).text()).replaceAll(
        "\r",
        ""
      ),
    })) {
      const file = name + ".sh";
      await Bun.write(path.join(directory, file), body);
      execFileSync("bash", ["--noprofile", "--norc", "-n", file], {
        cwd: directory,
        timeout: 5_000,
        stdio: ["ignore", "pipe", "pipe"],
      });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);

test("容器 stdin Bun 入口支持 TS 且 import.meta.main 触发", () => {
  const output = execFileSync(process.execPath, ["--no-env-file", "-"], {
    input: "const value: number = 7; if (import.meta.main) console.log(value);",
    encoding: "utf-8",
    timeout: 5_000,
    env: isolatedEnvironment(process.env, 1, tmpdir(), "stdin-fixture"),
    stdio: ["pipe", "pipe", "pipe"],
  });
  expect(output.trim()).toBe("7");
});

test("探活后子进程退出会中断后续验证，不会报告成功", async () => {
  const server = await startIsolatedServer(
    await availablePort(),
    path.join(import.meta.dir, "fixtures/ExitAfterReady.ts")
  );
  try {
    await server.ready();
    await expect(server.run(new Promise<never>(() => {}))).rejects.toThrow("自有服务退出 (24)");
  } finally {
    await Promise.all([server.stop(), server.stop()]);
  }
}, 20_000);
