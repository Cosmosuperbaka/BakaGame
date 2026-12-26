import { afterEach, describe, expect, it } from "vitest";
import {
  COLLAPSED_RAIL_REM,
  DEFAULT_ROOM_SIDEBAR_LAYOUT,
  ROOM_SIDEBAR_LAYOUT_KEY,
  ROOM_SIDEBAR_SPECS,
  formatRem,
  getRoomSidebarLayout,
  resetRoomSidebarLayout,
  resolveEffectiveWidths,
  setRoomSidebarLayout,
  stepDragSide,
  stepKeyboardSide,
} from "./RoomPanelLayout";

describe("RoomPanelLayout 持久化与校验", () => {
  afterEach(() => {
    resetRoomSidebarLayout();
  });

  it("默认返回两侧展开的基准宽度，且格式化去掉尾随零", () => {
    expect(getRoomSidebarLayout()).toEqual(DEFAULT_ROOM_SIDEBAR_LAYOUT);
    expect(formatRem(16)).toBe("16rem");
    expect(formatRem(14.25)).toBe("14.25rem");
    expect(formatRem(12.5)).toBe("12.5rem");
  });

  it("写入时按范围夹紧并持久化到 localStorage", () => {
    setRoomSidebarLayout({
      player: { widthRem: 99, collapsed: false },
      chat: { widthRem: 2, collapsed: true },
    });
    expect(getRoomSidebarLayout()).toEqual({
      player: { widthRem: ROOM_SIDEBAR_SPECS.player.maxRem, collapsed: false },
      chat: { widthRem: ROOM_SIDEBAR_SPECS.chat.minRem, collapsed: true },
    });
    expect(JSON.parse(window.localStorage.getItem(ROOM_SIDEBAR_LAYOUT_KEY)!)).toEqual({
      player: { widthRem: 26, collapsed: false },
      chat: { widthRem: 14, collapsed: true },
    });
  });

  it("存储内容损坏或越界时清除键并回退默认值", () => {
    for (const bad of [
      "{not-json",
      JSON.stringify({ player: { widthRem: 16, collapsed: false } }),
      JSON.stringify({
        player: { widthRem: 999, collapsed: false },
        chat: { widthRem: 20, collapsed: false },
      }),
      JSON.stringify({
        player: { widthRem: "16", collapsed: false },
        chat: { widthRem: 20, collapsed: false },
      }),
    ]) {
      resetRoomSidebarLayout();
      window.localStorage.setItem(ROOM_SIDEBAR_LAYOUT_KEY, bad);
      expect(getRoomSidebarLayout()).toEqual(DEFAULT_ROOM_SIDEBAR_LAYOUT);
      expect(window.localStorage.getItem(ROOM_SIDEBAR_LAYOUT_KEY)).toBeNull();
    }
  });
});

describe("resolveEffectiveWidths", () => {
  it("容器宽度未知时直接返回偏好宽度与理论上限", () => {
    const state = {
      player: { widthRem: 18, collapsed: false },
      chat: { widthRem: 22, collapsed: true },
    };
    expect(resolveEffectiveWidths(state, 0, { player: true, chat: true })).toEqual({
      playerRem: 18,
      chatRem: COLLAPSED_RAIL_REM,
      maxPlayerRem: ROOM_SIDEBAR_SPECS.player.maxRem,
      maxChatRem: ROOM_SIDEBAR_SPECS.chat.maxRem,
    });
  });

  it("宽屏下保持双方偏好宽度并限制单侧上限以保底游戏区", () => {
    const state = {
      player: { widthRem: 16, collapsed: false },
      chat: { widthRem: 20, collapsed: false },
    };
    // 73.5rem 主体 - 20rem 游戏保底 - 1.5rem 间隙 = 52rem 可分
    const res = resolveEffectiveWidths(state, 73.5, { player: true, chat: true });
    expect(res.playerRem).toBe(16);
    expect(res.chatRem).toBe(20);
    expect(res.maxPlayerRem).toBe(26);
    expect(res.maxChatRem).toBe(30);
  });

  it("视口变窄时仅在显示层按比例压缩两侧，保底中间游戏区 20rem", () => {
    const state = {
      player: { widthRem: 26, collapsed: false },
      chat: { widthRem: 30, collapsed: false },
    };
    // 60 - 20 - 1.5 = 38.5rem 可分
    const res = resolveEffectiveWidths(state, 60, { player: true, chat: true });
    expect(res.playerRem + res.chatRem).toBeLessThanOrEqual(38.5);
    expect(res.playerRem).toBeGreaterThanOrEqual(ROOM_SIDEBAR_SPECS.player.minRem);
    expect(res.chatRem).toBeGreaterThanOrEqual(ROOM_SIDEBAR_SPECS.chat.minRem);
  });

  it("只有左侧挂载时只扣一次间隙并忽略未挂载的聊天栏", () => {
    const state = {
      player: { widthRem: 24, collapsed: false },
      chat: { widthRem: 25, collapsed: false },
    };
    // 40 - 20 - 0.75 = 19.25rem 可分
    const res = resolveEffectiveWidths(state, 40, { player: true, chat: false });
    expect(res.playerRem).toBe(19.25);
    expect(res.maxPlayerRem).toBe(19.25);
  });

  it("一侧收起时将多余空间释放给另一侧", () => {
    const state = {
      player: { widthRem: 26, collapsed: false },
      chat: { widthRem: 20, collapsed: true },
    };
    // 55 - 20 - 1.5 - 2.5 = 31rem 可分，player 可拉满 26rem
    const res = resolveEffectiveWidths(state, 55, { player: true, chat: true });
    expect(res.playerRem).toBe(26);
    expect(res.chatRem).toBe(COLLAPSED_RAIL_REM);
    expect(res.maxPlayerRem).toBe(26);
  });
});

