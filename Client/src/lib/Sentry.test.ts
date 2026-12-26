import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SentryTypes from "@sentry/react";
import {
  initClientSentry,
  isInjectedBrowserAdRejection,
  captureClientException,
  captureClientLog,
  countClientMetric,
  recordClientMetric,
  withClientSpan,
  isClientSentryEnabled,
  notifyClientTelemetryEgressFailure,
  wrapTelemetryTransport,
  resetClientSentryForTest,
  type ClientSentryTransport,
  type SentrySdkDriver,
} from "./Sentry";
import type { BakaChannelIdentity } from "./BakaChannel";
import { installChunkLoadRecovery, resetChunkRecoveryForTest } from "./ChunkRecovery";

/** 覆盖全部 SDK 出口的假 driver：夹具绝不触达真实 Sentry 模块，天然零外发。 */
const createMockDriver = () => {
  const driver: SentrySdkDriver = {
    init: vi.fn(),
    captureException: vi.fn(),
    withScope: vi.fn(),
    log: vi.fn(),
    metricCount: vi.fn(),
    metricDistribution: vi.fn(),
    startSpan: vi.fn(async (_name, _attributes, callback) =>
      callback({ setStatus: vi.fn(), setAttribute: vi.fn() } as unknown as SentryTypes.Span)
    ),
    makeTransport: vi.fn(
      () => ({ send: vi.fn(), flush: vi.fn() }) as unknown as ClientSentryTransport
    ),
  };
  return driver;
};

type CapturedInitOptions = {
  dsn?: string;
  tunnel?: string;
  dist?: string;
  initialScope?: { tags?: Record<string, string> };
  tracesSampleRate?: number;
  ignoreErrors: Array<string | RegExp>;
  beforeSend: (event: unknown, hint?: { originalException?: unknown }) => unknown;
  beforeSendLog: (log: { message: string; attributes?: Record<string, unknown> }) => unknown;
  beforeSendMetric: (metric: { name: string; attributes?: Record<string, unknown> }) => unknown;
  beforeSendSpan: (span: { op: string; data?: Record<string, unknown> }) => unknown;
  transport?: (options: unknown) => unknown;
  profilesSampleRate?: number;
  integrations?: Array<{ name?: string }>;
};

const capturedOptions = (initFn: unknown): CapturedInitOptions =>
  (initFn as { mock: { calls: Array<[CapturedInitOptions]> } }).mock
    .calls[0]?.[0] as CapturedInitOptions;

