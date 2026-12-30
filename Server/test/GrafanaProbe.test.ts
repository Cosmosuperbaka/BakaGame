import { expect, test } from "bun:test";
import { resolve } from "node:path";

// 启动真实命令脚本，但不读取工作区环境、不连接外网。子进程只回显合成的探测字段。
function probe(environment: string, reject?: "Traces" | "Logs") {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--no-env-file",
      "-e",
      `globalThis.fetch = async (url, init) => {
         const payload = JSON.parse(init.body);
         const span = payload.resourceSpans?.[0].scopeSpans[0].spans[0];
         const log = payload.resourceLogs?.[0].scopeLogs[0].logRecords[0];
         console.log("PROBE", span?.name ?? log?.body.stringValue,
           (span ?? log).traceId, (span ?? log).attributes.some(a => a.key === "test.probe"));
         const rejected = (span ? "Traces" : "Logs") === ${JSON.stringify(reject)};
         return new Response("", { status: rejected ? 403 : 200 });
       };
       await import("./src/scripts/TestGrafana.ts");`,
    ],
    {
      cwd: resolve(import.meta.dir, ".."),
      env: {
        NODE_ENV: "",
        DEPLOYMENT_ENVIRONMENT: environment,
        OTEL_EXPORTER_OTLP_ENDPOINT: "https://example.com/private-tenant/otlp",
        OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Basic synthetic-credential",
      },
    }
  );
  const output = result.stdout.toString() + result.stderr.toString();
  expect(output).not.toContain("private-tenant");
  expect(output).not.toContain("synthetic-credential");
  return { output, exitCode: result.exitCode };
}

test("未显式区分遥测环境时，连通性探测也不能外发", () => {
  const { exitCode, output } = probe("");
  expect(exitCode).not.toBe(0);
  expect(output).toContain("DEPLOYMENT_ENVIRONMENT");
  expect(output).not.toContain("PROBE");
});

test("连通性探测的日志和跨度能互相关联，不伪装成服务启动或预告成功", () => {
  const { exitCode, output } = probe("development");
  expect(exitCode).toBe(0);
  expect(output).not.toContain("server.startup");
  const trace = output.match(/PROBE grafana.connection_check ([0-9a-f]{32}) true/);
  expect(trace).not.toBeNull();
  expect(output).toContain(`PROBE Grafana connection check ${trace![1]} true`);
  expect(output).toContain("均收到成功响应");
});

test.each(["Traces", "Logs"] as const)("%s 被拒收时，保留状态且不报告探测成功", (signal) => {
  const { exitCode, output } = probe("development", signal);
  expect(exitCode).not.toBe(0);
  expect(output).toContain(`${signal} 未收到成功响应`);
  expect(output).toContain("403");
  expect(output).not.toContain("均收到成功响应");
  expect(output).not.toContain("verified successfully");
});
