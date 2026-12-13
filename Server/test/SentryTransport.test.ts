import { describe, expect, it, mock } from "bun:test";
import { createSentrySender } from "../src/infrastructure/SentryTransport";
import { canRetrySentryEvent } from "../src/shared/Telemetry";

const header = JSON.stringify({ event_id: "a".repeat(32) });
const body = header + '\n{"type":"event"}\n{}';
describe("错误信封的重试边界", () => {
  it("出口中断仍有独立的分段提示，按最终结果计数，不包含异常原文或信封", async () => {
    let at = 0;
    const write = mock();
    const tunnel = createSentrySender("隧道", { write }, () => at);
    const server = createSentrySender("服务端", { write }, () => at);
    const status = (code: number) => async () => new Response(null, { status: code });
    await tunnel("private-event", status(403));
    await tunnel("private-event", status(429));
    await tunnel("private-event", status(200));
    expect(write).not.toHaveBeenCalled();
    await tunnel("private-event", status(502));
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Sentry 隧道上报失败",
        fields: [
          ["原因", "HTTP 502"],
          ["失败", 1],
          ["总数", 4],
        ],
      })
    );
    const error = new TypeError("private-dsn");
    const fail = mock(async () => {
      throw error;
    });
    await expect(server(body, fail)).rejects.toBe(error);
    expect(fail).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Sentry 服务端上报失败",
        fields: [
          ["原因", "网络"],
          ["失败", 1],
          ["总数", 1],
        ],
      })
    );
    await tunnel("private-event", status(503));
    expect(write).toHaveBeenCalledTimes(2);
    at = 61_000;
    await tunnel("private-event", status(200));
    await tunnel("private-event", status(504));
    expect(write).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fields: [
          ["原因", "HTTP 504"],
          ["失败", 2],
          ["总数", 3],
        ],
      })
    );
    expect(JSON.stringify(write.mock.calls)).not.toContain("private");
  });

  it("日志写入失败不会改写网络结果", async () => {
    const send = createSentrySender("服务端", {
      write: () => {
        throw new Error("stderr");
      },
    });
    const response = new Response(null, { status: 503 });
    expect(await send("{}", async () => response)).toBe(response);
  });
  it("拒绝重放日志、回放、事务、心跳、缺少 ID 或头部异常的信封", () => {
    expect(canRetrySentryEvent(body)).toBe(true);
    for (const type of [
      "log",
      "replay_event",
      "transaction",
      "check_in",
      "client_report",
      "trace_metric",
    ]) {
      expect(canRetrySentryEvent([header, JSON.stringify({ type }), "{}"].join("\n"))).toBe(false);
    }
    for (const input of [
      null,
      "",
      "bad\n{}\n{}",
      '{}\n{"type":"event"}\n{}',
      body.slice(0, -3),
      body.replace("a".repeat(32), "bad"),
    ]) {
      expect(canRetrySentryEvent(input)).toBe(false);
    }
  });
  it("尊重上游退避指令和所有 4xx，其他内部故障不重试", async () => {
    const sendToSentryIngest = createSentrySender("服务端", { write: mock() });
    for (const response of [
      new Response(null, { status: 403 }),
      new Response(null, { status: 429 }),
      new Response(null, { status: 413 }),
      new Response(null, { status: 503, headers: { "retry-after": "30" } }),
      new Response(null, {
        status: 500,
        headers: { "x-sentry-rate-limits": "60:error:organization" },
      }),
    ]) {
      const send = mock(async () => response);
      expect(await sendToSentryIngest(body, send)).toBe(response);
      expect(send).toHaveBeenCalledTimes(1);
    }
    const fail = mock(async () => {
      throw new Error("unexpected");
    });
    await expect(sendToSentryIngest(body, fail)).rejects.toThrow("unexpected");
    expect(fail).toHaveBeenCalledTimes(1);
  });
});
