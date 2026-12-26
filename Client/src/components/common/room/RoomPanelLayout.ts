import { useSyncExternalStore } from "react";
import { createSignal } from "@/lib/Signal";
import { localStore } from "@/lib/SafeStorage";

/** 房间侧栏宽度与收起态的本机存储键（与视口尺寸相关，不进云同步）。 */
export const ROOM_SIDEBAR_LAYOUT_KEY = "bakagame:room-sidebars";

export type RoomSidebarSide = "player" | "chat";

export interface RoomSidebarSpec {
  readonly defaultRem: number;
  readonly minRem: number;
  readonly collapseRem: number;
  readonly maxRem: number;
}

/**
 * 侧栏尺寸全以 rem 表达：全站根字号为 120%，1rem 不等于 16px。
 * 玩家栏默认 16rem 与 PLAYER_COLUMN_WIDTH 同源，聊天栏默认 20rem 与原 w-80 同源。
 */
export const ROOM_SIDEBAR_SPECS: Record<RoomSidebarSide, RoomSidebarSpec> = {
  player: { defaultRem: 16, minRem: 14, collapseRem: 10, maxRem: 26 },
  chat: { defaultRem: 20, minRem: 14, collapseRem: 10, maxRem: 30 },
};

/** 收起态贴边窄栏宽度（对应 Tailwind `w-10`）。 */
export const COLLAPSED_RAIL_REM = 2.5;
export const COLLAPSED_RAIL_WIDTH = "2.5rem";

/** 聊天栏默认宽度字符串，供脱离 RoomShell 单独渲染时回退。 */
export const CHAT_COLUMN_WIDTH = "20rem";

/** 游戏区保底最小宽度：视口收窄时仅在显示层压缩两侧，不覆盖已保存的偏好。 */
export const GAME_MIN_REM = 20;

/** 桌面端虚拟分界线占据的水平间隙（与原 `md:gap-3` 等宽）。 */
export const COLUMN_GAP_REM = 0.75;

/** 拖拽跨越阈值后的回拉迟滞，防止手停在临界点附近来回开合。 */
export const DRAG_HYSTERESIS_REM = 0.75;

/** 从收起态向内拖出多少 rem 后重新展开并跟手调宽。 */
export const REOPEN_DRAG_REM = 3;

export interface RoomSidebarSlotLayout {
  widthRem: number;
  collapsed: boolean;
}

export interface RoomSidebarLayoutState {
  player: RoomSidebarSlotLayout;
  chat: RoomSidebarSlotLayout;
}

export const DEFAULT_ROOM_SIDEBAR_LAYOUT: RoomSidebarLayoutState = {
  player: { widthRem: ROOM_SIDEBAR_SPECS.player.defaultRem, collapsed: false },
  chat: { widthRem: ROOM_SIDEBAR_SPECS.chat.defaultRem, collapsed: false },
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const roundRem = (value: number) => Math.round(value * 100) / 100;

/** 格式化 rem 字符串：保留至多两位小数并去掉尾随零。 */
export const formatRem = (value: number): string => `${roundRem(value)}rem`;

const isValidSlot = (value: unknown, spec: RoomSidebarSpec): value is RoomSidebarSlotLayout => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.collapsed === "boolean" &&
    typeof candidate.widthRem === "number" &&
    Number.isFinite(candidate.widthRem) &&
    candidate.widthRem >= spec.minRem &&
    candidate.widthRem <= spec.maxRem
  );
};

const isValidLayout = (value: unknown): value is RoomSidebarLayoutState => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    isValidSlot(candidate.player, ROOM_SIDEBAR_SPECS.player) &&
    isValidSlot(candidate.chat, ROOM_SIDEBAR_SPECS.chat)
  );
};

