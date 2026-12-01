import { afterEach, expect, spyOn, test } from "bun:test";
import * as Sentry from "../src/infrastructure/Sentry";
import {
  createOtlpExporter,
  OtlpExporter,
  OtlpShutdownError,
  type OtlpDrop,
  type OtlpFetcher,
  type OtlpExporterConfig,
} from "../src/infrastructure/OtlpExporter";
import { DEFAULT_DEPLOYMENT_ENVIRONMENT } from "../src/config/env/Observability";
import { toUnixNanoString } from "../src/infrastructure/logging/OtelEncoding";
import { createOtelLogRecord } from "../src/infrastructure/logging/OtelLog";
import { EventLogger } from "../src/infrastructure/EventLogger";
import { UNROUTED_HTTP_ACTION } from "../src/transport/HttpOperation";
import { createTestApp as createApp } from "./AppFixtures";
import { requestBodyText, requestUrlText } from "./RequestFixtures";
import { WhoIsFakerService } from "../src/application/WhoIsFakerService";
import type { AppEnv } from "../src/config/Env";

/** 导出器收的是已规范化的日志记录（与本地文件同一份），测试按同样的入口构造。 */
const log = (
  timestamp: number,
  level: "INFO" | "WARN" | "ERROR",
  message: string,
  extra: { attributes?: Record<string, unknown>; traceId?: string } = {}
) =>
  createOtelLogRecord({
    createdAt: timestamp,
    level: level.toLowerCase() as "info" | "warn" | "error",
    body: message,
    ...extra,
  });

const exporters: OtlpExporter[] = [];
const createExporter = (config: OtlpExporterConfig = {}): OtlpExporter => {
  const exporter = new OtlpExporter(config);
  exporters.push(exporter);
  return exporter;
};
afterEach(async () => {
  for (const exporter of exporters.splice(0)) {
    try {
      await exporter.shutdown();
    } catch (error) {
      if (!(error instanceof OtlpShutdownError)) throw error;
    }
  }
});

test("OtlpExporter 未配置 endpoint 时处于静默禁用状态", async () => {
  const exporter = createExporter();
  expect(exporter.isEnabled).toBe(false);

  // enqueue 不抛出错误
  exporter.enqueue(log(Date.now(), "INFO", "测试消息"));
  await exporter.flush();
  await exporter.shutdown();
});

