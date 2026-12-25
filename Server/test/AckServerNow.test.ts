import { expect, test } from "bun:test";
import { AppError } from "../src/domain/Errors";
import { EventLogger } from "../src/infrastructure/EventLogger";
import { createAck, createErrorPacket, createEvent } from "../src/transport/Packets";
import { createCommandDeduplicator } from "../src/transport/ws/Dedup";
import type { ServerMessage } from "../src/shared/Protocol";

test("确认帧带服务端当前时刻，用于客户端估算时钟偏差", () => {
  const before = Date.now();
  const ack = createAck({ id: "a1", type: "chat.send" }, { ok: true });
  const after = Date.now();

  expect(typeof ack.serverNow).toBe("number");
  expect(ack.serverNow).toBeGreaterThanOrEqual(before);
  expect(ack.serverNow).toBeLessThanOrEqual(after);
});

test("服务端时刻只随确认帧下发，事件帧与错误帧不带", () => {
  expect("serverNow" in createEvent("room.snapshot", {})).toBe(false);
  expect("serverNow" in createErrorPacket("e1", "CODE", "message")).toBe(false);
});

test("错误里附带的说明照样给，调用栈连同它牵连出来的都不发给浏览器", async () => {
  const details = {
    name: "TypeError",
    message: "读不到",
    stack: "at fetch (/srv/app/CEEEnrichment.ts:337:19)",
    cause: { message: "断开", stack: "at socket (/srv/app/Http.ts:1:1)" },
    list: [{ stack: "at x", id: 1 }],
  };
  const failure = new AppError("CEE_UPSTREAM_UNAVAILABLE", "暂时连不上", details);
  const packets: ServerMessage[] = [];
  const dedup = createCommandDeduplicator({
    ackTtlMs: 1_000,
    ackMax: 10,
    inFlightMax: 10,
    logger: new EventLogger(() => {}),
  });
  const run = () =>
    dedup.run({
      ws: { send: (data) => packets.push(data) },
      connectionId: "c1",
      parsed: { id: "m1", type: "cee.tournament.characterSearch" },
      startTime: 0,
      execute: () => Promise.reject(failure),
    });
  // 第二条是同一条命令的网络重传，走的是另一处回包。
  await Promise.all([run(), run()]);
  expect(packets).toHaveLength(2);
  for (const packet of packets) {
    const text = typeof packet === "string" ? packet : JSON.stringify(packet);
    expect(text).not.toContain("stack");
    expect(text).not.toContain("/srv/app");
    expect(JSON.parse(text)).toMatchObject({
      error: {
        code: "CEE_UPSTREAM_UNAVAILABLE",
        details: { name: "TypeError", cause: { message: "断开" }, list: [{ id: 1 }] },
      },
    });
  }
  // 日志那边拿到的还是原样。
  expect(details.stack).toContain("CEEEnrichment");
});
