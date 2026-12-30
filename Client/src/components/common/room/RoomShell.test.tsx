import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageSquare, Users } from "lucide-react";
import { ChatPanel } from "@/components/common/ChatPanel";
import { roomEntrance, roomEntranceMs } from "@/lib/motion/NamedMoves";
import { SHELL_BACK_EVENT } from "@/hooks/UseShellBack";
import { stubMatchMedia } from "@/test/MatchMedia";
import { getRoomSidebarLayout, resetRoomSidebarLayout } from "./RoomPanelLayout";
import { ChatColumn, PlayerColumn, RoomShell } from "./RoomShell";

const shell = (withColumns: boolean) => (
  <RoomShell
    onLeave={() => {}}
    title="测试房间"
    roomId="1234"
    player={withColumns ? <PlayerColumn>玩家</PlayerColumn> : undefined}
    game={<p>游戏区</p>}
    chat={withColumns ? <ChatColumn>聊天</ChatColumn> : undefined}
  />
);

describe("RoomShell 进房编排", () => {
  // 帧由测试手动推进，模拟跨页过渡暂停渲染期间第一帧迟迟不来。
  let frames: FrameRequestCallback[] = [];
  const nextFrame = () =>
    act(() => frames.splice(0).forEach((callback) => callback(performance.now())));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      frames.push(callback)
    );
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("挂载后四栏按编排顺序标记，窗口从第一帧算起、过后撤掉", async () => {
    const { container } = render(shell(true));
    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveAttribute("data-room-entering");
    // 文档顺序即阅读顺序（顶栏→玩家栏→游戏区→聊天栏），与 CSS 延迟的生成顺序一致。
    const parts = [...root.querySelectorAll<HTMLElement>("[data-room-part]")].map(
      (node) => node.dataset.roomPart
    );
    expect(parts).toEqual([...roomEntrance.parts]);

    // 第一帧之前各栏动画都还没起播，窗口不能先走掉。
    await act(() => vi.advanceTimersByTime(roomEntranceMs * 2));
    expect(root).toHaveAttribute("data-room-entering");

    nextFrame();
    await act(() => vi.advanceTimersByTime(roomEntranceMs - 1));
    expect(root).toHaveAttribute("data-room-entering");
    await act(() => vi.advanceTimersByTime(1));
    expect(root).not.toHaveAttribute("data-room-entering");
  });

  it("窗口过后才出现的栏（断线重连后补上）直接出现，不重播编排", async () => {
    const { container, rerender } = render(shell(false));
    nextFrame();
    await act(() => vi.advanceTimersByTime(roomEntranceMs));

    rerender(shell(true));
    const root = container.firstElementChild as HTMLElement;
    expect(root).not.toHaveAttribute("data-room-entering");
    expect(root.querySelector("[data-room-part='player']")).toBeInTheDocument();
    expect(root.querySelector("[data-room-part='chat']")).toBeInTheDocument();
  });
});

describe("RoomShell 栏的挂载", () => {
  const chatDrawer = (openDrawer: string | null) => (
    <RoomShell
      onLeave={() => {}}
      title="测试房间"
      player={<PlayerColumn>玩家栏</PlayerColumn>}
      game={<p>游戏区</p>}
      chat={
        <ChatColumn>
          <ChatPanel messages={[]} onSendMessage={() => {}} />
        </ChatColumn>
      }
      openDrawer={openDrawer}
      drawers={[
        {
          key: "chat",
          icon: MessageSquare,
          label: "聊天",
          side: "right",
          title: "聊天",
          closeFrom: "xl",
          content: <ChatPanel messages={[]} onSendMessage={() => {}} />,
        },
      ]}
    />
  );
  afterEach(() => vi.unstubAllGlobals());

  it("宽屏只挂桌面栏，窄屏不挂桌面栏", () => {
    stubMatchMedia(true);
    const wide = render(chatDrawer(null));
    expect(screen.getByText("玩家栏")).toBeInTheDocument();
    expect(screen.getAllByRole("combobox", { name: "聊天消息" })).toHaveLength(1);
    wide.unmount();

    stubMatchMedia(false);
    render(chatDrawer(null));
    expect(screen.queryByText("玩家栏")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "聊天消息" })).not.toBeInTheDocument();
  });

  it("窄屏打开聊天抽屉时聊天只有一个实例", () => {
    stubMatchMedia(false);
    render(chatDrawer("chat"));
    // 抽屉是 modal，打开期间背后的内容对读屏不可达，所以连隐藏的也要算上
    expect(screen.getAllByRole("combobox", { name: "聊天消息", hidden: true })).toHaveLength(1);
  });

  it("视口越过断点时桌面栏随之挂上或卸下", () => {
    const media = stubMatchMedia(false);
    render(chatDrawer(null));
    expect(screen.queryByText("玩家栏")).not.toBeInTheDocument();
    act(() => media.crossBreakpoint(true));
    expect(screen.getByText("玩家栏")).toBeInTheDocument();
    act(() => media.crossBreakpoint(false));
    expect(screen.queryByText("玩家栏")).not.toBeInTheDocument();
  });

  it("草稿在关闭再打开抽屉、跨断点切换后都保留", async () => {
    const media = stubMatchMedia(false);
    const view = render(chatDrawer("chat"));
    fireEvent.change(screen.getByRole("combobox", { name: "聊天消息" }), {
      target: { value: "打了一半" },
    });
    view.rerender(chatDrawer(null));
    await waitFor(() =>
      expect(screen.queryByRole("combobox", { name: "聊天消息" })).not.toBeInTheDocument()
    );
    view.rerender(chatDrawer("chat"));
    expect(screen.getByRole("combobox", { name: "聊天消息" })).toHaveValue("打了一半");
    // 旋到宽屏：抽屉自动关闭，桌面栏接手，草稿还在
    view.rerender(chatDrawer(null));
    act(() => media.crossBreakpoint(true));
    expect(screen.getByRole("combobox", { name: "聊天消息" })).toHaveValue("打了一半");
  });
});