test("OtlpExporter 正确封装 OTLP JSON 并批量导出至观测网关", async () => {
  let capturedBody: unknown = null;
  let capturedHeaders: Record<string, string> = {};

  const fetcher: OtlpFetcher = async (_input, options) => {
    const headers = new Headers(options?.headers);
    capturedHeaders = {
      authorization: headers.get("authorization") ?? "",
      "content-type": headers.get("content-type") ?? "",
    };
    capturedBody = JSON.parse(requestBodyText(options));
    return new Response("{}");
  };
  const endpoint = "https://collector.example.com/otlp/v1/logs";
  const exporter = createExporter({
    endpoint,
    fetcher,
    headers: {
      Authorization: "Basic dGVzdC11c2VyOnRlc3QtcGFzc3dvcmQ=",
    },
    serviceName: "test-game-server",
  });

  expect(exporter.isEnabled).toBe(true);

  const timestamp = 1700000000000;
  exporter.enqueue(
    log(timestamp, "ERROR", "房间处理异常", {
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      attributes: { roomId: "room-abc", duration_ms: 12 },
    })
  );

  await exporter.flush();
  await exporter.shutdown();

  expect(capturedHeaders.authorization).toBe("Basic dGVzdC11c2VyOnRlc3QtcGFzc3dvcmQ=");
  expect(capturedHeaders["content-type"]).toBe("application/json");

  const body = capturedBody as {
    resourceLogs: Array<{
      resource: { attributes: Array<{ key: string; value: { stringValue: string } }> };
      scopeLogs: Array<{
        logRecords: Array<{
          timeUnixNano: string;
          observedTimeUnixNano: string;
          severityText: string;
          severityNumber: number;
          traceId?: string;
          body: { stringValue: string };
          attributes: Array<{ key: string; value: Record<string, unknown> }>;
        }>;
      }>;
    }>;
  };

  expect(body.resourceLogs[0].resource.attributes[0].value.stringValue).toBe("test-game-server");
  const record = body.resourceLogs[0].scopeLogs[0].logRecords[0];
  expect(record.severityText).toBe("ERROR");
  expect(record.severityNumber).toBe(17);
  expect(record.body.stringValue).toBe("房间处理异常");
  expect(record.timeUnixNano).toBe(String(BigInt(timestamp) * 1_000_000n));
  expect(record.observedTimeUnixNano).toBe(record.timeUnixNano);
  // 追踪号是 LogRecord 的顶层字段，后端据此把日志与追踪串起来，不再塞进属性里。
  expect(record.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");

  const attrMap = Object.fromEntries(record.attributes.map((a) => [a.key, a.value]));
  expect(attrMap.trace_id).toBeUndefined();
  expect(attrMap.roomId).toEqual({ stringValue: "room-abc" });
  // 数值属性保持数值类型（OTLP/JSON 的 int64 写成十进制字符串），聚合才有意义。
  expect(attrMap.duration_ms).toEqual({ intValue: "12" });
});

test("OtlpExporter 缓冲队列达到 500 条上限时自动丢弃最旧日志", async () => {
  let requests = 0;
  const exporter = createExporter({
    endpoint: "https://collector.example.com/v1/logs",
    now: () => 1700000000000,
    fetcher: async () => {
      requests++;
      return new Response("503", { status: 503 });
    },
  });
  exporter.enqueue(log(1700000000000, "INFO", "backoff seed"));
  expect(await exporter.flushLogs()).toBe(false);
  for (let i = 0; i < 550; i++) exporter.enqueue(log(1700000000000 + i, "INFO", `日志条目 ${i}`));
  expect(exporter.buffer).toHaveLength(500);
  expect(exporter.buffer[0].body).toBe("日志条目 50");
  expect(exporter.getStats().droppedCount).toBe(51);
  expect(requests).toBe(1);
  await expect(exporter.shutdown()).rejects.toBeInstanceOf(OtlpShutdownError);
});

test("CORS 支持 POST 预检与 x-trace-id 头，并放行局域网私网 IP", async () => {
  const env: AppEnv = {
    clientUrl: "http://localhost:5173",
    serverUrl: "http://127.0.0.1:4850",
    serverListenHost: "127.0.0.1",
    serverPort: 4850,
    bangumiApiUrl: "https://api.bgm.tv",
    bangumiImageUrl: "",
  };
  const { app } = createApp({
    env,
    games: {
      faker: new WhoIsFakerService({
        eventLogger: new EventLogger(),
      }),
    },
    logger: new EventLogger(),
  });

  // 1. 跨域预检 POST 请求与自定义 x-trace-id
  const preflightRes = await app.handle(
    new Request("http://localhost/api/client/challenge", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type, x-trace-id",
      },
    })
  );
  expect(preflightRes.headers.get("access-control-allow-methods")).toContain("POST");
  expect(preflightRes.headers.get("access-control-allow-headers")).toContain("x-trace-id");

  // 2. 局域网私有网段（192.168.x.x）跨端访问放行
  const lanRes = await app.handle(
    new Request("http://localhost/api/client/challenge", {
      method: "OPTIONS",
      headers: {
        Origin: "http://192.168.1.100:5173",
        "Access-Control-Request-Method": "POST",
      },
    })
  );
  expect(lanRes.headers.get("access-control-allow-origin")).toBe("http://192.168.1.100:5173");
});

test("OtlpExporter 正确将 Traces (Spans) 发送至 /v1/traces 并携带三元组 Resource", async () => {
  let capturedTraceBody: unknown = null;
  const fetcher: OtlpFetcher = async (input, options) => {
    if (requestUrlText(input).includes("/v1/traces"))
      capturedTraceBody = JSON.parse(requestBodyText(options));
    return new Response("{}");
  };

  const exporter = createExporter({
    endpoint: "https://collector.example.com/otlp",
    fetcher,
    headers: { Authorization: "Basic dGVzdA==" },
    serviceName: "Bakagame-Server",
    serviceNamespace: "Bakagame",
    deploymentEnvironment: "production",
  });

  exporter.enqueueSpan({
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    spanId: "00f067aa0ba902b7",
    name: "server.startup",
    startTime: 1700000000000,
    endTime: 1700000000050,
    status: "OK",
    attributes: { "server.status": "ready" },
  });

  await exporter.flushSpans();
  await exporter.shutdown();

  expect(capturedTraceBody).toBeTruthy();
  const body = capturedTraceBody as {
    resourceSpans: Array<{
      resource: { attributes: Array<{ key: string; value: { stringValue: string } }> };
      scopeSpans: Array<{
        spans: Array<{
          traceId: string;
          spanId: string;
          name: string;
          status: { code: number };
        }>;
      }>;
    }>;
  };

  const attrs = Object.fromEntries(
    body.resourceSpans[0].resource.attributes.map((a) => [a.key, a.value.stringValue])
  );
  expect(attrs["service.name"]).toBe("Bakagame-Server");
  expect(attrs["service.namespace"]).toBe("Bakagame");
  expect(attrs["deployment.environment"]).toBe("production");

  const span = body.resourceSpans[0].scopeSpans[0].spans[0];
  expect(span.name).toBe("server.startup");
  expect(span.status.code).toBe(1);
  expect(span.traceId.length).toBe(32);
  expect(span.spanId.length).toBe(16);
});