describe("stepDragSide 拖拽状态机与迟滞", () => {
  it("展开态正常调宽按方向换算并受上下限约束", () => {
    expect(
      stepDragSide({
        side: "player",
        startCollapsed: false,
        startWidthRem: 16,
        currentlyCollapsed: false,
        deltaRem: 4,
        maxRem: 26,
      })
    ).toEqual({ widthRem: 20, collapsed: false, collapsingHint: false });

    expect(
      stepDragSide({
        side: "chat",
        startCollapsed: false,
        startWidthRem: 20,
        currentlyCollapsed: false,
        deltaRem: -5,
        maxRem: 24,
      })
    ).toEqual({ widthRem: 24, collapsed: false, collapsingHint: false });
  });

  it("低于最小宽但高于收起阈值时停在最小宽并给出预告态", () => {
    expect(
      stepDragSide({
        side: "player",
        startCollapsed: false,
        startWidthRem: 16,
        currentlyCollapsed: false,
        deltaRem: -6, // raw = 10rem，在 (8.5, 12) 之间
        maxRem: 26,
      })
    ).toEqual({ widthRem: 12, collapsed: false, collapsingHint: true });
  });

  it("越过收起阈值自动收起并保留原展开宽，回拉需超过迟滞距离才弹回", () => {
    // 16 - 7.5 = 8.5 -> 收起
    expect(
      stepDragSide({
        side: "player",
        startCollapsed: false,
        startWidthRem: 16,
        currentlyCollapsed: false,
        deltaRem: -7.5,
        maxRem: 26,
      })
    ).toEqual({ widthRem: 16, collapsed: true, collapsingHint: false });

    // raw = 9.0 < 8.5 + 0.75 -> 仍收起防抖
    expect(
      stepDragSide({
        side: "player",
        startCollapsed: false,
        startWidthRem: 16,
        currentlyCollapsed: true,
        deltaRem: -7,
        maxRem: 26,
      })
    ).toEqual({ widthRem: 16, collapsed: true, collapsingHint: false });

    // raw = 9.5 >= 9.25 -> 弹回展开（仍处预告区间）
    expect(
      stepDragSide({
        side: "player",
        startCollapsed: false,
        startWidthRem: 16,
        currentlyCollapsed: true,
        deltaRem: -6.5,
        maxRem: 26,
      })
    ).toEqual({ widthRem: 12, collapsed: false, collapsingHint: true });
  });

  it("收起态向内拖出足够距离后展开，往回拉过迟滞重新收起", () => {
    // 聊天栏向左（负向）拖出 2rem -> raw = 4.5 < 5.5，维持收起
    expect(
      stepDragSide({
        side: "chat",
        startCollapsed: true,
        startWidthRem: 19,
        currentlyCollapsed: true,
        deltaRem: -2,
        maxRem: 30,
      })
    ).toEqual({ widthRem: 19, collapsed: true, collapsingHint: false });

    // 拖出 3rem -> raw = 5.5 >= 5.5，展开到最小宽 14rem
    expect(
      stepDragSide({
        side: "chat",
        startCollapsed: true,
        startWidthRem: 19,
        currentlyCollapsed: true,
        deltaRem: -3,
        maxRem: 30,
      })
    ).toEqual({ widthRem: 14, collapsed: false, collapsingHint: false });

    // 已展开后拖回 2.5rem -> raw = 5.0 >= 4.75，留在最小宽预告
    expect(
      stepDragSide({
        side: "chat",
        startCollapsed: true,
        startWidthRem: 19,
        currentlyCollapsed: false,
        deltaRem: -2.5,
        maxRem: 30,
      })
    ).toEqual({ widthRem: 14, collapsed: false, collapsingHint: true });

    // 拖回 2rem -> raw = 4.5 < 4.75，重新收起
    expect(
      stepDragSide({
        side: "chat",
        startCollapsed: true,
        startWidthRem: 19,
        currentlyCollapsed: false,
        deltaRem: -2,
        maxRem: 30,
      })
    ).toEqual({ widthRem: 19, collapsed: true, collapsingHint: false });
  });
});

describe("stepKeyboardSide 键盘调节", () => {
  it("支持方向键步进、Shift 加速、越过下限收起、收起态展开及快捷键", () => {
    const base = DEFAULT_ROOM_SIDEBAR_LAYOUT;
    expect(stepKeyboardSide(base, "player", "ArrowRight", false, 26)).toEqual({
      widthRem: 17,
      collapsed: false,
    });
    expect(stepKeyboardSide(base, "player", "ArrowRight", true, 26)).toEqual({
      widthRem: 18,
      collapsed: false,
    });
    expect(
      stepKeyboardSide(
        { ...base, player: { widthRem: 12, collapsed: false } },
        "player",
        "ArrowLeft",
        false,
        26
      )
    ).toEqual({ widthRem: 12, collapsed: true });
    expect(
      stepKeyboardSide(
        { ...base, player: { widthRem: 18, collapsed: true } },
        "player",
        "ArrowRight",
        false,
        26
      )
    ).toEqual({ widthRem: 18, collapsed: false });
    expect(stepKeyboardSide(base, "chat", "Home", false, 30)).toEqual({
      widthRem: 20,
      collapsed: true,
    });
    expect(
      stepKeyboardSide(
        { ...base, chat: { widthRem: 26, collapsed: true } },
        "chat",
        "End",
        false,
        30
      )
    ).toEqual({ widthRem: 20, collapsed: false });
    expect(stepKeyboardSide(base, "chat", "Enter", false, 30)).toEqual({
      widthRem: 20,
      collapsed: true,
    });
    expect(stepKeyboardSide(base, "chat", "a", false, 30)).toBeNull();
  });
});
