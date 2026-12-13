import { describe, expect, it, mock } from "bun:test";
import { sendToSentryIngest } from "../src/infrastructure/SentryTransport";
import { canRetrySentryEvent } from "../src/shared/Telemetry";

const header = JSON.stringify({ event_id: "a".repeat(32) });
const body = header + '\n{"type":"event"}\n{}';
describe("错误信封的重试边界", () => {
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