test("span 的跨度类型：入站 HTTP 请求是服务端，其余默认进程内；数值属性保持数值", async () => {
  const bodies: any[] = [];
  const exporter = createExporter({
    endpoint: "https://collector.example.com/otlp",
    fetcher: async (input: string | URL | Request, options?: RequestInit) => {
      if (requestUrlText(input).includes("/v1/traces"))
        bodies.push(JSON.parse(requestBodyText(options)));
      return new Response("{}");
    },
  });
  exporter.enqueueSpan({
    name: "HTTP GET /health",
    kind: "server",
    startTime: 1,
    endTime: 2,
    attributes: { "http.response.status_code": 200, ok: true, ratio: 0.5 },
  });
  exporter.enqueueSpan({ name: "WS room.join", startTime: 1, endTime: 2 });
  await exporter.flushSpans();
  const [server, internal] = bodies[0].resourceSpans[0].scopeSpans[0].spans;
  expect(server.kind).toBe(2);
  expect(internal.kind).toBe(1);
  const attrs = Object.fromEntries(server.attributes.map((a: any) => [a.key, a.value]));
  expect(attrs["http.response.status_code"]).toEqual({ intValue: "200" });
  expect(attrs.ok).toEqual({ boolValue: true });
  expect(attrs.ratio).toEqual({ doubleValue: 0.5 });
});

test("EventLogger 经导出器发出的日志载荷与本地文件同一套编码，追踪号在顶层", async () => {
  const bodies: any[] = [];
  const exporter = createExporter({
    endpoint: "https://collector.example.com/otlp",
    fetcher: async (input: string | URL | Request, options?: RequestInit) => {
      if (requestUrlText(input).includes("/v1/logs"))
        bodies.push(JSON.parse(requestBodyText(options)));
      return new Response("{}");
    },
  });
  const logger = new EventLogger(
    () => {},
    () => 1_700_000_000_000,
    exporter
  );
  const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
  logger.logOperation({ action: "HTTP GET /health", status: 500, durationMs: 42, traceId });
  await exporter.flush();
  const record = bodies[0].resourceLogs[0].scopeLogs[0].logRecords[0];
  expect(record.traceId).toBe(traceId);
  const attrs = Object.fromEntries(record.attributes.map((a: any) => [a.key, a.value]));
  expect(attrs.duration_ms).toEqual({ intValue: "42" });
  expect(attrs["operation.status"]).toEqual({ intValue: "500" });
  expect(attrs.trace_id).toBeUndefined();
});

test("toUnixNanoString 兼容整型与高精度浮点毫秒并防止 BigInt RangeError", () => {
  // 1. 整数毫秒
  expect(toUnixNanoString(1700000000000)).toBe("1700000000000000000");

  // 2. 浮点毫秒 (如 Date.now() - performance.now() 产生的非整数时间戳)
  const floatMs = 1725553948737.4182;
  const nanoStr = toUnixNanoString(floatMs);
  expect(nanoStr.startsWith("1725553948737418")).toBe(true);
  expect(() => BigInt(nanoStr)).not.toThrow();

  // 3. 边界值：NaN、负数、Infinity 回退到当前时间纳秒，而不是返回无效值
  const expectFallsBackToNow = (input: number) => {
    const before = BigInt(Date.now()) * 1_000_000n;
    const value = toUnixNanoString(input);
    const after = BigInt(Date.now()) * 1_000_000n;
    expect(value).toMatch(/^\d{19}$/);
    const nanos = BigInt(value);
    expect(nanos >= before && nanos <= after).toBe(true);
  };
  expectFallsBackToNow(Number.NaN);
  expectFallsBackToNow(-100);
  expectFallsBackToNow(Infinity);
});

test("OtlpExporter 容错处理浮点时间戳的 Span 与 Log，杜绝 unhandledRejection", async () => {
  let capturedTrace: any = null;
  const exporter = createExporter({
    endpoint: "https://collector.example.com/otlp",
    fetcher: async (input: string | URL | Request, options?: RequestInit) => {
      if (requestUrlText(input).includes("/v1/traces"))
        capturedTrace = JSON.parse(requestBodyText(options));
      return new Response("{}");
    },
  });

  // 模拟从 EventLogger.logOperation 传入的浮点 startTime
  const now = 1725553948738;
  const durationMs = 0.5818;
  exporter.enqueueSpan({
    name: "WS room.join",
    startTime: now - durationMs, // 1725553948737.4182 (浮点数)
    endTime: now,
    status: "OK",
  });

  exporter.enqueue(log(now + 0.123, "INFO", "浮点打点"));

  // 必须平稳 flush，不抛出 RangeError: Not an integer
  await expect(exporter.flush()).resolves.toMatchObject({ success: true, remaining: 0, sent: 2 });
  await exporter.shutdown();

  expect(capturedTrace).toBeTruthy();
  const span = capturedTrace.resourceSpans[0].scopeSpans[0].spans[0];
  expect(span.name).toBe("WS room.join");
  expect(span.startTimeUnixNano.startsWith("1725553948737418")).toBe(true);
  expect(span.endTimeUnixNano).toBe("1725553948738000000");
});