describe("Client Sentry 客户端接入与异常转发", () => {
  beforeEach(() => {
    resetClientSentryForTest();
    delete window.__BAKA_CHANNEL__;
  });

  afterEach(() => {
    delete window.__BAKA_CHANNEL__;
  });

  it("无 DSN 时静默跳过初始化", () => {
    initClientSentry({ dsn: "" });
    expect(isClientSentryEnabled()).toBe(false);
  });

  // 命令信封靠这个全零号认出「没有活动跨度」再自造追踪号：这里交出别的值，
  // 那个值就会被当成真追踪号发给服务端，与上报侧对不上。
  it("SDK 未就绪时 withClientSpan 交出追踪号全零的惰性跨度，回调照常执行", async () => {
    let traceId = "";
    const result = await withClientSpan("WS 测试", (span) => {
      traceId = span.spanContext().traceId;
      return 7;
    });
    expect(result).toBe(7);
    expect(traceId).toBe("0".repeat(32));
  });

  it("默认只在出错时上传回放，普通会话不占用额度，性能采样保持独立", () => {
    const driver = createMockDriver();
    initClientSentry({ dsn: "https://dummy@o000000.ingest.sentry.io/100001" }, driver);
    expect(capturedOptions(driver.init)).toMatchObject({
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 1,
      tracesSampleRate: 0.1,
    });
  });

  it("支持通过 options 传入自定义 DSN 与 serverUrl 规范初始化", () => {
    const mockDriver = createMockDriver();

    initClientSentry(
      {
        dsn: "https://mockkey@o000000.ingest.sentry.io/100001",
        serverUrl: "http://localhost:4850/",
        tracesSampleRate: 0.2,
        replaysSessionSampleRate: 0.03,
        replaysOnErrorSampleRate: 0,
      },
      mockDriver
    );

    expect(isClientSentryEnabled()).toBe(true);
    expect(mockDriver.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: "https://mockkey@o000000.ingest.sentry.io/100001",
        tunnel: "http://localhost:4850/api/monitoring/sentry",
        tracesSampleRate: 0.2,
        replaysSessionSampleRate: 0.03,
        replaysOnErrorSampleRate: 0,
      })
    );
  });

  it("噪声豁免名单不收分块加载失败（自愈后仍失败的要照报），也不吞普通 API fetch 失败", () => {
    const mockDriver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, mockDriver);

    const ignoreErrors = capturedOptions(mockDriver.init).ignoreErrors;
    const isFiltered = (candidate: string) =>
      ignoreErrors.some((entry) =>
        typeof entry === "string" ? candidate.includes(entry) : entry.test(candidate)
      );

    // 分块加载失败：能自愈的在抛出之前就被取消，抛到上报侧的就是自愈之后仍失败的真实故障。
    expect(
      isFiltered("TypeError: Failed to fetch dynamically imported module: /assets/main.js")
    ).toBe(false);
    expect(isFiltered("TypeError: Loading chunk 42 failed.")).toBe(false);
    expect(isFiltered("TypeError: Importing a module script failed.")).toBe(false);
    expect(
      isFiltered('TypeError: error loading dynamically imported module for "/assets/x.js"')
    ).toBe(false);
    // 第三方扩展改写 DOM 与浏览器级良性中断维持豁免。
    expect(
      isFiltered(
        "NotFoundError: Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node."
      )
    ).toBe(true);
    expect(
      isFiltered(
        "NotFoundError: Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node."
      )
    ).toBe(true);
    expect(
      isFiltered("Error: InvalidStateError: Transition was aborted because of invalid state")
    ).toBe(true);
    expect(isFiltered("AbortError: Transition was skipped")).toBe(true);

    // 反例（F79）：Firefox/Safari 的通用网络失败文案同样由普通 API fetch 抛出，
    // 不得入名单——否则同类故障只在 Chromium 可见，跨引擎结局不对称。
    expect(isFiltered("Load failed (https://example.com/api/song)").valueOf()).toBe(false);
    expect(isFiltered("TypeError: NetworkError when attempting to fetch resource.")).toBe(false);
  });

  it("只给明确来自第三方广告脚本的桥接异常加标签，保留事件与原标签", () => {
    const driver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, driver);
    const { beforeSend } = capturedOptions(driver.init);
    const failure = (filename: string) => ({
      tags: { surface: "web" },
      exception: {
        values: [
          {
            type: "TypeError",
            value: "_dsbridge.call is not a function",
            stacktrace: { frames: [{ filename }] },
          },
        ],
      },
    });
    const external = failure("https://contentplatform-drcn.hihonorcdn.com/AdSdk/example.js");
    expect(beforeSend(external)).toBe(external);
    expect(external.tags).toEqual({ surface: "web", "resource.kind": "external_ad_sdk" });
    expect(external).toMatchObject({
      level: "warning",
      fingerprint: ["external-ad-sdk", "dsbridge-call"],
    });
    const own = failure("/assets/app.js");
    expect(beforeSend(own)).toBe(own);
    expect(own.tags).toEqual({ surface: "web" });
    expect(own).not.toHaveProperty("fingerprint");
    expect(own).not.toHaveProperty("level");
  });

  it("分块标签只取浏览器已知的同源响应状态，不带地址，不猜测零状态", () => {
    const driver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, driver);
    const { beforeSend } = capturedOptions(driver.init);
    window.sessionStorage.setItem("bakagame:chunk-retry", "1");
    const uninstall = installChunkLoadRecovery();
    const getEntriesByName = vi
      .fn()
      .mockReturnValueOnce([{ responseStatus: 502 }, { responseStatus: 404 }])
      .mockReturnValue([{ responseStatus: 0 }]);
    vi.stubGlobal("performance", { getEntriesByName });
    try {
      const send = (message: string) => {
        const payload = new Error(message);
        window.dispatchEvent(
          Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload })
        );
        return beforeSend({ tags: { surface: "web" } }, { originalException: payload });
      };
      expect(send("Unable to preload CSS for /assets/page.css?source=private")).toEqual({
        tags: { surface: "web", "resource.kind": "chunk_css", "resource.http_status": "404" },
      });
      const noStatus = { tags: { surface: "web", "resource.kind": "chunk_js" } };
      expect(send("Failed to fetch dynamically imported module: /assets/page.js")).toEqual(
        noStatus
      );
      expect(
        send("Failed to fetch dynamically imported module: https://example.org/assets/a.js")
      ).toEqual(noStatus);
      expect(getEntriesByName).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      uninstall();
      window.sessionStorage.removeItem("bakagame:chunk-retry");
    }
  });

  it("入口和依赖分别记录状态，补载请求不覆盖原始 403", () => {
    const driver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, driver);
    const { beforeSend } = capturedOptions(driver.init);
    const uninstall = installChunkLoadRecovery();
    const link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = "/assets/shared.js";
    document.head.append(link);
    const entries = [{ responseStatus: 403, startTime: 2, initiatorType: "script" }];
    vi.stubGlobal("performance", {
      getEntriesByName: (href: string) =>
        href === link.href ? entries : [{ responseStatus: 200, startTime: 1 }],
    });
    try {
      const fail = (path: string) => {
        const payload = new TypeError(`Failed to fetch dynamically imported module: ${path}`);
        window.dispatchEvent(
          Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload })
        );
        return payload;
      };
      const page = fail("/assets/page.js");
      const script = fail(link.href);
      entries.push({ responseStatus: 502, startTime: 3, initiatorType: "fetch" });
      expect(beforeSend({}, { originalException: script })).toEqual({
        tags: { "resource.kind": "chunk_js", "resource.http_status": "403" },
      });
      expect(beforeSend({}, { originalException: page })).toEqual({
        tags: {
          "resource.kind": "chunk_js",
          "resource.http_status": "200",
          "resource.dependency_http_status": "403",
        },
      });
    } finally {
      link.remove();
      uninstall();
      vi.unstubAllGlobals();
    }
  });

  it("模块脚本解析失败在事件组装阶段被丢弃，业务异常不受影响", () => {
    const mockDriver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, mockDriver);

    const { beforeSend } = capturedOptions(mockDriver.init);

    const parseFailure = {
      exception: {
        values: [
          {
            type: "SyntaxError",
            value: "Unexpected token '{'",
            stacktrace: {
              frames: [{ function: "promiseReactionJob" }, { function: "parseModule" }],
            },
          },
        ],
      },
    };
    expect(beforeSend(parseFailure)).toBeNull();

    const logicFailure = {
      exception: {
        values: [
          {
            type: "TypeError",
            value: "Cannot read properties of undefined (reading 'id')",
            stacktrace: { frames: [{ function: "GameRow" }] },
          },
        ],
      },
    };
    expect(beforeSend(logicFailure)).toBe(logicFailure);

    // 同为 SyntaxError 但没有 parseModule 帧，说明不是模块脚本解析失败，必须保留
    const jsonFailure = {
      exception: {
        values: [
          {
            type: "SyntaxError",
            value: "Unexpected token '{'",
            stacktrace: { frames: [{ function: "parseChangelog" }] },
          },
        ],
      },
    };
    expect(beforeSend(jsonFailure)).toBe(jsonFailure);

    // 分块加载失败没有任何特殊过滤：自愈在抛出之前完成，抛出来的都是真实故障。
    expect(beforeSend(logicFailure, { originalException: new Error("Load failed") })).toBe(
      logicFailure
    );
    expect(beforeSend(logicFailure, undefined)).toBe(logicFailure);
  });

  it.each([
    ["web", undefined],
    ["desktop", "windows"],
    ["desktop", "macos"],
    ["mobile", "android"],
  ] as const)("%s %s 的事件、子跨度、指标与日志共用壳身份，不读取握手票", (surface, platform) => {
    const readTicket = vi.fn(() => "one-use-ticket");
    if (platform) {
      window.__BAKA_CHANNEL__ = {
        clientType: surface,
        platform,
        clientVersion: "0.1.1",
        get channelTicket() {
          return readTicket();
        },
      } satisfies BakaChannelIdentity;
    }
    const driver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, driver);
    const options = capturedOptions(driver.init);
    const tags = platform ? { surface, "client.platform": platform } : { surface };
    const dist = platform ? `${surface}@0.1.1` : undefined;
    const identity = dist ? { ...tags, dist } : tags;
    expect(options.initialScope?.tags).toEqual(tags);
    expect(options.dist).toBe(dist);
    expect(options.beforeSendSpan({ op: "ui.long-animation-frame" })).toEqual({
      op: "ui.long-animation-frame",
      data: identity,
    });
    const attributes = { command: "cee.game.guess", surface: "wrong" };
    const expected = { command: "cee.game.guess", ...identity };
    expect(options.beforeSendSpan({ op: "bakagame.client", data: attributes })).toEqual({
      op: "bakagame.client",
      data: expected,
    });
    expect(options.beforeSendMetric({ name: "duration", attributes })).toEqual({
      name: "duration",
      attributes: expected,
    });
    expect(options.beforeSendLog({ message: "指令失败", attributes })).toEqual({
      message: "指令失败",
      attributes: expected,
    });
    expect(readTicket).not.toHaveBeenCalled();
  });

  it("logger / metrics / startSpan 全部经 driver 接缝派发，未初始化时零出口（F80）", () => {
    const mockDriver = createMockDriver();

    // 未初始化：所有出口静默，不依赖真实 SDK 的偶然状态。
    captureClientLog("x", "warning");
    countClientMetric("m", 1);
    recordClientMetric("m", 1);
    expect(mockDriver.log).not.toHaveBeenCalled();
    expect(mockDriver.metricCount).not.toHaveBeenCalled();
    expect(mockDriver.metricDistribution).not.toHaveBeenCalled();

    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, mockDriver);

    captureClientLog("云同步失败：偏好超出上限", "warning", { path: "/api/sync", noisy: {} });
    expect(mockDriver.log).toHaveBeenCalledWith("warning", "云同步失败：偏好超出上限", {
      path: "/api/sync",
    });

    countClientMetric("bakagame.websocket.commands", 5, { path: "/ws" });
    expect(mockDriver.metricCount).toHaveBeenCalledWith("bakagame.websocket.commands", 5, {
      path: "/ws",
    });
    countClientMetric("bakagame.websocket.commands", Number.NaN);
    expect(mockDriver.metricCount).toHaveBeenCalledTimes(1);

    recordClientMetric("bakagame.websocket.command.duration", 42, { command: "join" });
    expect(mockDriver.metricDistribution).toHaveBeenCalledWith(
      "bakagame.websocket.command.duration",
      42,
      { command: "join" }
    );

    // withClientSpan 经 driver.startSpan 派发并透传回调结果。
    const spanMarker = { marker: "ok" };
    return withClientSpan("WS test", async () => spanMarker, { op: "unit-test" }).then((result) => {
      expect(mockDriver.startSpan).toHaveBeenCalled();
      expect(result).toBe(spanMarker);
    });
  });

  it("日志出口按与事件侧一致的噪声边界过滤（beforeSendLog）", () => {
    const mockDriver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, mockDriver);

    const { beforeSendLog } = capturedOptions(mockDriver.init);
    expect(beforeSendLog({ message: "ResizeObserver loop completed with undelivered" })).toBeNull();
    // 与事件侧一致：分块加载失败的日志也不被吞。
    expect(
      beforeSendLog({ message: "Failed to fetch dynamically imported module: /assets/app.js" })
    ).not.toBeNull();
    expect(beforeSendLog({ message: "WebSocket 命令失败" })).toEqual({
      message: "WebSocket 命令失败",
      attributes: { surface: "web" },
    });
  });

  it("隧道出口自身故障产生本地可见信号，且按窗口节流（F76）", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const failures: string[] = [];
    const fakeEnvelope = [{ sentAt: Date.now() }, []] as never;
    const failingBase = {
      send: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      flush: vi.fn(),
    } as unknown as ClientSentryTransport;
    const failingTransport = wrapTelemetryTransport(failingBase, (reason) => {
      failures.push(reason);
    });
    await expect(failingTransport.send(fakeEnvelope)).rejects.toBeInstanceOf(TypeError);
    expect(failures).toEqual(["Failed to fetch"]);

    const badGatewayBase = {
      send: vi.fn().mockResolvedValue({ statusCode: 502 }),
      flush: vi.fn(),
    } as unknown as ClientSentryTransport;
    const badGatewayTransport = wrapTelemetryTransport(badGatewayBase, (reason) => {
      failures.push(reason);
    });
    await badGatewayTransport.send(fakeEnvelope);
    expect(failures).toContain("隧道返回 HTTP 502");

    const okBase = {
      send: vi.fn().mockResolvedValue({ statusCode: 200 }),
      flush: vi.fn(),
    } as unknown as ClientSentryTransport;
    const okFailures: string[] = [];
    await wrapTelemetryTransport(okBase, (reason) => okFailures.push(reason)).send(fakeEnvelope);
    expect(okFailures).toHaveLength(0);

    // 真实信号本身：节流窗口内只告警一次，复位后可再告警。
    notifyClientTelemetryEgressFailure("隧道返回 HTTP 504");
    notifyClientTelemetryEgressFailure("隧道返回 HTTP 503");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]?.[0]).toContain("HTTP 504");
    resetClientSentryForTest();
    notifyClientTelemetryEgressFailure("隧道返回 HTTP 503");
    expect(warnSpy).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it("初始化时把出口故障感知的 transport 经 driver.makeTransport 接入", () => {
    const mockDriver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, mockDriver);
    const { transport } = capturedOptions(mockDriver.init);
    expect(typeof transport).toBe("function");
    expect(mockDriver.makeTransport).not.toHaveBeenCalled();
    transport?.({ url: "http://localhost:4850/api/monitoring/sentry" });
    expect(mockDriver.makeTransport).toHaveBeenCalledTimes(1);
  });

  it("captureClientException 在初始化后正常派发，并带上追踪号标签", () => {
    const mockDriver = createMockDriver();
    const mockCaptureException = mockDriver.captureException as ReturnType<typeof vi.fn>;
    const mockWithScope = mockDriver.withScope as ReturnType<typeof vi.fn>;
    const setTag = vi.fn();
    mockWithScope.mockImplementation((cb) => {
      cb({ setTag, setExtras: vi.fn() });
    });

    initClientSentry(
      {
        dsn: "https://mockkey@o000000.ingest.sentry.io/100001",
      },
      mockDriver
    );

    captureClientException(new Error("渲染崩溃测试"), { traceId: "test-trace-1" });
    expect(mockWithScope).toHaveBeenCalledTimes(1);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(setTag).toHaveBeenCalledWith("traceId", "test-trace-1");
  });

  it("严格禁止注册性能剖析集成与采样率，避免触发浏览器策略违规", () => {
    const mockDriver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, mockDriver);

    const initOptions = capturedOptions(mockDriver.init);
    expect(initOptions.profilesSampleRate).toBeUndefined();
    const integrationNames = (initOptions.integrations ?? []).map((i) => i.name ?? "");
    expect(integrationNames).not.toContain("BrowserProfiling");
    expect(integrationNames.some((name) => name.toLowerCase().includes("profil"))).toBe(false);
  });
});

