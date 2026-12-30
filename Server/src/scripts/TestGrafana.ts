import { readEnv } from "../config/Env";
import { createOtelLogRecord } from "../infrastructure/logging/OtelLog";
import { createOtlpExporter, type OtlpDrop } from "../infrastructure/OtlpExporter";

async function probe(): Promise<boolean> {
  const env = readEnv();
  const rejected: OtlpDrop[] = [];
  const exporter = createOtlpExporter(env, (drop) => {
    if (drop.reason === "rejected") rejected.push(drop);
  });
  if (!exporter) {
    console.error("未配置 OTEL_EXPORTER_OTLP_ENDPOINT，未发送探测。");
    return false;
  }

  console.log(
    `Grafana 连通性探测，端点已配置，附加请求头${env.otelHeaders ? "已配置" : "未配置"}。`
  );
  const now = Date.now();
  const traceId = crypto.randomUUID().replaceAll("-", "");
  const attributes = { "test.probe": "connection-check" };
  exporter.enqueueSpan({
    traceId,
    name: "grafana.connection_check",
    startTime: now,
    endTime: now,
    attributes,
  });
  exporter.enqueue(
    createOtelLogRecord({
      traceId,
      createdAt: now,
      level: "info",
      body: "Grafana connection check",
      attributes,
    })
  );

  const [traces, logs] = await Promise.all([exporter.flushSpans(true), exporter.flushLogs(true)]);
  if (traces && logs) {
    console.log(`Traces 与 Logs 均收到成功响应。可在观测平台按追踪号 ${traceId} 核对入库情况。`);
    return true;
  }

  const failed = [!traces && "Traces", !logs && "Logs"].filter(Boolean);
  console.error(`${failed.join(" 与 ")} 未收到成功响应。`);
  for (const item of rejected)
    console.error(`${item.signal} 被拒收（HTTP ${item.status ?? "未知"}）`);
  if (rejected.some((item) => item.status === 401 || item.status === 403))
    console.error("请检查 OTEL_EXPORTER_OTLP_HEADERS 的认证信息和写入权限。");
  else if (!rejected.length) console.error("请检查端点、网络和接收端状态。");
  return false;
}

try {
  if (!(await probe())) process.exitCode = 1;
} catch {
  console.error("探测未完成，请检查 DEPLOYMENT_ENVIRONMENT、导出配置及运行环境。");
  process.exitCode = 1;
}