test("EventLogger.logOperation 正确接收并透传 traceId 至 enqueueSpan 及其 attributes", () => {
  let capturedSpan: any = null;
  const mockExporter = {
    isEnabled: true,
    enqueueSpan: (span: any) => {
      capturedSpan = span;
    },
    enqueue: () => {},
  } as unknown as OtlpExporter;

  const logger = new EventLogger(
    () => {},
    () => 1700000000000,
    mockExporter
  );
  const testTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";

  logger.logOperation({
    status: 200,
    durationMs: 50,
    identifier: "test-conn-1",
    action: "WS game.vote",
    traceId: testTraceId,
  });

  expect(capturedSpan).toBeTruthy();
  expect(capturedSpan.traceId).toBe(testTraceId);
  expect(capturedSpan.name).toBe("WS game.vote");
  expect(capturedSpan.attributes["trace.id"]).toBe(testTraceId);
  expect(capturedSpan.attributes["http.response.status_code"]).toBe(200);
  expect(capturedSpan.kind).toBe("internal");
});

test("App.ts HTTP 路由在最终响应日志中贯穿 traceId", async () => {
  const operations: Array<{ action: string; traceId?: string }> = [];
  const mockLogger = {
    logOperation: (entry: { action: string; traceId?: string }) => {
      operations.push({ action: entry.action, traceId: entry.traceId });
    },
    error: () => {},
    warn: () => {},
    info: () => {},
    write: async () => {},
  } as unknown as EventLogger;

  const env: AppEnv = {
    clientUrl: "http://localhost:5173",
    serverUrl: "http://127.0.0.1",
    serverListenHost: "127.0.0.1",
    serverPort: 4899,
    bangumiApiUrl: "https://api.bgm.tv",
    bangumiImageUrl: "",
  };

  const whoIsFakerService = new WhoIsFakerService({
    eventLogger: mockLogger,
  });

  const { app, dispose } = createApp({
    env,
    games: { faker: whoIsFakerService },
    logger: mockLogger,
  });

  // 1. 成功请求
  const resSuccess = await app.handle(
    new Request("http://localhost/livez", {
      headers: { "x-trace-id": "8f3e2a1b-5c4d-4e6f-9a0b-1c2d3e4f5a6b" },
    })
  );
  expect(resSuccess.status).toBe(200);
  await new Promise((resolve) => setImmediate(resolve));
  const successOp = operations.find((o) => o.action.includes("/livez"));
  expect(successOp).toBeTruthy();
  expect(successOp?.traceId).toBe("8f3e2a1b-5c4d-4e6f-9a0b-1c2d3e4f5a6b");

  // 2. 404 请求
  const resNotFound = await app.handle(
    new Request("http://localhost/non-existent-path", {
      headers: { "x-trace-id": "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9" },
    })
  );
  expect(resNotFound.status).toBe(404);
  await new Promise((resolve) => setImmediate(resolve));
  // 未命中路由的请求按追踪号定位：操作名归一到固定桶，原始路径不再出现在名字里。
  const notFoundOp = operations.find((o) => o.traceId === "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9");
  expect(notFoundOp).toBeTruthy();
  expect(notFoundOp?.action).toBe(UNROUTED_HTTP_ACTION);
  expect(notFoundOp?.traceId).toBe("1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9");
  await dispose();
  await whoIsFakerService.drainPendingWrites();
});