const readStoredLayout = (): RoomSidebarLayoutState => {
  const raw = localStore.get(ROOM_SIDEBAR_LAYOUT_KEY);
  if (raw === null) return DEFAULT_ROOM_SIDEBAR_LAYOUT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidLayout(parsed)) {
      localStore.remove(ROOM_SIDEBAR_LAYOUT_KEY);
      return DEFAULT_ROOM_SIDEBAR_LAYOUT;
    }
    return {
      player: { widthRem: roundRem(parsed.player.widthRem), collapsed: parsed.player.collapsed },
      chat: { widthRem: roundRem(parsed.chat.widthRem), collapsed: parsed.chat.collapsed },
    };
  } catch {
    localStore.remove(ROOM_SIDEBAR_LAYOUT_KEY);
    return DEFAULT_ROOM_SIDEBAR_LAYOUT;
  }
};

const changed = createSignal();
let cachedLayout: RoomSidebarLayoutState | null = null;

/** 读取当前侧栏布局（首读从本地存储校验加载，后续复用同一快照引用）。 */
export function getRoomSidebarLayout(): RoomSidebarLayoutState {
  if (cachedLayout === null) cachedLayout = readStoredLayout();
  return cachedLayout;
}

/** 写入侧栏布局偏好并通知订阅方。 */
export function setRoomSidebarLayout(next: RoomSidebarLayoutState): void {
  const normalized: RoomSidebarLayoutState = {
    player: {
      widthRem: roundRem(
        clamp(
          next.player.widthRem,
          ROOM_SIDEBAR_SPECS.player.minRem,
          ROOM_SIDEBAR_SPECS.player.maxRem
        )
      ),
      collapsed: next.player.collapsed,
    },
    chat: {
      widthRem: roundRem(
        clamp(next.chat.widthRem, ROOM_SIDEBAR_SPECS.chat.minRem, ROOM_SIDEBAR_SPECS.chat.maxRem)
      ),
      collapsed: next.chat.collapsed,
    },
  };
  cachedLayout = normalized;
  localStore.set(ROOM_SIDEBAR_LAYOUT_KEY, JSON.stringify(normalized));
  changed.emit();
}

/** 清空本地存储并重置为默认布局（Storybook 与测试隔离用）。 */
export function resetRoomSidebarLayout(): void {
  cachedLayout = null;
  localStore.remove(ROOM_SIDEBAR_LAYOUT_KEY);
  changed.emit();
}

/** 订阅完整侧栏布局状态。 */
export function useRoomSidebarLayout(): RoomSidebarLayoutState {
  return useSyncExternalStore(
    changed.subscribe,
    getRoomSidebarLayout,
    () => DEFAULT_ROOM_SIDEBAR_LAYOUT
  );
}

/** 订阅某一侧是否收起，供各房间页计算聊天栏是否常驻（未读计数联动）。 */
export function useRoomSidebarCollapsed(side: RoomSidebarSide): boolean {
  return useSyncExternalStore(
    changed.subscribe,
    () => getRoomSidebarLayout()[side].collapsed,
    () => false
  );
}

export interface EffectiveSidebarWidths {
  playerRem: number;
  chatRem: number;
  maxPlayerRem: number;
  maxChatRem: number;
}

const shrinkExpandedPair = (
  playerRem: number,
  chatRem: number,
  available: number
): [number, number] => {
  const minPlayer = ROOM_SIDEBAR_SPECS.player.minRem;
  const minChat = ROOM_SIDEBAR_SPECS.chat.minRem;
  const excess = playerRem + chatRem - available;
  if (excess <= 0) return [playerRem, chatRem];

  const extraPlayer = Math.max(0, playerRem - minPlayer);
  const extraChat = Math.max(0, chatRem - minChat);
  const totalExtra = extraPlayer + extraChat;
  let nextPlayer = playerRem;
  let nextChat = chatRem;

  if (totalExtra > 0) {
    const take = Math.min(excess, totalExtra);
    nextPlayer -= take * (extraPlayer / totalExtra);
    nextChat -= take * (extraChat / totalExtra);
  }

  const remaining = nextPlayer + nextChat - available;
  if (remaining > 0) {
    const floorP = Math.max(0, nextPlayer - COLLAPSED_RAIL_REM);
    const floorC = Math.max(0, nextChat - COLLAPSED_RAIL_REM);
    const totalFloor = floorP + floorC;
    if (totalFloor > 0) {
      const take = Math.min(remaining, totalFloor);
      nextPlayer -= take * (floorP / totalFloor);
      nextChat -= take * (floorC / totalFloor);
    }
  }
  return [roundRem(nextPlayer), roundRem(nextChat)];
};

