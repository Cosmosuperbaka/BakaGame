import { createContext, useContext, useEffect } from "react";
import { PLAYER_COLUMN_WIDTH } from "@/components/common/PlayerListLayout";
import {
  CHAT_COLUMN_WIDTH,
  ROOM_SIDEBAR_SPECS,
  formatRem,
  type RoomSidebarSide,
} from "./RoomPanelLayout";

export interface RoomSidebarSlotState {
  /** 当前展示宽度（收起时为窄栏宽，展开时为受视口约束后的有效宽）。 */
  width: string;
  /** 展开时的宽度字符串（供谁是卧底发言历史首列与分界线对齐）。 */
  expandedWidth: string;
  /** 该栏正常显示的最小宽度（防止展开过渡期间内部内容被压坏）。 */
  minWidth: string;
  collapsed: boolean;
  dragging: boolean;
  /** 拖入最小宽与收起阈值之间时的阻力预告态。 */
  collapsingHint: boolean;
  expand: () => void;
  collapse: () => void;
  /** 聊天栏未读条数（仅 chat 槽使用；传了数字才挂角标与播报区）。 */
  badge?: number;
}

export interface RoomSidebarContextValue {
  player: RoomSidebarSlotState;
  chat: RoomSidebarSlotState;
  /** 通知外壳玩家栏是否处于覆盖展开态（如谁是卧底发言历史），期间禁用左侧拖拽手柄。 */
  setPlayerOverlayOpen: (open: boolean) => void;
}

const noop = () => {};

const DEFAULT_SLOTS: Record<RoomSidebarSide, RoomSidebarSlotState> = {
  player: {
    width: PLAYER_COLUMN_WIDTH,
    expandedWidth: PLAYER_COLUMN_WIDTH,
    minWidth: formatRem(ROOM_SIDEBAR_SPECS.player.minRem),
    collapsed: false,
    dragging: false,
    collapsingHint: false,
    expand: noop,
    collapse: noop,
  },
  chat: {
    width: CHAT_COLUMN_WIDTH,
    expandedWidth: CHAT_COLUMN_WIDTH,
    minWidth: formatRem(ROOM_SIDEBAR_SPECS.chat.minRem),
    collapsed: false,
    dragging: false,
    collapsingHint: false,
    expand: noop,
    collapse: noop,
  },
};

export const RoomSidebarContext = createContext<RoomSidebarContextValue | null>(null);

/** 读取某一侧栏位状态；脱离 RoomShell 单独渲染时回退到默认静态值。 */
export function useRoomSidebarSlot(side: RoomSidebarSide): RoomSidebarSlotState {
  const ctx = useContext(RoomSidebarContext);
  return ctx ? ctx[side] : DEFAULT_SLOTS[side];
}

/** 玩家栏覆盖展开（谁是卧底发言历史）时通知外壳禁用左侧拖拽分界线。 */
export function useRoomSidebarOverlay(open: boolean): void {
  const ctx = useContext(RoomSidebarContext);
  const setPlayerOverlayOpen = ctx?.setPlayerOverlayOpen;
  useEffect(() => {
    if (!setPlayerOverlayOpen) return;
    setPlayerOverlayOpen(open);
    return () => setPlayerOverlayOpen(false);
  }, [setPlayerOverlayOpen, open]);
}
