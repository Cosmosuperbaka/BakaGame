import type { ComponentType } from "react";
import { GAME_IDS, GAME_ROUTES } from "@bakagame/shared/values";
import { prefetchChunk } from "@/lib/ChunkRecovery";
import { createExternalStore } from "@/lib/ExternalStore";
import { notifyPreferencesChanged, onPreferencesApplied } from "@/lib/PreferenceBus";
import { localStore } from "@/lib/SafeStorage";
import { SNOWFALL_KEY } from "@/lib/Storage";
import { whenIdle } from "@/lib/WhenIdle";

/**
 * 圣诞落雪的入口侧：节日窗口、开关偏好与按需加载。
 * 画雪的代码与样式都在 `components/common/snow/SnowScene`，只在节日里、开关开着、浏览器空闲时才下载；
 * 首屏包里只有本文件和两个空插槽（`SnowSlots`）。
 */

/** 首页海报间也有几片从眼前飘过；大厅只落在内容背后；其余页面（房间、对局、后台、长文）只剩稀疏几片。 */
export type SnowDensity = "home" | "lobby" | "sparse";
/**
 * 积雪落在父元素的哪种边上：`card` 是海报的上沿；`row` 是列表里一条条卡片的上沿，上面紧挨着别的内容；`line` 是顶栏底边那条分隔线，薄薄一层；
 * `ground` 是页脚的上边线，相当于这一页的地面，堆得厚一些。
 */
export type SnowLedgeKind = "card" | "row" | "line" | "ground";

export interface SnowScene {
  SnowField: ComponentType<{ density: SnowDensity }>;
  SnowLedge: ComponentType<{ kind: SnowLedgeKind }>;
}

/** 节日窗口：玩家当地日期 12 月 15 日到次年 1 月 6 日，首尾两天都算。 */
export function isSnowSeason(date: Date): boolean {
  const month = date.getMonth();
  const day = date.getDate();
  return (month === 11 && day >= 15) || (month === 0 && day <= 6);
}

const LOBBY_PATHS = new Set<string>(GAME_IDS.map((game) => GAME_ROUTES[game].base));

export function snowDensityOf(pathname: string): SnowDensity {
  if (pathname === "/") return "home";
  return LOBBY_PATHS.has(pathname.replace(/\/+$/, "")) ? "lobby" : "sparse";
}

const enabled = createExternalStore(true);
const inSeason = createExternalStore(false);
/** 正在展示的落雪场景；没到节日、开关关着或分块还没到时是 null。 */
const scene = createExternalStore<SnowScene | null>(null);

export const useSnowfallEnabled = enabled.use;
export const useSnowSeason = inSeason.use;
export const useSnowScene = scene.use;

let loaded: SnowScene | null = null;
let requested = false;
const importScene = (): Promise<SnowScene> => import("@/components/common/snow/SnowScene");
let load = importScene;
let activeTeardown: (() => void) | null = null;

/** 让场景跟上开关与日期：该停的同步停下，该开的有分块就直接开，没有就等空闲去取。 */
function refresh(): void {
  const active = enabled.get() && inSeason.get();
  const next = active ? loaded : null;
  if (scene.get() !== next) scene.set(next);
  if (!active || loaded || requested) return;
  requested = true;
  const owner = activeTeardown;
  whenIdle(() => {
    // 装饰取不到就算了：不重试、不触发分块自愈的整页重载，下次打开页面再说。
    void prefetchChunk(async () => {
      const next = await load();
      if (activeTeardown !== owner) return;
      loaded = next;
      refresh();
    });
  });
}

const readEnabled = () => localStore.get(SNOWFALL_KEY) !== "0";

function applyStored(): void {
  const next = readEnabled();
  if (next === enabled.get()) return;
  enabled.set(next);
  refresh();
}

export function setSnowfallEnabled(next: boolean): void {
  if (next === enabled.get()) return;
  enabled.set(next);
  if (localStore.set(SNOWFALL_KEY, next ? "1" : "0")) notifyPreferencesChanged();
  refresh();
}

/**
 * 读取偏好并核对日期，随后跟随其它标签页、云同步与跨日的变化。返回停止函数；重复调用先停掉上一份监听。
 * 时钟与加载器可注入：测试与故事不依赖今天几号。
 */
export function initSnowfall({
  now = () => new Date(),
  loadScene,
}: { now?: () => Date; loadScene?: () => Promise<SnowScene> } = {}): () => void {
  activeTeardown?.();
  load = loadScene ?? importScene;
  enabled.set(readEnabled());

  const checkSeason = () => {
    const next = isSnowSeason(now());
    if (next !== inSeason.get()) inSeason.set(next);
    refresh();
  };
  // 页面可能开着过夜：回到前台时重新核对日期，不为此常驻定时器。
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") checkSeason();
  };
  const onStorage = (event: StorageEvent) => {
    // key 为 null 是整份存储被清空
    if (event.key === SNOWFALL_KEY || event.key === null) applyStored();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("storage", onStorage);
  const stopApplied = onPreferencesApplied(applyStored);

  const teardown = () => {
    if (activeTeardown !== teardown) return;
    activeTeardown = null;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("storage", onStorage);
    stopApplied();
    enabled.set(true);
    inSeason.set(false);
    loaded = null;
    requested = false;
    scene.set(null);
  };
  activeTeardown = teardown;
  checkSeason();
  return teardown;
}
