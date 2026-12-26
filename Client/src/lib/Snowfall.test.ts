import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { notifyPreferencesApplied, onPreferencesChanged } from "./PreferenceBus";
import {
  initSnowfall,
  isSnowSeason,
  setSnowfallEnabled,
  snowDensityOf,
  useSnowfallEnabled,
  useSnowScene,
  useSnowSeason,
  type SnowScene,
} from "./Snowfall";
import { SNOWFALL_KEY } from "./Storage";

const CHRISTMAS = new Date(2026, 11, 25, 12);
const SUMMER = new Date(2026, 6, 1, 12);
const SCENE: SnowScene = { SnowField: () => null, SnowLedge: () => null };

let stop: (() => void) | undefined;
let idle: Array<() => void> = [];

beforeEach(() => {
  // jsdom 的 load 可能晚于首个用例。普通场景从已载入页面开始，慢加载单独驱动。
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  idle = [];
  vi.stubGlobal("requestIdleCallback", (task: () => void) => idle.push(task));
});
afterEach(() => {
  act(() => stop?.());
  stop = undefined;
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const runIdle = () =>
  act(async () => {
    for (const task of idle.splice(0)) task();
    await Promise.resolve();
  });

const start = (now: Date | (() => Date)) => {
  const loadScene = vi.fn(() => Promise.resolve(SCENE));
  const view = renderHook(() => ({
    scene: useSnowScene(),
    enabled: useSnowfallEnabled(),
    season: useSnowSeason(),
  }));
  act(() => {
    stop = initSnowfall({ now: typeof now === "function" ? now : () => now, loadScene });
  });
  return { loadScene, view };
};

const setVisibility = (state: DocumentVisibilityState) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("节日窗口", () => {
  it.each([
    [new Date(2026, 11, 14, 23, 59, 59), false],
    [new Date(2026, 11, 15, 0, 0, 0), true],
    [new Date(2026, 11, 31, 23, 59, 59), true],
    [new Date(2027, 0, 1), true],
    [new Date(2027, 0, 6, 23, 59, 59), true],
    [new Date(2027, 0, 7, 0, 0, 0), false],
    [new Date(2026, 10, 20), false],
    [SUMMER, false],
  ])("%s → %s", (date, expected) => {
    expect(isSnowSeason(date)).toBe(expected);
  });
});

it("首页与大厅开阔，房间、单人、后台和长文页都只剩稀疏几片", () => {
  expect(snowDensityOf("/")).toBe("home");
  expect(snowDensityOf("/whoisfaker")).toBe("lobby");
  expect(snowDensityOf("/songuessr/")).toBe("lobby");
  for (const path of ["/whoisfaker/room/1234", "/songuessr/solo", "/cee/ranked", "/admin"])
    expect(snowDensityOf(path)).toBe("sparse");
});

describe("加载与开关", () => {
  it("节日里默认开着，等浏览器空闲才下载场景", async () => {
    const { loadScene, view } = start(CHRISTMAS);
    expect(view.result.current).toMatchObject({ enabled: true, season: true, scene: null });
    expect(loadScene).not.toHaveBeenCalled();
    await runIdle();
    expect(loadScene).toHaveBeenCalledTimes(1);
    expect(view.result.current.scene).toBe(SCENE);
  });

  it("页面还在载入时不排空闲任务，载入后也要等到空闲才下载一次", async () => {
    const ready = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const { loadScene, view } = start(CHRISTMAS);
    expect(idle).toHaveLength(0);
    expect(loadScene).not.toHaveBeenCalled();

    ready.mockReturnValue("complete");
    window.dispatchEvent(new Event("load"));
    expect(idle).toHaveLength(1);
    expect(loadScene).not.toHaveBeenCalled();
    await runIdle();
    expect(loadScene).toHaveBeenCalledTimes(1);
    expect(view.result.current.scene).toBe(SCENE);
  });

  it("不在节日里既不下载，也不算节日", async () => {
    const { loadScene, view } = start(SUMMER);
    await runIdle();
    expect(loadScene).not.toHaveBeenCalled();
    expect(view.result.current).toMatchObject({ season: false, scene: null });
  });

  it("开关关着时不下载；打开后才去取", async () => {
    window.localStorage.setItem(SNOWFALL_KEY, "0");
    const { loadScene, view } = start(CHRISTMAS);
    await runIdle();
    expect(view.result.current.enabled).toBe(false);
    expect(loadScene).not.toHaveBeenCalled();
    act(() => setSnowfallEnabled(true));
    await runIdle();
    expect(view.result.current.scene).toBe(SCENE);
  });

  it("关掉时场景同步撤下、落盘并通知云同步；再打开不重新下载", async () => {
    const { loadScene, view } = start(CHRISTMAS);
    await runIdle();
    const changed = vi.fn();
    const stopChanged = onPreferencesChanged(changed);
    act(() => setSnowfallEnabled(false));
    expect(view.result.current.scene).toBeNull();
    expect(window.localStorage.getItem(SNOWFALL_KEY)).toBe("0");
    expect(changed).toHaveBeenCalledTimes(1);
    act(() => setSnowfallEnabled(true));
    expect(view.result.current.scene).toBe(SCENE);
    expect(loadScene).toHaveBeenCalledTimes(1);
    stopChanged();
  });

  it("下载途中关掉开关，到货后也不展示", async () => {
    const { view } = start(CHRISTMAS);
    act(() => setSnowfallEnabled(false));
    await runIdle();
    expect(view.result.current.scene).toBeNull();
  });

  it("跟随其它标签页的改动与云端写回的偏好", async () => {
    const { view } = start(CHRISTMAS);
    await runIdle();
    window.localStorage.setItem(SNOWFALL_KEY, "0");
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: SNOWFALL_KEY })));
    expect(view.result.current).toMatchObject({ enabled: false, scene: null });
    window.localStorage.setItem(SNOWFALL_KEY, "1");
    act(() => notifyPreferencesApplied());
    expect(view.result.current).toMatchObject({ enabled: true, scene: SCENE });
  });

  it("页面开着过了 1 月 6 日，回到前台时收起", async () => {
    let now = new Date(2027, 0, 6, 23, 0);
    const { view } = start(() => now);
    await runIdle();
    expect(view.result.current.scene).toBe(SCENE);
    now = new Date(2027, 0, 7, 0, 5);
    act(() => setVisibility("visible"));
    expect(view.result.current).toMatchObject({ season: false, scene: null });
  });

  it("取不到场景就不下雪，不抛错也不反复重试", async () => {
    const loadScene = vi.fn(() => Promise.reject(new Error("离线")));
    const { result } = renderHook(() => useSnowScene());
    act(() => {
      stop = initSnowfall({ now: () => CHRISTMAS, loadScene });
    });
    await runIdle();
    act(() => setVisibility("visible"));
    await runIdle();
    expect(result.current).toBeNull();
    expect(loadScene).toHaveBeenCalledTimes(1);
  });
});