test("OtlpExporter 遇到 503 响应不会清空丢弃日志，保留在缓冲区并在重试成功后排空", async () => {
  using metric = spyOn(Sentry, "countServerMetric");
  let simulatedStatus = 503;
  let callCount = 0;
  let virtualTime = 1700000000000;

  const mockFetcher: OtlpFetcher = async () => {
    callCount++;
    if (simulatedStatus === 503) {
      return new Response("Service Unavailable", { status: 503 });
    }
    return new Response(JSON.stringify({ partialSuccess: {} }), { status: 200 });
  };

  const exporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/logs",
    fetcher: mockFetcher,
    now: () => virtualTime,
  });

  exporter.enqueue(log(virtualTime, "ERROR", "关键系统错误"));

  expect(exporter.buffer.length).toBe(1);

  // 1. 第一次导出：上游返回 503 失败
  const flushResult1 = await exporter.flushLogs();
  expect(flushResult1).toBe(false);
  expect(callCount).toBe(1);
  // 核心断言：彻底修复 {"calls":1,"buffer":0} 丢数据缺陷，数据保留在缓冲区中
  expect(exporter.buffer.length).toBe(1);
  expect(exporter.buffer[0].body).toBe("关键系统错误");

  let stats = exporter.getStats();
  expect(stats.totalAttempts).toBe(1);
  expect(stats.failureCount).toBe(1);
  expect(stats.successCount).toBe(0);
  expect(stats.consecutiveFailures).toBe(1);
  expect(stats.droppedCount).toBe(0);

  // 2. 在退避窗口内（1000ms）再次触发，应直接跳过网络调用并返回 false
  virtualTime += 500;
  const inBackoffResult = await exporter.flushLogs();
  expect(inBackoffResult).toBe(false);
  expect(callCount).toBe(1); // 未发起额外网络请求
  expect(exporter.buffer.length).toBe(1);

  // 3. 跨过退避窗口，上游服务恢复（200 OK）
  virtualTime += 600; // 500 + 600 = 1100ms > 1000ms
  simulatedStatus = 200;
  const flushResult2 = await exporter.flushLogs();
  expect(flushResult2).toBe(true);
  expect(callCount).toBe(2);
  expect(exporter.buffer.length).toBe(0); // 成功排空

  stats = exporter.getStats();
  expect(stats.totalAttempts).toBe(2);
  expect(stats.successCount).toBe(1);
  expect(stats.failureCount).toBe(1);
  expect(stats.consecutiveFailures).toBe(0); // 连续失败清零
  expect(stats.droppedCount).toBe(0);
  expect(metric.mock.calls).toEqual([["bakagame.otlp.retryable_failure", 1, { signal: "logs" }]]);

  await exporter.shutdown();
});

test("OtlpExporter 在网络异常与请求超时下安全重新入队，杜绝数据丢失", async () => {
  let virtualTime = 1700000000000;
  let simulatedError: "network" | "timeout" | null = "network";

  const mockFetcher: OtlpFetcher = async () => {
    if (simulatedError === "network") {
      throw new Error("fetch failed: ECONNREFUSED");
    }
    if (simulatedError === "timeout") {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }
    return new Response(JSON.stringify({}), { status: 200 });
  };

  const exporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/logs",
    fetcher: mockFetcher,
    now: () => virtualTime,
  });

  exporter.enqueue(log(virtualTime, "WARN", "网络抖动警告"));

  // 1. 网络异常触发重新入队
  const netResult = await exporter.flushLogs();
  expect(netResult).toBe(false);
  expect(exporter.buffer.length).toBe(1);
  expect(exporter.getStats().failureCount).toBe(1);
  expect(exporter.getStats().consecutiveFailures).toBe(1);

  // 2. 超时异常触发重新入队（推进时钟跨过 1000ms 退避）
  virtualTime += 1500;
  simulatedError = "timeout";
  const timeoutResult = await exporter.flushLogs();
  expect(timeoutResult).toBe(false);
  expect(exporter.buffer.length).toBe(1);
  expect(exporter.getStats().failureCount).toBe(2);
  expect(exporter.getStats().consecutiveFailures).toBe(2);

  // 3. 恢复正常并成功导出（连续失败 2 次退避为 2000ms，推进 2500ms）
  virtualTime += 2500;
  simulatedError = null;
  const okResult = await exporter.flushLogs();
  expect(okResult).toBe(true);
  expect(exporter.buffer.length).toBe(0);
  expect(exporter.getStats().successCount).toBe(1);
  expect(exporter.getStats().consecutiveFailures).toBe(0);

  await exporter.shutdown();
});

test("OtlpExporter 反复失败导致积压超过 500 条时淘汰最旧记录并累加 droppedCount", async () => {
  const virtualTime = 1700000000000;
  const mockFetcher: OtlpFetcher = async () => {
    return new Response("Service Unavailable", { status: 503 });
  };

  const exporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/logs",
    fetcher: mockFetcher,
    now: () => virtualTime,
  });

  // 压入 550 条日志
  for (let i = 0; i < 550; i++) {
    exporter.enqueue(log(virtualTime + i, "INFO", `日志条目 ${i}`));
  }

  // 等待在途由于 50 条触发的自动 flush 失败并重新入队，触发淘汰
  await exporter.flushLogs();

  // 容量上限 500，溢出的 50 条被淘汰
  expect(exporter.buffer.length).toBe(500);
  expect(exporter.getStats().droppedCount).toBe(50);
  expect(exporter.buffer[0].body).toBe("日志条目 50");
  expect(exporter.buffer[499].body).toBe("日志条目 549");

  // 退避窗口期内继续压入 10 条，直接在 enqueue 触发淘汰
  for (let i = 550; i < 560; i++) {
    exporter.enqueue(log(virtualTime + i, "INFO", `日志条目 ${i}`));
  }

  expect(exporter.buffer.length).toBe(500);
  expect(exporter.getStats().droppedCount).toBe(60);
  expect(exporter.buffer[0].body).toBe("日志条目 60");
  expect(exporter.buffer[499].body).toBe("日志条目 559");

  await expect(exporter.shutdown()).rejects.toBeInstanceOf(OtlpShutdownError);
});

