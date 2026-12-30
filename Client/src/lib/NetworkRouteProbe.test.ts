import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { measureNetworkRoute } from "./NetworkRouteProbe";

class TestImage {
  static latest: TestImage;
  src = "";
  naturalWidth = 192;
  naturalHeight = 192;
  onload?: () => void;
  onerror?: () => void;
  removeAttribute = vi.fn();
  constructor() {
    TestImage.latest = this;
  }
}

class TestSocket {
  static latest: TestSocket;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  sent: { type: string; id: string }[] = [];
  close = vi.fn();
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    TestSocket.latest = this;
  }
  send(value: string) {
    this.sent.push(JSON.parse(value) as { type: string; id: string });
  }
  ack(extra: Record<string, unknown> = {}) {
    this.onmessage?.({
      data: JSON.stringify({
        id: this.sent.at(-1)?.id,
        type: "ack",
        requestType: "cee.lobby.subscribeRooms",
        payload: { rooms: [] },
        ...extra,
      }),
    });
  }
}

const start = (controller = new AbortController()) => {
  const result = measureNetworkRoute("https://route.example.com", controller.signal);
  return { result, socket: TestSocket.latest, image: TestImage.latest };
};

describe("游戏线路实测", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    vi.stubGlobal("Image", TestImage);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("同时取图和建连，只接受三次对应的 CEE 大厅回执，返回往返中位数", async () => {
    const { result, socket, image } = start();
    expect(socket.url).toBe("wss://route.example.com/api/ws");
    expect(image.src).toMatch(/^https:\/\/route\.example\.com\/favicon-192\.png\?route=\d+$/);
    vi.advanceTimersByTime(80);
    socket.onopen?.();
    vi.advanceTimersByTime(40);
    image.onload?.();
    socket.ack({ id: "unrelated" });
    expect(socket.sent).toHaveLength(1);
    socket.ack();
    vi.advanceTimersByTime(500);
    socket.ack();
    vi.advanceTimersByTime(52);
    socket.ack();
    await expect(result).resolves.toEqual({ resourceMs: 120, connectMs: 80, roundTripMs: 52 });
    expect(socket.sent).toEqual(
      [0, 1, 2].map((n) => ({ type: "cee.lobby.subscribeRooms", id: "route-" + n, payload: {} }))
    );
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(image.removeAttribute).toHaveBeenCalledWith("src");
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([{ type: "error" }, { requestType: "pong" }, { payload: {} }])(
    "错误回执不算成功，图片结果仍然保留 %o",
    async (invalid) => {
      const { result, socket, image } = start();
      socket.onopen?.();
      socket.ack(invalid);
      vi.advanceTimersByTime(210);
      image.onload?.();
      await expect(result).resolves.toEqual({ resourceMs: 210, connectMs: 1 });
      expect(socket.sent).toHaveLength(1);
    }
  );

  it("错误图片不计时，游戏超时会清理探测连接", async () => {
    const { result, socket, image } = start();
    image.naturalWidth = 1;
    image.onload?.();
    vi.advanceTimersByTime(12_000);
    await expect(result).resolves.toEqual({ resourceMs: undefined });
    expect(socket.close).toHaveBeenCalledTimes(1);
  });

  it("配置被撤回时立即终止在途测量", async () => {
    const controller = new AbortController();
    const { result, socket, image } = start(controller);
    controller.abort();
    await result;
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(image.removeAttribute).toHaveBeenCalledWith("src");
    expect(vi.getTimerCount()).toBe(0);
  });
});