/**
 * 在显示层按容器宽度约束两侧有效宽度，确保中间游戏区不小于 GAME_MIN_REM。
 * `containerWidthRem <= 0`（SSR、jsdom 首帧）时直接返回偏好宽度。
 */
export function resolveEffectiveWidths(
  state: RoomSidebarLayoutState,
  containerWidthRem: number,
  mounted: { player: boolean; chat: boolean }
): EffectiveSidebarWidths {
  const playerSpec = ROOM_SIDEBAR_SPECS.player;
  const chatSpec = ROOM_SIDEBAR_SPECS.chat;
  const rawPlayer = state.player.collapsed ? COLLAPSED_RAIL_REM : state.player.widthRem;
  const rawChat = state.chat.collapsed ? COLLAPSED_RAIL_REM : state.chat.widthRem;

  if (containerWidthRem <= 0) {
    return {
      playerRem: rawPlayer,
      chatRem: rawChat,
      maxPlayerRem: playerSpec.maxRem,
      maxChatRem: chatSpec.maxRem,
    };
  }

  const gaps = (mounted.player ? COLUMN_GAP_REM : 0) + (mounted.chat ? COLUMN_GAP_REM : 0);
  const available = Math.max(0, containerWidthRem - GAME_MIN_REM - gaps);
  const playerOpen = mounted.player && !state.player.collapsed;
  const chatOpen = mounted.chat && !state.chat.collapsed;

  let playerRem = rawPlayer;
  let chatRem = rawChat;
  if (playerOpen && chatOpen) {
    [playerRem, chatRem] = shrinkExpandedPair(playerRem, chatRem, available);
  } else if (playerOpen) {
    const other = mounted.chat ? COLLAPSED_RAIL_REM : 0;
    playerRem = roundRem(
      clamp(playerRem, playerSpec.minRem, Math.max(playerSpec.minRem, available - other))
    );
  } else if (chatOpen) {
    const other = mounted.player ? COLLAPSED_RAIL_REM : 0;
    chatRem = roundRem(
      clamp(chatRem, chatSpec.minRem, Math.max(chatSpec.minRem, available - other))
    );
  }

  const chatOccupied = mounted.chat ? chatRem : 0;
  const playerOccupied = mounted.player ? playerRem : 0;
  return {
    playerRem,
    chatRem,
    maxPlayerRem: roundRem(clamp(available - chatOccupied, playerSpec.minRem, playerSpec.maxRem)),
    maxChatRem: roundRem(clamp(available - playerOccupied, chatSpec.minRem, chatSpec.maxRem)),
  };
}

export interface DragSideParams {
  side: RoomSidebarSide;
  startCollapsed: boolean;
  /** 拖拽起点对应的有效展开宽度；收起时仍保留，用于展开或回退。 */
  startWidthRem: number;
  /** 当前帧是否处于收起态，用于跨阈值后的回拉迟滞防抖。 */
  currentlyCollapsed: boolean;
  /** 指针相对起点的水平位移（rem，向右为正）。 */
  deltaRem: number;
  maxRem: number;
}

export interface DragSideResult {
  widthRem: number;
  collapsed: boolean;
  /** 处于最小宽度与收起阈值之间：停在最小宽并轻微半透明预告。 */
  collapsingHint: boolean;
}

const stepDragFromCollapsed = (
  spec: RoomSidebarSpec,
  startWidthRem: number,
  currentlyCollapsed: boolean,
  rawRem: number,
  effectiveMax: number
): DragSideResult => {
  const reopenAt = COLLAPSED_RAIL_REM + REOPEN_DRAG_REM;
  if (currentlyCollapsed) {
    if (rawRem >= reopenAt) {
      return {
        widthRem: roundRem(clamp(Math.max(spec.minRem, rawRem), spec.minRem, effectiveMax)),
        collapsed: false,
        collapsingHint: false,
      };
    }
    return { widthRem: startWidthRem, collapsed: true, collapsingHint: false };
  }
  if (rawRem < reopenAt - DRAG_HYSTERESIS_REM) {
    return { widthRem: startWidthRem, collapsed: true, collapsingHint: false };
  }
  if (rawRem < spec.minRem) {
    return { widthRem: spec.minRem, collapsed: false, collapsingHint: true };
  }
  return {
    widthRem: roundRem(clamp(rawRem, spec.minRem, effectiveMax)),
    collapsed: false,
    collapsingHint: false,
  };
};