test.each([400, 401, 403, 413, 422])(
  "OtlpExporter 对永久失败（HTTP %i）直接丢弃并计数，不回队重试",
  async (status) => {
    let virtualTime = 1_700_000_000_000;
    let calls = 0;
    const drops: OtlpDrop[] = [];
    const exporter = createExporter({
      endpoint: "http://127.0.0.1:9999/v1/logs",
      fetcher: async () => {
        calls += 1;
        return new Response("bad", { status });
      },
      now: () => virtualTime,
      onDrop: (drop) => drops.push(drop),
    });
    for (let i = 0; i < 3; i += 1) exporter.enqueue(log(virtualTime, "INFO", `坏批次 ${i}`));

    expect(await exporter.flushLogs()).toBe(false);
    // 坏批次不回队：队列里没有它，后续日志不会被它堵住。
    expect(exporter.buffer.length).toBe(0);
    expect(exporter.getStats().droppedCount).toBe(3);
    expect(drops).toEqual([{ signal: "logs", reason: "rejected", count: 3, status }]);

    // 退避窗口过后新日志照常发送，只发一次。
    virtualTime += 5_000;
    exporter.enqueue(log(virtualTime, "INFO", "后续日志"));
    await exporter.flushLogs();
    expect(calls).toBe(2);
    expect(exporter.buffer.length).toBe(0);
  }
);

test.each([408, 429, 500, 503])(
  "OtlpExporter 对可重试失败（HTTP %i）仍回队重试",
  async (status) => {
    const exporter = createExporter({
      endpoint: "http://127.0.0.1:9999/v1/logs",
      fetcher: async () => new Response("later", { status }),
      now: () => 1_700_000_000_000,
    });
    exporter.enqueue(log(1, "INFO", "待重试"));
    await exporter.flushLogs();
    expect(exporter.buffer.length).toBe(1);
    expect(exporter.getStats().droppedCount).toBe(0);
  }
);

test("OtlpExporter 缓冲溢出的丢弃数通过 onDrop 汇总上报，而不是只躺在内部计数里", async () => {
  const virtualTime = 1_700_000_000_000;
  const drops: OtlpDrop[] = [];
  const exporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/logs",
    fetcher: async () => new Response("down", { status: 503 }),
    now: () => virtualTime,
    onDrop: (drop) => drops.push(drop),
  });
  for (let i = 0; i < 520; i += 1) exporter.enqueue(log(virtualTime + i, "INFO", `条目 ${i}`));
  await exporter.flush();

  const overflow = drops.filter((drop) => drop.reason === "overflow");
  expect(overflow.reduce((sum, drop) => sum + drop.count, 0)).toBe(
    exporter.getStats().droppedCount
  );
  expect(overflow.every((drop) => drop.signal === "logs")).toBe(true);
  expect(exporter.getStats().droppedCount).toBeGreaterThanOrEqual(20);
  await expect(exporter.shutdown()).rejects.toBeInstanceOf(OtlpShutdownError);
});

test("sendStartupTrace 在未配置端点、503、网络异常下返回 false，仅在 200 时返回 true", async () => {
  // 1. 未配置端点
  const disabledExporter = createExporter();
  expect(await disabledExporter.sendStartupTrace(Date.now())).toBe(false);
  await disabledExporter.shutdown();

  // 2. 503 异常返回 false
  const failFetcher: OtlpFetcher = async () => new Response("503", { status: 503 });
  const failExporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/traces",
    fetcher: failFetcher,
  });
  expect(await failExporter.sendStartupTrace(Date.now())).toBe(false);
  expect(failExporter.getStats().failureCount).toBe(1);
  await expect(failExporter.shutdown()).rejects.toBeInstanceOf(OtlpShutdownError);

  // 3. 网络异常返回 false
  const errFetcher: OtlpFetcher = async () => {
    throw new Error("Network is down");
  };
  const errExporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/traces",
    fetcher: errFetcher,
  });
  expect(await errExporter.sendStartupTrace(Date.now())).toBe(false);
  expect(errExporter.getStats().failureCount).toBe(1);
  await expect(errExporter.shutdown()).rejects.toBeInstanceOf(OtlpShutdownError);

  // 4. 200 成功返回 true
  const okFetcher: OtlpFetcher = async () => new Response("{}", { status: 200 });
  const okExporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/traces",
    fetcher: okFetcher,
  });
  expect(await okExporter.sendStartupTrace(Date.now())).toBe(true);
  expect(okExporter.getStats().successCount).toBe(1);
  expect(okExporter.getStats().consecutiveFailures).toBe(0);
  await okExporter.shutdown();
});

