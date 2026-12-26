import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  send: vi.fn(),
  refreshIdentity: vi.fn(),
  waitForConnection: vi.fn(),
  isBakaClient: vi.fn(() => true),
  lastHandshakeHadTicket: vi.fn(() => false),
  waitForChannelTicket: vi.fn(async () => true),
  captureClientLog: vi.fn(),
  countClientMetric: vi.fn(),
}));

vi.mock("@/lib/Sentry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/Sentry")>()),
  captureClientLog: state.captureClientLog,
  countClientMetric: state.countClientMetric,
}));

vi.mock("@/lib/WebsocketClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/WebsocketClient")>();
  return {
    ...actual,
    // 与真实客户端一致：`send` 经由选项里的发送拦截器包装底层发送。
    createWebSocketClient: (
      _path: string,
      options: import("@/lib/WebsocketClient").WebSocketClientOptions
    ) => ({
      send: options.sendInterceptor?.((type, payload, sendOptions) =>
        state.send(type, payload, sendOptions)
      ),
      refreshIdentity: state.refreshIdentity,
      waitForConnection: state.waitForConnection,
    }),
  };
});

vi.mock("@/lib/BakaChannel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/BakaChannel")>();
  return {
    ...actual,
    bakaChannel: () => ({ clientType: "desktop", platform: "windows", clientVersion: "9.9.9" }),
    bakaChannelQuery: () => "",
    isBakaClient: state.isBakaClient,
    lastHandshakeHadTicket: state.lastHandshakeHadTicket,
    waitForChannelTicket: state.waitForChannelTicket,
  };
});

import { ceeWsClient } from "./CEEWs";

const refused = { code: "CLIENT_REQUIRED", message: "服务端原文" };

beforeEach(() => {
  vi.clearAllMocks();
  state.isBakaClient.mockReturnValue(true);
  state.lastHandshakeHadTicket.mockReturnValue(false);
  state.waitForChannelTicket.mockResolvedValue(true);
  state.waitForConnection.mockResolvedValue(undefined);
});