describe("isInjectedBrowserAdRejection", () => {
  it("只识别浏览器注入广告 SDK 的拒绝对象", () => {
    expect(
      isInjectedBrowserAdRejection({ code: 30005, message: "Ad loaded,but response is empty" })
    ).toBe(true);
    expect(isInjectedBrowserAdRejection({ code: 500, message: "房间不存在" })).toBe(false);
    expect(isInjectedBrowserAdRejection(new Error("Ad loaded"))).toBe(false);
    expect(isInjectedBrowserAdRejection(null)).toBe(false);
  });
});

describe("分块自愈重载期间的上报", () => {
  afterEach(() => {
    resetChunkRecoveryForTest();
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
  });

  it("重载发起前照常上报，发起后的事件一律丢弃（只是被取消的分块导入带出的连带错误）", () => {
    resetClientSentryForTest();
    window.sessionStorage.clear();
    const mockDriver = createMockDriver();
    initClientSentry({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" }, mockDriver);
    const { beforeSend } = capturedOptions(mockDriver.init);
    const failure = {
      exception: {
        values: [
          { type: "TypeError", value: "Cannot read properties of undefined (reading 'default')" },
        ],
      },
    };
    expect(beforeSend(failure)).toBe(failure);

    vi.stubGlobal("location", { ...window.location, reload: vi.fn() });
    const uninstall = installChunkLoadRecovery();
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    uninstall();
    expect(beforeSend(failure)).toBeNull();
  });
});