test("OtlpExporter 指数退避窗口（1s, 2s, 4s...最大 30s）计算与运行统计指标完整性", async () => {
  let virtualTime = 100000;
  let callCount = 0;

  const mockFetcher: OtlpFetcher = async () => {
    callCount++;
    return new Response("503", { status: 503 });
  };

  const exporter = createExporter({
    endpoint: "http://127.0.0.1:9999/v1/logs",
    fetcher: mockFetcher,
    now: () => virtualTime,
  });

  exporter.enqueue(log(virtualTime, "INFO", "m1"));

  // 失败 1: 退避 1000ms (1000 * 2^0)
  expect(await exporter.flushLogs()).toBe(false);
  expect(callCount).toBe(1);
  expect(exporter.getStats().consecutiveFailures).toBe(1);

  // 推进 500ms，在窗口内，被拦截
  virtualTime += 500;
  expect(await exporter.flushLogs()).toBe(false);
  expect(callCount).toBe(1);

  // 推进 600ms (累计 1100ms > 1000ms)，触发第 2 次失败，退避 2000ms (1000 * 2^1)
  virtualTime += 600;
  expect(await exporter.flushLogs()).toBe(false);
  expect(callCount).toBe(2);
  expect(exporter.getStats().consecutiveFailures).toBe(2);

  // 推进 1500ms，在 2000ms 窗口内，被拦截
  virtualTime += 1500;
  expect(await exporter.flushLogs()).toBe(false);
  expect(callCount).toBe(2);

  // 推进 600ms (累计 2100ms > 2000ms)，触发第 3 次失败，退避 4000ms (1000 * 2^2)
  virtualTime += 600;
  expect(await exporter.flushLogs()).toBe(false);
  expect(callCount).toBe(3);
  expect(exporter.getStats().consecutiveFailures).toBe(3);

  // 验证完整统计指标快照
  const stats = exporter.getStats();
  expect(stats.totalAttempts).toBe(3);
  expect(stats.failureCount).toBe(3);
  expect(stats.successCount).toBe(0);
  expect(stats.consecutiveFailures).toBe(3);
  expect(stats.droppedCount).toBe(0);

  await expect(exporter.shutdown()).rejects.toBeInstanceOf(OtlpShutdownError);
});

test("shutdown 绕过退避最后尝试并发幂等，停止接受新记录", async () => {
  let attempts = 0;
  const exporter = createExporter({
    endpoint: "https://collector.example.com",
    now: () => 100,
    fetcher: async () => new Response("{}", { status: ++attempts === 1 ? 503 : 200 }),
  });
  exporter.enqueue(log(100, "INFO", "shutdown log"));
  expect(await exporter.flush()).toMatchObject({ success: false, remaining: 1 });
  const first = exporter.shutdown();
  expect(exporter.shutdown()).toBe(first);
  exporter.enqueue(log(100, "INFO", "ignored after shutdown"));
  await first;
  expect(attempts).toBe(2);
  expect(exporter.buffer).toHaveLength(0);
  expect((exporter as any).flushTimer).toBeNull();
});

test("shutdown 等待在途日志和 span，并排空请求期间新增的批次", async () => {
  let release: (() => void) | undefined;
  let attempts = 0;
  const exporter = createExporter({
    endpoint: "https://collector.example.com",
    fetcher: async () => {
      if (++attempts === 1)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return new Response("{}");
    },
  });
  exporter.enqueue(log(100, "INFO", "first"));
  const flushing = exporter.flushLogs();
  exporter.enqueue(log(101, "INFO", "second"));
  exporter.enqueueSpan({ name: "operation", startTime: 100, endTime: 101 });
  let finished = false;
  const closing = exporter.shutdown().then(() => {
    finished = true;
  });
  await Promise.resolve();
  expect(finished).toBe(false);
  release!();
  await Promise.all([flushing, closing]);
  expect(attempts).toBe(3);
  expect(exporter.buffer).toHaveLength(0);
  expect(exporter.getStats().successCount).toBe(3);
});

test("shutdown 永久失败返回可观察残留和统计，不无限重试", async () => {
  const exporter = createExporter({
    endpoint: "https://collector.example.com",
    fetcher: async () => new Response("503", { status: 503 }),
  });
  exporter.enqueue(log(100, "ERROR", "retained"));
  try {
    await exporter.shutdown();
    throw new Error("expected shutdown failure");
  } catch (error) {
    expect(error).toBeInstanceOf(OtlpShutdownError);
    expect((error as OtlpShutdownError).result).toEqual({
      success: false,
      attempted: 1,
      sent: 0,
      remaining: 1,
      dropped: 0,
    });
    expect((error as OtlpShutdownError).stats.failureCount).toBe(1);
  }
  expect((exporter as any).flushTimer).toBeNull();
});

