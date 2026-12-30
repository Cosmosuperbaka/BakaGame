import type { NetworkRoute, NetworkRoutes } from "@bakagame/shared";
import { parseNetworkRoutes } from "@bakagame/shared/values";
import { HTTP_JSON_TIMEOUT_MS } from "@/config/Constants";
import { createExternalStore } from "@/lib/ExternalStore";
import { localStore } from "@/lib/SafeStorage";
import { whenIdle } from "@/lib/WhenIdle";
import { measureNetworkRoute, type RouteMeasurement } from "@/lib/NetworkRouteProbe";

export type RoutePreference = NetworkRoute | "auto";
export type RouteResults = Partial<Record<NetworkRoute, RouteMeasurement>>;
interface RouteState {
  routes?: NetworkRoutes;
  preference: RoutePreference;
  results: RouteResults;
  testing: boolean;
  active?: NetworkRoute;
  fallback: boolean;
}

const PREFERENCE = "bakagame:network-route";
const readPreference = (): RoutePreference => {
  const value = localStore.get(PREFERENCE);
  return value === "international" || value === "default" ? value : "auto";
};
const state = createExternalStore<RouteState>({
  preference: readPreference(),
  results: {},
  testing: false,
  fallback: false,
});
export const useNetworkRoutes = state.use;
export const getNetworkRoutes = state.get;
const update = (patch: Partial<RouteState>) => state.set({ ...state.get(), ...patch });
let test: AbortController | undefined;
let discovery: Promise<unknown> | undefined;
let cooldown: ReturnType<typeof setTimeout> | undefined;
const activeRoutes = new Map<object, NetworkRoute>();

/** 首次请求与站点握手、页面分块并行。配置故障不得拖住进房。 */
export const beginRouteDiscovery = (request: Promise<unknown>) => {
  const promise = new Promise<void>((resolve) => {
    // 自动选线可以先走主站。手选线路要等本次配置给出可信地址，否则首次连接会忽略偏好。
    const budget = state.get().preference === "auto" ? 1_500 : HTTP_JSON_TIMEOUT_MS;
    const timer = setTimeout(resolve, budget);
    const end = () => {
      clearTimeout(timer);
      resolve();
    };
    void request.then(end, end);
  });
  discovery = promise;
  void promise.then(() => {
    if (discovery === promise) discovery = undefined;
  });
};
export const pendingRouteDiscovery = () => discovery;

const clearCooldown = () => {
  clearTimeout(cooldown);
  cooldown = undefined;
};

export function configureNetworkRoutes(raw: unknown) {
  const routes = parseNetworkRoutes(
    raw,
    typeof location !== "undefined" && location.protocol === "http:"
  );
  const before = state.get().routes;
  if (
    before?.default === routes?.default &&
    before?.international === routes?.international &&
    before?.preferred === routes?.preferred
  )
    return;
  test?.abort();
  test = undefined;
  clearCooldown();
  update({ routes, results: {}, testing: false, fallback: false });
  // 出海节点到源站也可能绕路。页面加载完再核对一次，首屏和正常进房不必等待测速。
  if (routes?.preferred === "international" && typeof window !== "undefined") {
    whenIdle(() => {
      const current = state.get();
      const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
        .connection;
      if (
        current.routes !== routes ||
        current.preference !== "auto" ||
        current.active ||
        current.results.default ||
        document.hidden ||
        !navigator.onLine ||
        connection?.saveData
      )
        return;
      void testNetworkRoutes();
    });
  }
}

export function setNetworkPreference(preference: RoutePreference) {
  localStore.set(PREFERENCE, preference);
  clearCooldown();
  update({ preference, fallback: false });
}

/** 自动模式先用边缘的区域提示。只有真实游戏回执才有资格推翻它，单次图片命中不算。 */
export function selectedRoute(snapshot: RouteState = state.get()): NetworkRoute {
  const { routes, preference, results, fallback } = snapshot;
  if (!routes) return "default";
  if (fallback) return routes.preferred;
  if (preference !== "auto") return preference;
  const target = routes.preferred;
  const other = target === "default" ? "international" : "default";
  const first = results[target];
  const second = results[other];
  if (!first || !second?.roundTripMs) return target;
  if (!first.roundTripMs) return other;
  // 保护境内默认线路。境外实测默认线路明显更快时，避免让长连接承担跨境回源的额外往返。
  if (
    target === "international" &&
    first.roundTripMs - second.roundTripMs > Math.max(50, second.roundTripMs * 0.25)
  )
    return other;
  return target;
}

export function gameEndpoint(base: string) {
  const { routes } = state.get();
  const route = routes ? selectedRoute() : undefined;
  // 与站点在同一线路时直接沿用第一方会话，省去额外的跨域凭据交换。
  const origin = routes && route && route !== routes.preferred ? routes[route] : base;
  return { route, origin, alternate: origin !== base };
}

export function gameRouteOpened(owner: object, route: NetworkRoute) {
  activeRoutes.set(owner, route);
  update({ active: route });
}
export function gameRouteClosed(owner: object) {
  if (!activeRoutes.delete(owner)) return;
  update({ active: [...activeRoutes.values()].at(-1) });
}

/** 故障只影响后续建连。已写出的命令绝不重放，正在玩的其它连接无需断开。 */
export function fallbackToPrimary() {
  clearCooldown();
  cooldown = setTimeout(() => {
    cooldown = undefined;
    update({ fallback: false });
  }, 5 * 60_000);
  update({ fallback: true });
}

export async function testNetworkRoutes() {
  const routes = state.get().routes;
  if (!routes || test) return;
  const current = new AbortController();
  test = current;
  update({ testing: true });
  try {
    const [local, international] = await Promise.all([
      measureNetworkRoute(routes.default, current.signal),
      measureNetworkRoute(routes.international, current.signal),
    ]);
    if (test !== current) return;
    // 同时替换两侧结果，重测期间不因一侧先返回而选到错误线路。
    const results = { default: local, international };
    const target = selectedRoute({ ...state.get(), results, fallback: false });
    if (results[target].roundTripMs) {
      clearCooldown();
      update({ results, fallback: false });
    } else {
      update({ results });
    }
  } catch {
    if (test === current) update({ results: { default: {}, international: {} } });
  } finally {
    if (test === current) {
      test = undefined;
      update({ testing: false });
    }
  }
}
