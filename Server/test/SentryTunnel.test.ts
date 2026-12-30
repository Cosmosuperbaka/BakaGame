import { describe, expect, it } from "bun:test";
import {
  createTunnelFailureReporter,
  MAX_ENVELOPE_BYTES,
  SENTRY_TUNNEL_FAILURE_METRIC,
  SENTRY_TUNNEL_ISSUE_INTERVAL_MS,
  SENTRY_TUNNEL_TRANSIENT_THRESHOLD,
  SENTRY_TUNNEL_TRANSIENT_WINDOW_MS,
  sentryTunnelRoutes,
} from "../src/transport/routes/SentryTunnel";
import { ThreeTierRateLimiter } from "../src/infrastructure/RateLimiter";
import { requestUrlText } from "./RequestFixtures";
import { fakeFetch } from "./support/Fetch";

/** 全仓统一的失败信封：`{ error: { code, message, traceId? } }`，独立挂载本路由时没有 traceId。 */
type FailureBody = { error?: { code: string; message: string; traceId?: string } };

describe("SentryTunnel (同源信封代理与安全校验)", () => {
  const allowedProjectIds = ["100001", "100002"];

  it("拦截空载荷并返回 400", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: "",
      })
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.message).toBe("Empty envelope payload");
  });

  it("拦截畸形 JSON 头部并返回 400", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: "{not-json\n{}\n{}",
      })
    );
    expect(res.status).toBe(400);
  });

  it("拦截缺少 DSN 的信封并返回 400", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: JSON.stringify({ sdk: { name: "sentry.javascript.react" } }),
      })
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("MISSING_DSN");
    expect(json.error?.message).toBe("Missing DSN in envelope header");
  });

  it("防范 SSRF：拦截非官方 Ingest 且未授权的外部恶意域名 (如 sentry.evil.example) 并返回 403", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const payload = `${JSON.stringify({ dsn: "https://x@sentry.evil.example/100001" })}\n{}\n{}`;
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
      })
    );
    expect(res.status).toBe(403);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("FORBIDDEN_DSN_HOST");
    expect(json.error?.message).toBe("Forbidden DSN host");
  });

  it("安全防线：拦截不安全 HTTP 协议并返回 403", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const payload = `${JSON.stringify({ dsn: "http://o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
      })
    );
    expect(res.status).toBe(403);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("FORBIDDEN_DSN_PROTOCOL");
    expect(json.error?.message).toBe("Forbidden DSN protocol");
  });

  it("安全防线：拦截非 443 自定义端口并返回 403", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const payload = `${JSON.stringify({ dsn: "https://o000000.ingest.us.sentry.io:8443/100001" })}\n{}\n{}`;
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
      })
    );
    expect(res.status).toBe(403);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("FORBIDDEN_DSN_PORT");
    expect(json.error?.message).toBe("Forbidden DSN port");
  });

  it("安全防线：拦截非法 DSN 路径格式并返回 403", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const payload = `${JSON.stringify({ dsn: "https://o000000.ingest.us.sentry.io/100001/malicious/path" })}\n{}\n{}`;
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
      })
    );
    expect(res.status).toBe(403);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("INVALID_DSN_PATH");
    expect(json.error?.message).toBe("Invalid DSN project path");
  });

  it("防范开放中继：拦截不在白名单内的未知 project ID 并返回 403", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const payload = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/999999" })}\n{}\n{}`;
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
      })
    );
    expect(res.status).toBe(403);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("PROJECT_NOT_ALLOWED");
    expect(json.error?.message).toContain("is not allowed");
  });

  it("安全防线：拦截超出 256KB 限制的超大载荷并返回 413 Payload Too Large", async () => {
    const app = sentryTunnelRoutes({ allowedProjectIds });
    const hugeBody = "a".repeat(MAX_ENVELOPE_BYTES + 1024);
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: hugeBody,
      })
    );
    expect(res.status).toBe(413);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("PAYLOAD_TOO_LARGE");
    expect(json.error?.message).toBe("Payload Too Large");
  });

  it("应用级限流：请求频率超限时返回 429 Too Many Requests", async () => {
    const mockFetcher = fakeFetch(() => new Response("{}", { status: 200 }));
    const limiter = new ThreeTierRateLimiter({ windowMs: 60_000, ipMaxRequests: 2 });
    const app = sentryTunnelRoutes({
      allowedProjectIds,
      rateLimiter: limiter,
      fetcher: mockFetcher,
    });
    const payload = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

    const headers = { "x-forwarded-for": "192.168.1.100" };
    const r1 = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
        headers,
      })
    );
    expect(r1.status).toBe(200);
    // 放行时也要报额度：调用方据此安排上报节奏，而不是撞墙后才发现。
    expect(r1.headers.get("x-ratelimit-limit")).toBe("2");
    expect(r1.headers.get("x-ratelimit-remaining")).toBe("1");
    expect(r1.headers.get("retry-after")).toBeNull();

    const r2 = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
        headers,
      })
    );
    expect(r2.status).toBe(200);
    expect(r2.headers.get("x-ratelimit-remaining")).toBe("0");

    const r3 = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: payload,
        headers,
      })
    );
    expect(r3.status).toBe(429);
    const json = (await r3.json()) as FailureBody;
    expect(json.error?.code).toBe("RATE_LIMITED");
    expect(json.error?.message).toBe("Too Many Requests");
    expect(Number(r3.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(r3.headers.get("x-ratelimit-remaining")).toBe("0");
  });

  it("合法信封通过 Mock fetcher 安全转发至 Sentry 端点并返回 200", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";

    const mockFetcher = fakeFetch(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = requestUrlText(input);
      capturedMethod = init?.method ?? "GET";
      capturedHeaders = (init?.headers as Record<string, string>) ?? {};
      capturedBody = await new Response(init?.body).text();
      return new Response(JSON.stringify({ id: "event-id-123" }), { status: 200 });
    });

    const app = sentryTunnelRoutes({ allowedProjectIds, fetcher: mockFetcher });
    const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{"type":"event"}\n{"message":"Test React Crash"}`;

    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok?: boolean };
    expect(json.ok).toBe(true);

    expect(capturedUrl).toBe("https://o000000.ingest.us.sentry.io/api/100001/envelope/");
    expect(capturedMethod).toBe("POST");
    expect(capturedHeaders["Content-Type"]).toBe("application/x-sentry-envelope");
    expect(capturedBody).toBe(envelope);
  });

  it("支持通过 allowedHosts 与 sentryDsn 配置企业私有 Sentry 域名", async () => {
    const mockFetcher = fakeFetch(() => new Response("{}", { status: 200 }));
    const app = sentryTunnelRoutes({
      allowedProjectIds: ["200"],
      sentryDsn: "https://key@sentry.mycorp.example/200",
      fetcher: mockFetcher,
    });
    const envelope = `${JSON.stringify({ dsn: "https://key@sentry.mycorp.example/200" })}\n{}\n{}`;
    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );
    expect(res.status).toBe(200);
  });

  it("上游 429 保留退避语义并转达 Retry-After，不透传上游响应体", async () => {
    const mockFetcher = fakeFetch(() => {
      return new Response("Too Many Requests", {
        status: 429,
        headers: { "retry-after": "30", "x-sentry-rate-limits": "60:error:performance" },
      });
    });

    const app = sentryTunnelRoutes({ allowedProjectIds, fetcher: mockFetcher });
    const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(res.headers.get("x-sentry-rate-limits")).toBe("60:error:performance");
    const json = (await res.json()) as { error?: { code?: string; message?: string } };
    expect(json.error?.code).toBe("UPSTREAM_RATE_LIMITED");
    expect(json.error?.message).not.toContain("Too Many Requests");
  });

  it("上游非 2xx 不透传状态码：4xx 折叠成 502，免得把 DSN 与项目状态透给匿名调用方", async () => {
    for (const upstreamStatus of [400, 403, 404, 413]) {
      const mockFetcher = fakeFetch(() => new Response("Denied", { status: upstreamStatus }));
      const app = sentryTunnelRoutes({ allowedProjectIds, fetcher: mockFetcher });
      const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

      const res = await app.handle(
        new Request("http://localhost/api/monitoring/sentry", { method: "POST", body: envelope })
      );

      expect(res.status).toBe(502);
      const json = (await res.json()) as { error?: { code?: string } };
      expect(json.error?.code).toBe("UPSTREAM_REJECTED");
      // 折叠后不能再带退避头：413 之类的 Retry-After 对调用方毫无意义。
      expect(res.headers.get("retry-after")).toBeNull();
    }
  });

  it("上游 fetch 遇到网络或 DNS 异常时降级为 warn 并返回 502 Bad Gateway，绝不触发 error 告警", async () => {
    const errorFetcher = fakeFetch(() => {
      throw new Error("DNS resolution failure to internal-network-secret:8080");
    });

    const loggedErrors: unknown[] = [];
    const loggedWarns: unknown[] = [];
    const mockLogger = {
      error: (msg: string, ctx?: unknown) => loggedErrors.push({ msg, ctx }),
      warn: (msg: string, ctx?: unknown) => loggedWarns.push({ msg, ctx }),
      info: () => {},
    };

    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: errorFetcher,
      logger: mockLogger,
    });
    const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );

    expect(res.status).toBe(502);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(Object.keys(json)).toEqual(["error"]);
    expect(JSON.stringify(json)).not.toContain("internal-network-secret");
    expect(loggedErrors.length).toBe(0);
    expect(loggedWarns.length).toBe(1);
  });

  it("上游 fetch 采用 Bun 连接失败文案时同样降级为 warn 并返回 502，杜绝误报内部故障", async () => {
    const bunErrorFetcher = fakeFetch(() => {
      throw new Error("Unable to connect. Is the computer able to access the url?");
    });

    const loggedErrors: unknown[] = [];
    const loggedWarns: unknown[] = [];
    const mockLogger = {
      error: (msg: string, ctx?: unknown) => loggedErrors.push({ msg, ctx }),
      warn: (msg: string, ctx?: unknown) => loggedWarns.push({ msg, ctx }),
      info: () => {},
    };

    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: bunErrorFetcher,
      logger: mockLogger,
    });
    const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );

    expect(res.status).toBe(502);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(loggedErrors.length).toBe(0);
    expect(loggedWarns.length).toBe(1);
  });

  it("上游失败被包装在 cause 链并携带 errno 编号时仍识别为网络异常", async () => {
    const wrappedErrorFetcher = fakeFetch(() => {
      const socketError = Object.assign(new Error("ConnectionRefused"), {
        code: "ConnectionRefused",
      });
      throw new Error("Failed to send envelope", { cause: socketError });
    });

    const loggedErrors: unknown[] = [];
    const loggedWarns: unknown[] = [];
    const mockLogger = {
      error: (msg: string, ctx?: unknown) => loggedErrors.push({ msg, ctx }),
      warn: (msg: string, ctx?: unknown) => loggedWarns.push({ msg, ctx }),
      info: () => {},
    };

    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: wrappedErrorFetcher,
      logger: mockLogger,
    });
    const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );

    expect(res.status).toBe(502);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("UPSTREAM_UNAVAILABLE");
    expect(loggedErrors.length).toBe(0);
    expect(loggedWarns.length).toBe(1);
  });

  it("上游 fetch 遭遇超时时降级为 warn 并返回 504 Gateway Timeout，绝不触发 error 告警", async () => {
    const timeoutFetcher = fakeFetch(() => {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    });

    const loggedErrors: unknown[] = [];
    const loggedWarns: unknown[] = [];
    const mockLogger = {
      error: (msg: string, ctx?: unknown) => loggedErrors.push({ msg, ctx }),
      warn: (msg: string, ctx?: unknown) => loggedWarns.push({ msg, ctx }),
      info: () => {},
    };

    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: timeoutFetcher,
      logger: mockLogger,
    });
    const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );

    expect(res.status).toBe(504);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("UPSTREAM_TIMEOUT");
    expect(loggedErrors.length).toBe(0);
    expect(loggedWarns.length).toBe(1);
  });

  it("未预期的内部异常返回 500 且使用 logger.error 记录并脱敏", async () => {
    const internalErrorFetcher = fakeFetch(() => {
      const err = new RangeError("Internal fatal memory exhaustion");
      throw err;
    });

    const loggedErrors: unknown[] = [];
    const mockLogger = {
      error: (msg: string, ctx?: unknown) => loggedErrors.push({ msg, ctx }),
      warn: () => {},
      info: () => {},
    };

    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: internalErrorFetcher,
      logger: mockLogger,
    });
    const envelope = `${JSON.stringify({ dsn: "https://mockkey@o000000.ingest.us.sentry.io/100001" })}\n{}\n{}`;

    const res = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
      })
    );

    expect(res.status).toBe(500);
    const json = (await res.json()) as FailureBody;
    expect(json.error?.code).toBe("INTERNAL_ERROR");
    expect(Object.keys(json)).toEqual(["error"]);
    expect(loggedErrors.length).toBe(1);
  });
});

it("二进制信封原字节转发且轮换来源仍受总预算限制", async () => {
  const prefix = new TextEncoder().encode(
    JSON.stringify({ dsn: "https://public@o000000.ingest.us.sentry.io/100001" }) + "\n"
  );
  const envelope = new Uint8Array([...prefix, 0xff, 0x00, 0x80, 0xc3, 0x28]);
  let forwarded: Uint8Array | undefined;
  const fetcher = Object.assign(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      forwarded = new Uint8Array(await new Response(init?.body).arrayBuffer());
      return new Response("{}", { status: 200 });
    },
    { preconnect: () => {} }
  );
  const app = sentryTunnelRoutes({
    allowedProjectIds: ["100001"],
    fetcher,
    rateLimiter: new ThreeTierRateLimiter({ globalMaxRequests: 2 }),
  });
  for (let index = 0; index < 3; index++) {
    const response = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
        headers: { "x-forwarded-for": `203.0.113.${index}` },
      })
    );
    expect(response.status).toBe(index < 2 ? 200 : 429);
  }
  expect(forwarded).toEqual(envelope);
});

describe("信封读取边界", () => {
  it("非法UTF8头与非对象JSON头返回400而不触发上游", async () => {
    const app = sentryTunnelRoutes({
      fetcher: fakeFetch(() => {
        throw new Error("禁止上游");
      }),
    });
    for (const body of [new Uint8Array([255, 10]), "null\n", "[]\n"]) {
      const response = await app.handle(
        new Request("http://localhost/api/monitoring/sentry", { method: "POST", body })
      );
      expect(response.status).toBe(400);
    }
  });
  it("无长度头的超大流立即取消，不继续缓存", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(MAX_ENVELOPE_BYTES + 1));
      },
      cancel() {
        cancelled = true;
      },
    });
    const app = sentryTunnelRoutes();
    const response = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body,
        duplex: "half",
      } as RequestInit)
    );
    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
  });
});

for (const realTransport of [false, true]) {
  it(`真实客户端 IP 按标头分桶，伪造 X-Forwarded-For 不扩预算（真实传输${realTransport}）`, async () => {
    let upstreamCalls = 0;
    const fetcher = Object.assign(
      async () => {
        upstreamCalls++;
        return new Response("{}", { status: 200 });
      },
      { preconnect: () => {} }
    );
    const app = sentryTunnelRoutes({
      allowedProjectIds: ["100001"],
      fetcher,
      rateLimiter: new ThreeTierRateLimiter({ ipMaxRequests: 2, globalMaxRequests: 100 }),
    });
    const started = realTransport ? app.listen({ hostname: "127.0.0.1", port: 0 }) : undefined;
    const base = started ? `http://127.0.0.1:${started.server!.port}` : "http://localhost";
    const envelope =
      JSON.stringify({ dsn: "https://public@o000000.ingest.us.sentry.io/100001" }) + "\n{}\n{}";
    try {
      for (let i = 0; i < 4; i++) {
        const request = new Request(`${base}/api/monitoring/sentry`, {
          method: "POST",
          body: envelope,
          headers: { "x-forwarded-for": `203.0.113.${i}, 127.0.0.1`, "x-real-ip": "198.51.100.7" },
        });
        const response = realTransport ? await fetch(request) : await app.handle(request);
        expect(response.status).toBe(i < 2 ? 200 : 429);
      }
      expect(upstreamCalls).toBe(2);
    } finally {
      await started?.stop(true);
    }
  });

  it(`轮换真实客户端 IP 标头仍受 peer 桶封顶（真实传输${realTransport}）`, async () => {
    let upstreamCalls = 0;
    const fetcher = Object.assign(
      async () => {
        upstreamCalls++;
        return new Response("{}", { status: 200 });
      },
      { preconnect: () => {} }
    );
    const app = sentryTunnelRoutes({
      allowedProjectIds: ["100001"],
      fetcher,
      rateLimiter: new ThreeTierRateLimiter({
        ipMaxRequests: 2,
        peerMaxRequests: 2,
        globalMaxRequests: 100,
      }),
    });
    const started = realTransport ? app.listen({ hostname: "127.0.0.1", port: 0 }) : undefined;
    const base = started ? `http://127.0.0.1:${started.server!.port}` : "http://localhost";
    const envelope =
      JSON.stringify({ dsn: "https://public@o000000.ingest.us.sentry.io/100001" }) + "\n{}\n{}";
    try {
      for (let i = 0; i < 4; i++) {
        const request = new Request(`${base}/api/monitoring/sentry`, {
          method: "POST",
          body: envelope,
          headers: { "x-real-ip": `198.51.100.${i}` },
        });
        const response = realTransport ? await fetch(request) : await app.handle(request);
        expect(response.status).toBe(i < 2 ? 200 : 429);
      }
      expect(upstreamCalls).toBe(2);
    } finally {
      await started?.stop(true);
    }
  });
}

