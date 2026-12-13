import { describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  makeFetchTransport: vi.fn((options: unknown, sendRequest: typeof fetch) => ({
    options,
    sendRequest,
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

  it("错误信封在网络失败后只补发一次，保留 keepalive，HTTP 拒绝和回放都不补发", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValue(new Response(null, { status: 502 }));
    vi.stubGlobal("fetch", send);
    try {
      createSentryDriver().makeTransport({ url: "/tunnel", recordDroppedEvent: vi.fn() });
      const toTunnel = sdk.makeFetchTransport.mock.lastCall![1];
      const body = JSON.stringify({ event_id: "a".repeat(32) }) + '\n{"type":"event"}\n{}';
      const init = { method: "POST", body, keepalive: true };
      expect((await toTunnel("/tunnel", init)).status).toBe(502);
      expect(send.mock.calls).toEqual([
        ["/tunnel", init],
        ["/tunnel", init],
      ]);
      await toTunnel("/tunnel", init);
      expect(send).toHaveBeenCalledTimes(3);
      send.mockRejectedValue(new TypeError("offline"));
      await expect(
        toTunnel("/tunnel", { body: body.replace('"event"', '"replay_event"') })
      ).rejects.toThrow("offline");
      expect(send).toHaveBeenCalledTimes(4);
      await expect(toTunnel("/tunnel", init)).rejects.toThrow("offline");
      expect(send).toHaveBeenCalledTimes(6);
    } finally {
      vi.unstubAllGlobals();
    }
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
