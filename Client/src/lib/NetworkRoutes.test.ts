import { afterEach, describe, expect, it, vi } from "vitest";
import { HTTP_JSON_TIMEOUT_MS } from "@/config/Constants";
import { deferred } from "@/test/Deferred";
import {
  beginRouteDiscovery,
  configureNetworkRoutes,
  fallbackToPrimary,
  gameEndpoint,
  gameRouteClosed,
  gameRouteOpened,
  getNetworkRoutes,
  pendingRouteDiscovery,
  selectedRoute,
  setNetworkPreference,
  testNetworkRoutes,
} from "./NetworkRoutes";
import { measureNetworkRoute } from "./NetworkRouteProbe";
import { whenIdle } from "./WhenIdle";

vi.mock("./NetworkRouteProbe", () => ({ measureNetworkRoute: vi.fn() }));
vi.mock("./WhenIdle", () => ({ whenIdle: vi.fn() }));
const routes = {
  default: "https://local.example.com",
  international: "https://world.example.com",
  preferred: "international",
};
const base = "https://game.example.com";
const measure = vi.mocked(measureNetworkRoute);

afterEach(() => {
  configureNetworkRoutes(undefined);
  setNetworkPreference("auto");
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("游戏选线", () => {
  it("只接受站点下发的一对合法地址，未配置不误报线路", () => {
    setNetworkPreference("international");
    configureNetworkRoutes({ ...routes, international: "https://other.example.com/path" });
    expect(gameEndpoint(base)).toEqual({ origin: base, route: undefined, alternate: false });
    configureNetworkRoutes(routes);
    expect(gameEndpoint(base)).toEqual({ origin: base, route: "international", alternate: false });
    setNetworkPreference("default");
    expect(gameEndpoint(base)).toEqual({
      origin: routes.default,
      route: "default",
      alternate: true,
    });
    expect(localStorage.getItem("bakagame:network-route")).toBe("default");
  });

  it("自动选择看真实回执，轻微抖动和图片命中不改变同源优先级", async () => {
    configureNetworkRoutes(routes);
    measure
      .mockResolvedValueOnce({ resourceMs: 5, roundTripMs: 200 })
      .mockResolvedValueOnce({ resourceMs: 800, roundTripMs: 220 });
    await testNetworkRoutes();
    expect(selectedRoute()).toBe("international");
    measure.mockResolvedValueOnce({ roundTripMs: 80 }).mockResolvedValueOnce({ roundTripMs: 320 });
    await testNetworkRoutes();
    expect(selectedRoute()).toBe("default");
    setNetworkPreference("international");
    expect(selectedRoute()).toBe("international");
  });

  it("默认入口健康时保持默认线路，真实回执失败才自动选另一条", async () => {
    configureNetworkRoutes({ ...routes, preferred: "default" });
    expect(whenIdle).not.toHaveBeenCalled();
    measure.mockResolvedValueOnce({ roundTripMs: 200 }).mockResolvedValueOnce({ roundTripMs: 50 });
    await testNetworkRoutes();
    expect(selectedRoute()).toBe("default");
    measure.mockResolvedValueOnce({ connectMs: 30 }).mockResolvedValueOnce({ roundTripMs: 150 });
    await testNetworkRoutes();
    expect(selectedRoute()).toBe("international");
  });

  it("回退主站保留手动偏好，当前游戏连接与下次连接独立", () => {
    vi.useFakeTimers();
    configureNetworkRoutes(routes);
    const owner = {};
    gameRouteOpened(owner, "international");
    setNetworkPreference("default");
    expect(getNetworkRoutes().active).toBe("international");
    fallbackToPrimary();
    expect(gameEndpoint(base)).toEqual({ origin: base, route: "international", alternate: false });
    expect(getNetworkRoutes().preference).toBe("default");
    vi.advanceTimersByTime(300_000);
    expect(selectedRoute()).toBe("default");
    gameRouteClosed(owner);
    expect(getNetworkRoutes().active).toBeUndefined();
  });

  it("合并重复测量，配置变更后丢弃旧结果", async () => {
    configureNetworkRoutes(routes);
    const release = deferred<{ roundTripMs: number }>();
    measure.mockReturnValue(release.promise);
    const first = testNetworkRoutes();
    await testNetworkRoutes();
    await vi.waitFor(() => expect(measure).toHaveBeenCalledTimes(2));
    configureNetworkRoutes({ ...routes, preferred: "default" });
    expect(measure.mock.calls[0][1].aborted).toBe(true);
    release.resolve({ roundTripMs: 123 });
    await first;
    expect(getNetworkRoutes()).toMatchObject({ testing: false, results: {} });
  });

  it("手动选线时配置请求失败就立即回主站，不丢偏好", async () => {
    vi.useFakeTimers();
    setNetworkPreference("default");
    beginRouteDiscovery(Promise.reject(new Error("offline")));
    await vi.advanceTimersByTimeAsync(0);
    expect(pendingRouteDiscovery()).toBeUndefined();
    expect(gameEndpoint(base).origin).toBe(base);
    expect(getNetworkRoutes().preference).toBe("default");
  });

  it("手动选线也只等到配置超时，未取得合法配置时不向其他地址建连", async () => {
    vi.useFakeTimers();
    setNetworkPreference("international");
    beginRouteDiscovery(new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(HTTP_JSON_TIMEOUT_MS - 1);
    expect(pendingRouteDiscovery()).toBeDefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(pendingRouteDiscovery()).toBeUndefined();
    expect(gameEndpoint(base).origin).toBe(base);
  });

  it("自动选线时请求迟迟不回来也能用主站进房", async () => {
    vi.useFakeTimers();
    beginRouteDiscovery(new Promise(() => {}));
    expect(pendingRouteDiscovery()).toBeDefined();
    await vi.advanceTimersByTimeAsync(1500);
    expect(pendingRouteDiscovery()).toBeUndefined();
    expect(gameEndpoint(base).origin).toBe(base);
  });
});