describe("RoomShell 抽屉入口的未读角标", () => {
  const shell = (badge: number | undefined, openDrawer: string | null = null) => (
    <RoomShell
      onLeave={() => {}}
      title="测试房间"
      game={<p>游戏区</p>}
      openDrawer={openDrawer}
      drawers={[
        {
          key: "players",
          icon: Users,
          label: "玩家列表",
          side: "left",
          title: "玩家",
          closeFrom: "md",
          content: <p>玩家</p>,
        },
        {
          key: "chat",
          icon: MessageSquare,
          label: "聊天",
          side: "right",
          title: "聊天",
          closeFrom: "xl",
          badge,
          content: <p>聊天内容</p>,
        },
      ]}
    />
  );
  beforeEach(() => stubMatchMedia(false));
  afterEach(() => vi.unstubAllGlobals());

  it("有未读时入口显示条数，可访问名不变，条数挂在描述上并礼貌播报", () => {
    render(shell(3));
    const toggle = screen.getByRole("button", { name: "聊天" });
    expect(toggle).toHaveAccessibleDescription("3 条未读");
    expect(within(toggle).getByText("3")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("status")).toHaveTextContent("聊天，3 条未读");
  });

  it("超过两位数写成 99+，读屏照读真实条数", () => {
    render(shell(120));
    const toggle = screen.getByRole("button", { name: "聊天" });
    expect(within(toggle).getByText("99+")).toBeInTheDocument();
    expect(toggle).toHaveAccessibleDescription("120 条未读");
  });

  it("没有未读时不显示角标，播报区留空", () => {
    render(shell(0));
    const toggle = screen.getByRole("button", { name: "聊天" });
    expect(toggle).not.toHaveAccessibleDescription();
    expect(toggle).toHaveTextContent("");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("没传角标的入口不挂播报区", () => {
    render(shell(undefined));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "玩家列表" })).not.toHaveAccessibleDescription();
  });
});