const stepDragFromExpanded = (
  spec: RoomSidebarSpec,
  startWidthRem: number,
  currentlyCollapsed: boolean,
  rawRem: number,
  effectiveMax: number
): DragSideResult => {
  if (currentlyCollapsed) {
    if (rawRem >= spec.collapseRem + DRAG_HYSTERESIS_REM) {
      return {
        widthRem: roundRem(clamp(Math.max(spec.minRem, rawRem), spec.minRem, effectiveMax)),
        collapsed: false,
        collapsingHint: rawRem < spec.minRem,
      };
    }
    return { widthRem: startWidthRem, collapsed: true, collapsingHint: false };
  }
  if (rawRem <= spec.collapseRem) {
    return { widthRem: startWidthRem, collapsed: true, collapsingHint: false };
  }
  if (rawRem < spec.minRem) {
    return { widthRem: spec.minRem, collapsed: false, collapsingHint: true };
  }
  return {
    widthRem: roundRem(clamp(rawRem, spec.minRem, effectiveMax)),
    collapsed: false,
    collapsingHint: false,
  };
};

/** 单步拖拽状态机：处理平滑调宽、最小宽阻力提示、跨阈值收起与防抖回弹。 */
export function stepDragSide({
  side,
  startCollapsed,
  startWidthRem,
  currentlyCollapsed,
  deltaRem,
  maxRem,
}: DragSideParams): DragSideResult {
  const spec = ROOM_SIDEBAR_SPECS[side];
  const effectiveMax = Math.max(spec.minRem, Math.min(spec.maxRem, maxRem));
  const inwardDelta = side === "player" ? deltaRem : -deltaRem;
  if (startCollapsed) {
    return stepDragFromCollapsed(
      spec,
      startWidthRem,
      currentlyCollapsed,
      COLLAPSED_RAIL_REM + inwardDelta,
      effectiveMax
    );
  }
  return stepDragFromExpanded(
    spec,
    startWidthRem,
    currentlyCollapsed,
    startWidthRem + inwardDelta,
    effectiveMax
  );
}

/** 键盘操作虚拟分界线：方向键步进（Shift 加速）、Enter/Space 切换、Home 收起、End 重置。 */
export function stepKeyboardSide(
  state: RoomSidebarLayoutState,
  side: RoomSidebarSide,
  key: string,
  shiftKey: boolean,
  maxRem: number
): RoomSidebarSlotLayout | null {
  const spec = ROOM_SIDEBAR_SPECS[side];
  const slot = state[side];
  const effectiveMax = Math.max(spec.minRem, Math.min(spec.maxRem, maxRem));
  const step = shiftKey ? 2 : 1;
  const growKey = side === "player" ? "ArrowRight" : "ArrowLeft";
  const shrinkKey = side === "player" ? "ArrowLeft" : "ArrowRight";

  if (key === "Enter" || key === " ") {
    return { widthRem: slot.widthRem, collapsed: !slot.collapsed };
  }
  if (key === "Home") {
    return { widthRem: slot.widthRem, collapsed: true };
  }
  if (key === "End") {
    return { widthRem: spec.defaultRem, collapsed: false };
  }
  if (key === growKey) {
    if (slot.collapsed) {
      return {
        widthRem: roundRem(clamp(slot.widthRem, spec.minRem, effectiveMax)),
        collapsed: false,
      };
    }
    return {
      widthRem: roundRem(clamp(slot.widthRem + step, spec.minRem, effectiveMax)),
      collapsed: false,
    };
  }
  if (key === shrinkKey) {
    if (slot.collapsed) return null;
    if (slot.widthRem - step < spec.minRem) {
      return { widthRem: slot.widthRem, collapsed: true };
    }
    return { widthRem: roundRem(slot.widthRem - step), collapsed: false };
  }
  return null;
}
