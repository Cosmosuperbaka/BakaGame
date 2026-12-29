import { expect, test } from "bun:test";

import { createSocketCollector, openSocketAt, startTestServer } from "../test/support/AppServer";
import { until } from "../test/support/Until";

// Bun 的控制帧由原生网络栈调度，模拟 JS 时钟无法验证。单独跑真实回环，避免拖慢普通单测。
test("空闲时连续收到协议层 Ping，原连接仍可订阅游戏大厅", async () => {
  const { port, stop } = startTestServer();
  let socket: WebSocket | undefined;
  try {
    socket = await openSocketAt(port, "/api/ws");
    let pings = 0;
    let messages = 0;
    socket.addEventListener("ping", () => pings++);
    socket.addEventListener("message", () => messages++);

    // 分别约束首次和后续保活。仅握手时发一次 Ping 也应失败。
    for (const expected of [1, 2]) {
      await until(`空闲连接没有及时收到第 ${expected} 次 Ping`, () => pings >= expected, {
        timeoutMs: 25_000,
        intervalMs: 100,
      });
    }
    expect(messages).toBe(0);
    const collect = createSocketCollector(socket);
    socket.send(JSON.stringify({ id: "idle", type: "cee.lobby.subscribeRooms", payload: {} }));
    const reply = await collect((packet) => (packet as { id?: string }).id === "idle");
    expect(reply).toMatchObject({ type: "ack", payload: { rooms: [] } });
  } finally {
    socket?.close();
    await stop();
  }
}, 60_000);