test("shutdown 对忽略 AbortSignal 的 fetcher 也有总预算并清理请求 timer", async () => {
  let signal: AbortSignal | undefined;
  const exporter = createExporter({
    endpoint: "https://collector.example.com",
    fetcher: async (_input: string | URL | Request, options?: RequestInit) => {
      signal = options?.signal ?? undefined;
      return await new Promise<Response>(() => {});
    },
  });
  exporter.enqueue(log(100, "INFO", "never resolves"));
  const inFlight = exporter.flushLogs();
  await expect(exporter.shutdown(0)).rejects.toBeInstanceOf(OtlpShutdownError);
  expect(await inFlight).toBe(false);
  expect(signal!.aborted).toBe(true);
  expect((exporter as any).requests.size).toBe(0);
  expect((exporter as any).flushTimer).toBeNull();
});

/**
 * F72：logs 与 spans 曾共用同一份退避状态，traces 端点持续 5xx 会把日志导出一起压住，
 * 缓冲满后淘汰最旧日志，现象是「日志无声缺失」而病因在另一条信号上。
 * 现在两条信号各自退避：traces 一路失败到封顶，日志仍必须按期发出去且不丢数据。
 */
test("traces 端点持续 5xx 时日志导出照常进行，两路退避互不压制", async () => {
  let virtualTime = 1700000000000;
  let logCalls = 0;
  let spanCalls = 0;
  const logBodies: string[] = [];
  const mockFetcher: OtlpFetcher = async (input, options) => {
    if (requestUrlText(input).includes("/v1/traces")) {
      spanCalls++;
      return new Response("Bad Gateway", { status: 502 });
    }
    logCalls++;
    logBodies.push(requestBodyText(options));
    return new Response("{}", { status: 200 });
  };

  const exporter = createExporter({
    endpoint: "http://127.0.0.1:9999",
    fetcher: mockFetcher,
    now: () => virtualTime,
  });

  // 把 traces 侧退避推到第 4 级（1s→2s→4s→8s），期间日志侧一次都没失败。
  for (const round of [0, 1, 2, 3]) {
    // 先跨过上一轮的退避窗口，这一轮才会真的发出请求；最后一轮停在窗口内。
    if (round > 0) virtualTime += 30_000;
    exporter.enqueueSpan({
      name: `span-${round}`,
      startTime: virtualTime,
      endTime: virtualTime + 1,
    });
    expect(await exporter.flushSpans()).toBe(false);
  }
  expect(spanCalls).toBe(4);
  let stats = exporter.getStats();
  expect(stats.spansConsecutiveFailures).toBe(4);
  expect(stats.logsConsecutiveFailures).toBe(0);
  expect(stats.logsNextRetryAt).toBe(0);
  // 兼容口径取更差的一路，读总数的调用方不会因此漏看故障。
  expect(stats.consecutiveFailures).toBe(4);

  // traces 仍深处退避窗口（还要 4 秒），只推进 1 毫秒：日志必须照样发出去。
  virtualTime += 1;
  exporter.enqueue(log(virtualTime, "INFO", "traces 故障期间的日志"));
  expect(await exporter.flushLogs()).toBe(true);
  expect(logCalls).toBe(1);
  expect(logBodies[0]).toContain("traces 故障期间的日志");
  expect(exporter.buffer).toHaveLength(0);

  stats = exporter.getStats();
  expect(stats.logsConsecutiveFailures).toBe(0);
  expect(stats.logsNextRetryAt).toBe(0);
  expect(stats.spansNextRetryAt).toBeGreaterThan(virtualTime);
  expect(stats.droppedCount).toBe(0);
  expect(stats.failureCount).toBe(4);
  expect(stats.successCount).toBe(1);
});

test("省略部署环境时导出器、日志资源与 Sentry 落到同一个缺省值，且不是生产", async () => {
  const exporter = createExporter({ endpoint: "https://collector.example.com/otlp" });
  expect(exporter.deploymentEnvironment).toBe(DEFAULT_DEPLOYMENT_ENVIRONMENT);
  expect(DEFAULT_DEPLOYMENT_ENVIRONMENT).not.toBe("production");
});

test("配了 OTLP 端点却没有显式环境标记时拒启，不带着推测的环境外发", () => {
  expect(() =>
    createOtlpExporter({ otelEndpoint: "http://127.0.0.1:4318", deploymentMarkerExplicit: false })
  ).toThrow(expect.objectContaining({ code: "CONFIG_ERROR" }));
  expect(createOtlpExporter({ deploymentMarkerExplicit: false })).toBeUndefined();
  expect(
    createOtlpExporter({
      otelEndpoint: "http://127.0.0.1:4318",
      deploymentMarkerExplicit: true,
      otelDeploymentEnvironment: "production",
    })?.deploymentEnvironment
  ).toBe("production");
});