describe("RoomShell 系统返回键", () => {
  afterEach(() => vi.unstubAllGlobals());

  const pressBack = () => {
    const event = new CustomEvent(SHELL_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    return event;
  };

  it("壳的返回键先问一句，确认后才离开房间", async () => {
    stubMatchMedia(true);
    const onLeave = vi.fn();
    render(<RoomShell onLeave={onLeave} title="测试房间" game={<p>游戏区</p>} />);

    expect(pressBack().defaultPrevented).toBe(true);
    const dialog = await screen.findByRole("dialog", { name: "离开房间？" });
    expect(onLeave).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "离开" }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("选择留在房间时不离开", async () => {
    stubMatchMedia(true);
    const onLeave = vi.fn();
    render(<RoomShell onLeave={onLeave} title="测试房间" game={<p>游戏区</p>} />);
    pressBack();
    const dialog = await screen.findByRole("dialog", { name: "离开房间？" });
    fireEvent.click(within(dialog).getByRole("button", { name: "留在房间" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onLeave).not.toHaveBeenCalled();
  });

  it("指定 onBackLeave 时，顶栏离开走 onLeave，取消不调用，系统返回确认走 onBackLeave", async () => {
    stubMatchMedia(true);
    const onLeave = vi.fn();
    const onBackLeave = vi.fn();
    render(
      <RoomShell
        onLeave={onLeave}
        onBackLeave={onBackLeave}
        title="测试房间"
        game={<p>游戏区</p>}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "离开房间" }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onBackLeave).not.toHaveBeenCalled();

    pressBack();
    const cancelDialog = await screen.findByRole("dialog", { name: "离开房间？" });
    fireEvent.click(within(cancelDialog).getByRole("button", { name: "留在房间" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onBackLeave).not.toHaveBeenCalled();

    pressBack();
    const confirmDialog = await screen.findByRole("dialog", { name: "离开房间？" });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "离开" }));
    expect(onBackLeave).toHaveBeenCalledTimes(1);
    expect(onLeave).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("RoomShell 虚拟分界线拖拽与收起", () => {
  beforeEach(() => {
    resetRoomSidebarLayout();
    document.documentElement.style.fontSize = "19.2px";
  });
  afterEach(() => {
    resetRoomSidebarLayout();
    document.documentElement.style.fontSize = "";
    vi.unstubAllGlobals();
  });

  const resizableShell = (chatBadge?: number) => (
    <RoomShell
      onLeave={() => {}}
      title="测试房间"
      player={<PlayerColumn>玩家栏内容</PlayerColumn>}
      game={<p>游戏区</p>}
      chat={
        <ChatColumn>
          <ChatPanel messages={[]} onSendMessage={() => {}} />
        </ChatColumn>
      }
      drawers={[
        {
          key: "chat",
          icon: MessageSquare,
          label: "聊天",
          side: "right",
          title: "聊天",
          closeFrom: "xl",
          badge: chatBadge,
          content: <ChatPanel messages={[]} onSendMessage={() => {}} />,
        },
      ]}
    />
  );

  it("桌面端渲染左右两条虚拟分界线，窄屏与无栏位时不渲染", () => {
    stubMatchMedia(true);
    const wide = render(resizableShell());
    expect(screen.getByRole("separator", { name: "调整玩家栏宽度" })).toBeInTheDocument();
    expect(screen.getByRole("separator", { name: "调整聊天栏宽度" })).toBeInTheDocument();
    wide.unmount();

    const solo = render(<RoomShell onLeave={() => {}} title="单人房" game={<p>游戏区</p>} />);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    solo.unmount();

    stubMatchMedia(false);
    render(resizableShell());
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("拖拽调宽并落盘；拖过阈值自动收起为窄栏；点击恢复原宽度；双击重置默认", () => {
    stubMatchMedia(true);
    render(resizableShell());
    const playerHandle = screen.getByRole("separator", { name: "调整玩家栏宽度" });

    // 1rem = 19.2px，向右拖 4rem（+76.8px）-> 20rem
    fireEvent.pointerDown(playerHandle, { button: 0, clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(playerHandle, { clientX: 376.8, pointerId: 1 });
    fireEvent.pointerUp(playerHandle, { clientX: 376.8, pointerId: 1 });
    expect(getRoomSidebarLayout().player).toEqual({ widthRem: 20, collapsed: false });

    // 向左拖 10.5rem（-201.6px，20 -> 9.5 <= 10）-> 收起，并保留展开宽 20rem
    fireEvent.pointerDown(playerHandle, { button: 0, clientX: 300, pointerId: 2 });
    fireEvent.pointerMove(playerHandle, { clientX: 98.4, pointerId: 2 });
    fireEvent.pointerUp(playerHandle, { clientX: 98.4, pointerId: 2 });
    expect(getRoomSidebarLayout().player).toEqual({ widthRem: 20, collapsed: true });
    expect(screen.queryByText("玩家栏内容")).not.toBeInTheDocument();

    // 点击窄栏恢复原宽度 20rem
    fireEvent.click(screen.getByRole("button", { name: "展开玩家栏" }));
    expect(getRoomSidebarLayout().player).toEqual({ widthRem: 20, collapsed: false });
    expect(screen.getByText("玩家栏内容")).toBeInTheDocument();

    // 双击重置为默认 16rem
    fireEvent.doubleClick(playerHandle);
    expect(getRoomSidebarLayout().player).toEqual({ widthRem: 16, collapsed: false });
  });

  it("支持从收起态拖回展开、键盘调节及聊天收起时的未读角标与草稿保留", () => {
    stubMatchMedia(true);
    const view = render(resizableShell(0));
    fireEvent.change(screen.getByRole("combobox", { name: "聊天消息" }), {
      target: { value: "没发完的草稿" },
    });

    const chatHandle = screen.getByRole("separator", { name: "调整聊天栏宽度" });
    // Home 键收起聊天栏
    fireEvent.keyDown(chatHandle, { key: "Home" });
    expect(getRoomSidebarLayout().chat.collapsed).toBe(true);
    expect(screen.queryByRole("combobox", { name: "聊天消息" })).not.toBeInTheDocument();

    // 未读更新时在窄栏显示角标与读屏描述
    view.rerender(resizableShell(5));
    const expandChat = screen.getByRole("button", { name: "展开聊天栏" });
    expect(expandChat).toHaveAccessibleDescription("5 条未读");
    expect(within(expandChat).getByText("5")).toHaveAttribute("aria-hidden", "true");

    // 从收起态向左（向内）拖出 4rem（-76.8px）重新展开，草稿保留
    fireEvent.pointerDown(chatHandle, { button: 0, clientX: 1000, pointerId: 3 });
    fireEvent.pointerMove(chatHandle, { clientX: 923.2, pointerId: 3 });
    fireEvent.pointerUp(chatHandle, { clientX: 923.2, pointerId: 3 });
    expect(getRoomSidebarLayout().chat.collapsed).toBe(false);
    expect(screen.getByRole("combobox", { name: "聊天消息" })).toHaveValue("没发完的草稿");
  });
});
