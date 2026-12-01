import { describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  makeFetchTransport: vi.fn(() => ({
    send: vi.fn().mockResolvedValue({ statusCode: 502 }),
    flush: vi.fn(),
  })),
  browserTracingIntegration: vi.fn(
    (options?: { beforeStartSpan?: (span: { name: string }) => { name: string } }) => ({
      name: "BrowserTracing",
      options,
    })
  ),
  replayIntegration: vi.fn(() => ({ name: "Replay" })),
  consoleLoggingIntegration: vi.fn(() => ({ name: "ConsoleLogs" })),
}));
vi.mock("@sentry/react", () => sdk);

import { createSentryDriver } from "./SentryRuntime";
import { resetClientSentryForTest } from "./Sentry";

describe("SentryRuntime 默认 driver", () => {
  it("初始化时装配 Tracing、Replay 与控制台日志，且不含性能剖析集成", () => {
    createSentryDriver().init({ dsn: "https://mockkey@o000000.ingest.sentry.io/100001" });
    const options = sdk.init.mock.calls[0]?.[0] as {
      dsn: string;
      integrations: Array<{ name: string }>;
    };
    expect(options.dsn).toContain("mockkey");
    expect(options.integrations.map((i) => i.name)).toEqual([
      "BrowserTracing",
      "Replay",
      "ConsoleLogs",
    ]);
    expect(options.integrations.some((i) => i.name.toLowerCase().includes("profil"))).toBe(false);
    expect(sdk.replayIntegration).toHaveBeenCalledWith({ maskAllText: true, blockAllMedia: true });
  });

  it("房间、未知页面按路由模板聚合，静态子页仍可区分", () => {
    createSentryDriver().init({});
    const normalize = sdk.browserTracingIntegration.mock.lastCall?.[0]?.beforeStartSpan;
    const name = (path: string) => normalize?.({ name: path }).name;
    expect(name("/songuessr/room/1234")).toBe("/songuessr/room/:roomId");
    expect(name("/songuessr/room/5678/")).toBe("/songuessr/room/:roomId");
    expect(name("/songuessr/solo")).toBe("/songuessr/solo");
    expect(name("/unlisted/example")).toBe("/*");
    expect(name("/")).toBe("/");
  });

  it("隧道告警显示在本机，不回流到 SDK 接管的控制台", async () => {
    const localWarn = vi.fn();
    vi.stubGlobal("console", { ...console, warn: localWarn });
    try {
      resetClientSentryForTest();
      const driver = createSentryDriver();
      const capturedWarn = vi.fn((message: string) => localWarn(message));
      vi.stubGlobal("console", { ...console, warn: capturedWarn });
      const transport = driver.makeTransport({ url: "/tunnel", recordDroppedEvent: vi.fn() });
      await transport.send([{}, []]);
      expect(localWarn).toHaveBeenCalledWith(expect.stringContaining("HTTP 502"));
      expect(capturedWarn).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