it("非法真实 IP 标头退回 peer 桶，不给随机字符串发新桶", async () => {
  let upstreamCalls = 0;
  const fetcher = Object.assign(
    async () => {
      upstreamCalls++;
      return new Response("{}", { status: 200 });
    },
    { preconnect: () => {} }
  );
  const app = sentryTunnelRoutes({
    allowedProjectIds: ["100001"],
    fetcher,
    rateLimiter: new ThreeTierRateLimiter({ ipMaxRequests: 2, globalMaxRequests: 100 }),
  });
  const envelope =
    JSON.stringify({ dsn: "https://public@o000000.ingest.us.sentry.io/100001" }) + "\n{}\n{}";
  for (let i = 0; i < 3; i++) {
    const response = await app.handle(
      new Request("http://localhost/api/monitoring/sentry", {
        method: "POST",
        body: envelope,
        headers: { "x-real-ip": `not-an-ip-${i}` },
      })
    );
    expect(response.status).toBe(i < 2 ? 200 : 429);
  }
  expect(upstreamCalls).toBe(2);
});

describe("隧道自身故障的可见出口（采集链路不允许静默）", () => {
  const allowedProjectIds = ["100001"];
  const envelope =
    JSON.stringify({ dsn: "https://public@o000000.ingest.us.sentry.io/100001" }) + "\n{}\n{}";

  const postTunnel = (app: ReturnType<typeof sentryTunnelRoutes>) =>
    app.handle(
      new Request("http://localhost/api/monitoring/sentry", { method: "POST", body: envelope })
    );

  it.each([200, 503])("释放未读响应并转达分类限额与故障退避 %i", async (status) => {
    let cancelled = false;
    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: fakeFetch(
        () =>
          new Response(
            new ReadableStream({
              cancel() {
                cancelled = true;
              },
            }),
            {
              status,
              headers: {
                "x-sentry-rate-limits": "60:transaction:organization",
                "retry-after": "300",
              },
            }
          )
      ),
      failureReporter: { report: () => {} },
    });
    const result = await postTunnel(app);
    expect(result.status).toBe(status === 200 ? 200 : 502);
    expect(result.headers.get("x-sentry-rate-limits")).toBe("60:transaction:organization");
    expect(result.headers.get("retry-after")).toBe(status === 503 ? "120" : null);
    expect(cancelled).toBe(true);
  });

  it("有事件 ID 的错误瞬时失败后原样补发，持续失败只计一次", async () => {
    const body =
      JSON.stringify({
        dsn: "https://public@o000000.ingest.us.sentry.io/100001",
        event_id: "a".repeat(32),
      }) + '\n{"type":"event"}\n{}';
    for (const endStatus of [200, 503]) {
      const sent: unknown[] = [];
      const keepalive: (boolean | undefined)[] = [];
      const reported: string[] = [];
      const app = sentryTunnelRoutes({
        allowedProjectIds,
        fetcher: fakeFetch((_, init) => {
          sent.push(init?.body);
          keepalive.push(init?.keepalive);
          if (sent.length === 1 && endStatus === 200)
            throw new DOMException("timeout", "TimeoutError");
          return new Response(null, { status: sent.length === 1 ? 502 : endStatus });
        }),
        failureReporter: { report: (failure) => reported.push(failure.code) },
      });
      const result = await app.handle(
        new Request("http://localhost/api/monitoring/sentry", { method: "POST", body })
      );
      expect(result.status).toBe(endStatus === 200 ? 200 : 502);
      const raw = new TextEncoder().encode(body);
      expect(sent).toEqual([raw, raw]);
      expect(keepalive).toEqual([undefined, false]);
      expect(reported).toEqual(endStatus === 200 ? [] : ["UPSTREAM_UNAVAILABLE"]);
    }
  });

  it("上游不可达（抛网络异常）时降级 502 仍必须逐条打到专用故障出口", async () => {
    const reported: { code: string; status: number }[] = [];
    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: fakeFetch(() => {
        throw new Error("fetch failed");
      }),
      failureReporter: {
        report: (failure) => reported.push({ code: failure.code, status: failure.status }),
      },
    });

    const res = await postTunnel(app);
    expect(res.status).toBe(502);
    expect(reported).toEqual([{ code: "UPSTREAM_UNAVAILABLE", status: 502 }]);
  });

  it("上游返回 5xx 时同样进故障出口：经隧道转发的客户端事件正在整批丢失", async () => {
    const reported: string[] = [];
    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: fakeFetch(() => new Response("ingest down", { status: 503 })),
      failureReporter: { report: (failure) => reported.push(failure.code) },
    });

    const res = await postTunnel(app);
    expect(res.status).toBe(502);
    expect(reported).toEqual(["UPSTREAM_UNAVAILABLE"]);
  });

  it("超时降级 504 也进故障出口，不被 warn 静默吞掉", async () => {
    const reported: string[] = [];
    const timeout = Object.assign(new Error("signal is aborted without reason"), {
      name: "TimeoutError",
    });
    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: fakeFetch(() => {
        throw timeout;
      }),
      failureReporter: { report: (failure) => reported.push(failure.code) },
    });

    const res = await postTunnel(app);
    expect(res.status).toBe(504);
    expect(reported).toEqual(["UPSTREAM_TIMEOUT"]);
  });

  it("上游 4xx 折叠 502 是调用方 DSN 问题，不进隧道故障出口（坏客户端不得刷歪指标）", async () => {
    const reported: string[] = [];
    const app = sentryTunnelRoutes({
      allowedProjectIds,
      fetcher: fakeFetch(() => new Response("Denied", { status: 403 })),
      failureReporter: { report: (failure) => reported.push(failure.code) },
    });

    const res = await postTunnel(app);
    expect(res.status).toBe(502);
    expect(reported).toEqual([]);
  });

  it("聚合 issue 限速：每小时窗口只发第一条，窗口外重新开闸；指标点每条都记", () => {
    const counts: string[] = [];
    const issues: string[] = [];
    let now = 1_000_000;
    const reporter = createTunnelFailureReporter({
      count: (failure) => counts.push(failure.code),
      issue: (failure) => issues.push(failure.code),
      now: () => now,
      issueIntervalMs: SENTRY_TUNNEL_ISSUE_INTERVAL_MS,
    });
    // 内部故障不经过抖动门槛，单独演示限速本身。
    const failure = {
      status: 500,
      code: "INTERNAL_ERROR",
      message: "Internal Sentry tunnel error",
    };

    // 隧道全停的洪峰：一秒内几十条，全部有指标点，issue 只有一条。
    for (let i = 0; i < 50; i++) reporter.report(failure);
    expect(counts.length).toBe(50);
    expect(issues.length).toBe(1);

    // 同一小时内继续坏：不再产生 issue，但指标持续有点——「没有 issue」不等于「没有故障」。
    now += SENTRY_TUNNEL_ISSUE_INTERVAL_MS - 1;
    reporter.report(failure);
    expect(counts.length).toBe(51);
    expect(issues.length).toBe(1);

    // 跨过间隔：仍在故障则再聚合出一条。
    now += 2;
    reporter.report(failure);
    expect(counts.length).toBe(52);
    expect(issues.length).toBe(2);
  });

  it("上游超时与断连是零散抖动：只记指标，窗口内攒够阈值才报 issue", () => {
    const counts: string[] = [];
    const issues: string[] = [];
    let now = 1_000_000;
    const reporter = createTunnelFailureReporter({
      count: (failure) => counts.push(failure.code),
      issue: (failure) => issues.push(failure.code),
      now: () => now,
      issueIntervalMs: SENTRY_TUNNEL_ISSUE_INTERVAL_MS,
    });
    const timeout = { status: 504, code: "UPSTREAM_TIMEOUT", message: "Sentry upstream timeout" };
    const unavailable = {
      status: 502,
      code: "UPSTREAM_UNAVAILABLE",
      message: "Sentry upstream unavailable",
    };

    // 零散抖动：每次间隔超过窗口，永远攒不够阈值。
    for (let i = 0; i < SENTRY_TUNNEL_TRANSIENT_THRESHOLD * 3; i++) {
      reporter.report(i % 2 === 0 ? timeout : unavailable);
      now += SENTRY_TUNNEL_TRANSIENT_WINDOW_MS;
    }
    expect(counts.length).toBe(SENTRY_TUNNEL_TRANSIENT_THRESHOLD * 3);
    expect(issues).toEqual([]);

    // 窗口内差一条不报，攒满的那一条报出；两类抖动合并计数。
    for (let i = 0; i < SENTRY_TUNNEL_TRANSIENT_THRESHOLD - 1; i++) {
      reporter.report(i % 2 === 0 ? timeout : unavailable);
      now += 1_000;
    }
    expect(issues).toEqual([]);
    reporter.report(timeout);
    expect(issues).toEqual(["UPSTREAM_TIMEOUT"]);

    // 内部故障不受门槛约束，但仍受同一个小时限速。
    now += SENTRY_TUNNEL_ISSUE_INTERVAL_MS;
    reporter.report({
      status: 500,
      code: "INTERNAL_ERROR",
      message: "Internal Sentry tunnel error",
    });
    expect(issues).toEqual(["UPSTREAM_TIMEOUT", "INTERNAL_ERROR"]);
  });

  it("专用指标名与限速窗口是稳定契约：改名或放宽间隔必须同步改这里", () => {
    expect(SENTRY_TUNNEL_FAILURE_METRIC).toBe("bakagame.sentry.tunnel.failure");
    expect(SENTRY_TUNNEL_ISSUE_INTERVAL_MS).toBe(3_600_000);
    expect(SENTRY_TUNNEL_TRANSIENT_THRESHOLD).toBe(10);
    expect(SENTRY_TUNNEL_TRANSIENT_WINDOW_MS).toBe(600_000);
  });
});
