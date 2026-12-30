import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/Sentry", () => ({
  captureClientLog: vi.fn(),
  captureClientException: vi.fn(),
  countClientMetric: vi.fn(),
  recordClientMetric: vi.fn(),
  withClientSpan: async (_name: string, callback: (span: unknown) => unknown) =>
    callback({
      setStatus: () => {},
      setAttribute: () => {},
      spanContext: () => ({ traceId: "0af7651916cd43dd8448eb211c80319c" }),
    }),
}));

import { WebSocketClient } from "./WebsocketClient";
import { captureClientLog, recordClientMetric } from "./Sentry";
import { MAX_RECONNECT_DELAY_MS } from "@/config/Constants";
import { FakeSocket, setVisibility } from "@/test/FakeWebSocket";

beforeEach(() => {
  FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setVisibility("visible");
});

describe("连接身份核对", () => {
  it("建连、等待可用和命令往返分别计时，日志中不携带握手查询串", async () => {
    vi.useFakeTimers();
    const client = new WebSocketClient("/api/ws", {
      socketRole: "cee",
      handshakeQuery: () => "?ticket=private",
    });
    client.connect();
    const socket = FakeSocket.instances[0];
    await vi.advanceTimersByTimeAsync(100);
    const request = client.send("cee.game.guess");
    await vi.advanceTimersByTimeAsync(200);
    socket.open();
    await vi.advanceTimersByTimeAsync(40);
    const { id } = JSON.parse(socket.sent[0]) as { id: string };
    socket.receive({ type: "ack", id, payload: {} });
    await request;
    expect(captureClientLog).toHaveBeenCalledWith("WebSocket 已连接", "info", {
      path: "/api/ws",
      socketRole: "cee",
      connectDurationMs: 300,
    });
    expect(recordClientMetric).toHaveBeenCalledWith("bakagame.websocket.connect.duration", 300, {
      path: "/api/ws",
      socketRole: "cee",
      status: "ok",
    });
    const command = { path: "/api/ws", command: "cee.game.guess" };
    expect(recordClientMetric).toHaveBeenCalledWith("bakagame.websocket.command.wait", 200, {
      ...command,
      phase: "connecting",
      status: "ok",
    });
    expect(recordClientMetric).toHaveBeenCalledWith("bakagame.websocket.command.duration", 40, {
      ...command,
      status: "ok",
    });
    await vi.advanceTimersByTimeAsync(30_000);
    socket.finishClose(1006, "private reason");
    expect(captureClientLog).toHaveBeenLastCalledWith("WebSocket 已断开", "warning", {
      path: "/api/ws",
      socketRole: "cee",
      phase: "open",
      openDurationMs: 30_040,
      sinceLastMessageMs: 30_000,
      closeCode: 1006,
    });
    expect(JSON.stringify(vi.mocked(recordClientMetric).mock.calls)).not.toContain("private");
    client.disconnect();
  });

  it("等身份超时只记等待失败，握手中断才在断开日志里记建连耗时", async () => {
    vi.useFakeTimers();
    const client = new WebSocketClient("/api/ws", {
      socketRole: "site",
      prelude: () => new Promise(() => {}),
    });
    client.connect();
    FakeSocket.instances[0].open();
    const failed = expect(
      client.send("cee.ranked.guess", {}, { timeout: 500 })
    ).rejects.toMatchObject({
      code: "CONNECT_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(500);
    await failed;
    expect(recordClientMetric).toHaveBeenCalledTimes(2);
    expect(recordClientMetric).toHaveBeenCalledWith("bakagame.websocket.command.wait", 500, {
      path: "/api/ws",
      command: "cee.ranked.guess",
      phase: "prelude",
      status: "error",
    });
    client.disconnect();
    client.connect();
    await vi.advanceTimersByTimeAsync(120);
    FakeSocket.instances[1].finishClose();
    expect(captureClientLog).toHaveBeenLastCalledWith("WebSocket 已断开", "warning", {
      path: "/api/ws",
      socketRole: "site",
      phase: "connecting",
      connectDurationMs: 120,
      closeCode: 1006,
    });
    expect(recordClientMetric).toHaveBeenLastCalledWith(
      "bakagame.websocket.connect.duration",
      120,
      {
        path: "/api/ws",
        socketRole: "site",
        status: "error",
      }
    );
    client.disconnect();
  });

  it("未收到任何应用消息时不捏造间隔，断开日志不带原因原文", async () => {
    vi.useFakeTimers();
    const client = new WebSocketClient("/api/ws", { socketRole: "song" });
    client.connect();
    const socket = FakeSocket.instances[0];
    socket.open();
    await vi.advanceTimersByTimeAsync(500);
    socket.finishClose(1001, "private reason");
    expect(captureClientLog).toHaveBeenLastCalledWith("WebSocket 已断开", "warning", {
      path: "/api/ws",
      socketRole: "song",
      phase: "open",
      closeCode: 1001,
      openDurationMs: 500,
    });
    client.disconnect();
  });

  it("新连接建立后才到达的旧连接关闭与消息事件不改变新连接的状态", async () => {
    vi.useFakeTimers();
    const client = new WebSocketClient("/api/ws");
    const statuses: boolean[] = [];
    const received: unknown[] = [];
    client.onStatus((connected) => statuses.push(connected));
    client.onMessage((message) => received.push(message));

    client.connect();
    const oldSocket = FakeSocket.instances[0];
    oldSocket.open();
    const oldRequest = client.send("room.join");
    const oldRejection = expect(oldRequest).rejects.toMatchObject({ code: "DISCONNECTED" });

    // 登录换身份：旧连接进入关闭中，收尾事件还没到，页面就重新建连。
    client.refreshIdentity();
    expect(oldSocket.readyState).toBe(FakeSocket.CLOSING);
    client.connect();
    const newSocket = FakeSocket.instances[1];
    newSocket.open();
    const newRequest = client.send("room.join", {}, { timeout: 0 });
    let newSettled = false;
    void newRequest.then(
      () => (newSettled = true),
      () => (newSettled = true)
    );
    statuses.length = 0;

    // 旧连接的收尾与残留消息此刻才到。
    oldSocket.receive({ type: "event", event: "room.updated", payload: {} });
    oldSocket.finishClose();
    await oldRejection;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(received).toEqual([]);
    expect(statuses).toEqual([]);
    expect(newSettled).toBe(false);
    expect(FakeSocket.instances).toHaveLength(2);
    // 新连接仍是当前连接：命令照常发出并得到应答。
    const { id } = JSON.parse(newSocket.sent[0]) as { id: string };
    newSocket.receive({ type: "ack", id, payload: { ok: true } });
    await expect(newRequest).resolves.toMatchObject({ ok: true });
  });

  it("当前连接的关闭照旧拒绝请求、通知断线并重连", async () => {
    vi.useFakeTimers();
    const client = new WebSocketClient("/api/ws");
    const statuses: boolean[] = [];
    client.onStatus((connected) => statuses.push(connected));
    client.connect();
    const socket = FakeSocket.instances[0];
    socket.open();
    const pending = client.send("room.join");
    const rejection = expect(pending).rejects.toMatchObject({ code: "DISCONNECTED" });

    socket.finishClose();
    await rejection;
    expect(statuses).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(MAX_RECONNECT_DELAY_MS);
    expect(FakeSocket.instances).toHaveLength(2);
  });
});