describe("CEE 客户端通道补偿", () => {
  it("同一连接并发补证只换票重连一次，各自的业务命令仍只发一次", async () => {
    state.lastHandshakeHadTicket
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    state.send.mockResolvedValue({});
    await Promise.all([
      ceeWsClient.send("cee.ranked.status", {}),
      ceeWsClient.send("cee.ranked.queue", {}),
    ]);
    expect(state.waitForChannelTicket).toHaveBeenCalledTimes(1);
    expect(state.refreshIdentity).toHaveBeenCalledTimes(1);
    expect(state.waitForConnection).toHaveBeenCalledTimes(1);
    expect(state.send.mock.calls.map(([type]) => type)).toEqual([
      "cee.ranked.status",
      "cee.ranked.queue",
    ]);
  });
  it("并发补证失败后不留失败状态，下一次手动重试可以独立换票", async () => {
    state.waitForChannelTicket.mockResolvedValue(false);
    const attempts = await Promise.allSettled([
      ceeWsClient.send("cee.ranked.status", {}),
      ceeWsClient.send("cee.ranked.status", {}),
    ]);
    expect(attempts.every((result) => result.status === "rejected")).toBe(true);
    expect(state.waitForChannelTicket).toHaveBeenCalledTimes(1);
    expect(state.send).not.toHaveBeenCalled();
    state.waitForChannelTicket.mockResolvedValue(true);
    state.lastHandshakeHadTicket.mockReturnValueOnce(false).mockReturnValue(true);
    state.send.mockResolvedValue({});
    await ceeWsClient.send("cee.ranked.status", {});
    expect(state.waitForChannelTicket).toHaveBeenCalledTimes(2);
    expect(state.send).toHaveBeenCalledTimes(1);
  });
  it("建连时没带上票：建房前先换票重连，再发建房命令", async () => {
    // 第一次判断没有票，换票重连后的复查有票。
    state.lastHandshakeHadTicket.mockReturnValueOnce(false).mockReturnValue(true);
    state.send.mockResolvedValue({ roomId: "123456" });

    await ceeWsClient.send("cee.room.create", { bakaAntiCheat: true });

    expect(state.waitForChannelTicket).toHaveBeenCalledTimes(1);
    expect(state.refreshIdentity).toHaveBeenCalledTimes(1);
    expect(state.waitForConnection).toHaveBeenCalledTimes(1);
    expect(state.send).toHaveBeenCalledTimes(1);
  });
  it("服务端拒绝票据：换票重连后重试一次", async () => {
    state.lastHandshakeHadTicket.mockReturnValue(true);
    state.send.mockRejectedValueOnce(refused).mockResolvedValueOnce({ roomId: "123456" });

    await expect(
      ceeWsClient.send("cee.room.create", { bakaAntiCheat: true })
    ).resolves.toMatchObject({
      roomId: "123456",
    });
    expect(state.refreshIdentity).toHaveBeenCalledTimes(1);
    expect(state.send).toHaveBeenCalledTimes(2);
  });
  it("重试仍被拒：换成可重试的通道未就绪，而不是笼统的 CLIENT_REQUIRED", async () => {
    state.lastHandshakeHadTicket.mockReturnValue(true);
    state.send.mockRejectedValue(refused);

    await expect(ceeWsClient.send("cee.room.join", { userName: "玩家" })).rejects.toMatchObject({
      code: "CLIENT_CHANNEL_NOT_READY",
    });
    expect(state.send).toHaveBeenCalledTimes(2);
  });
  it("壳签不出票：不发注定被拒的建房请求", async () => {
    state.waitForChannelTicket.mockResolvedValue(false);

    await expect(
      ceeWsClient.send("cee.room.create", { bakaAntiCheat: true })
    ).rejects.toMatchObject({
      code: "CLIENT_CHANNEL_NOT_READY",
    });
    expect(state.refreshIdentity).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
  });
  // 命令在本地就被拦下、服务端没有任何记录：四种卡法必须各有一条分得开的日志。
  it.each([
    [
      "no_ticket",
      () => {
        state.waitForChannelTicket.mockResolvedValue(false);
      },
    ],
    [
      "reconnect_failed",
      () => {
        state.waitForConnection.mockRejectedValue(new Error("timeout"));
      },
    ],
    ["handshake_without_ticket", () => {}],
    [
      "refused_after_retry",
      () => {
        state.lastHandshakeHadTicket.mockReturnValue(true);
        state.send.mockRejectedValue(refused);
      },
    ],
  ])("通道没就绪时记下卡在哪一步：%s", async (reason, arrange) => {
    arrange();

    await expect(ceeWsClient.send("cee.ranked.status", {})).rejects.toMatchObject({
      code: "CLIENT_CHANNEL_NOT_READY",
    });
    expect(state.captureClientLog.mock.calls).toEqual([
      [
        "客户端通道未就绪",
        "warning",
        {
          reason,
          command: "cee.ranked.status",
          clientType: "desktop",
          clientVersion: "9.9.9",
          platform: "windows",
        },
      ],
    ]);
    expect(state.countClientMetric).toHaveBeenCalledExactlyOnceWith(
      "bakagame.channel.not_ready",
      1,
      { reason }
    );
  });
  it("换票成功就不留失败记录", async () => {
    state.lastHandshakeHadTicket.mockReturnValueOnce(false).mockReturnValue(true);
    state.send.mockResolvedValue({});

    await ceeWsClient.send("cee.ranked.status", {});
    expect(state.captureClientLog).not.toHaveBeenCalled();
    expect(state.countClientMetric).not.toHaveBeenCalled();
  });
  it("普通建房完全不走通道补偿", async () => {
    state.send.mockResolvedValue({ roomId: "123456" });

    await ceeWsClient.send("cee.room.create", {});
    expect(state.waitForChannelTicket).not.toHaveBeenCalled();
    expect(state.refreshIdentity).not.toHaveBeenCalled();
    expect(state.send).toHaveBeenCalledTimes(1);
  });
});
