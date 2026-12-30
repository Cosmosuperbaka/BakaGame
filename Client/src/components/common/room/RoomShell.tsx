import {
  createRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { motion, useReducedMotion } from "framer-motion";
import { MessageSquare, Users, type LucideIcon } from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { PLAYER_COLUMN_WIDTH } from "@/components/common/PlayerListLayout";
import { ChatDraftContext, useChatDraftSource } from "@/hooks/UseChatDraft";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useShellBack } from "@/hooks/UseShellBack";
import { roomEntranceMs } from "@/lib/motion/NamedMoves";
import { duration, spring } from "@/lib/motion/Transitions";
import { cn } from "@/lib/Utils";
import { CollapsedSidebarRail } from "./CollapsedSidebarRail";
import { RoomDrawer } from "./RoomDrawer";
import { RoomHeader } from "./RoomHeader";
import "./RoomShell.css";
import {
  COLLAPSED_RAIL_WIDTH,
  ROOM_SIDEBAR_SPECS,
  formatRem,
  resolveEffectiveWidths,
  setRoomSidebarLayout,
  stepDragSide,
  stepKeyboardSide,
  useRoomSidebarLayout,
  type DragSideResult,
  type RoomSidebarLayoutState,
  type RoomSidebarSide,
} from "./RoomPanelLayout";
import { RoomResizeHandle } from "./RoomResizeHandle";
import {
  RoomSidebarContext,
  useRoomSidebarSlot,
  type RoomSidebarContextValue,
} from "./RoomSidebarContext";

/**
 * 移动端覆盖面板的声明。房间页只描述「有哪些面板」，
 * 顶栏入口按钮、抽屉本体与背板由 RoomShell 统一渲染，三个游戏的断点与交互因此保持一致。
 */
export interface RoomDrawerSpec {
  /** 与 openDrawer 对应的标识 */
  key: string;
  icon: LucideIcon;
  /** 顶栏入口按钮的可访问名 */
  label: string;
  side: "left" | "right";
  /** 面板标题，同时是读屏读到面板名称 */
  title: string;
  /** 该面板在此断点及以上常驻显示，覆盖面板自动隐藏 */
  closeFrom: "md" | "xl";
  /** 尺寸类；省略时左侧 `w-72`、右侧 `w-80` */
  className?: string;
  /** 入口按钮上的未读角标；传了数字（含 0）才挂读屏播报区，见 RoomHeader */
  badge?: number;
  content: ReactNode;
}

const columnTransition = (instant: boolean) =>
  instant ? { duration: duration.none } : { width: spring.settle };

/**
 * 左侧玩家栏的桌面外壳：可拖拽调宽、过窄自动收起为贴边窄栏，与游戏区、聊天栏同一套圆角与边框。
 * `data-room-part` 标记进房编排的一栏；自己拼玩家栏的页面（谁是卧底）在栏本体上写同一标记。
 */
export function PlayerColumn({
  width = PLAYER_COLUMN_WIDTH,
  className,
  children,
}: {
  width?: string;
  className?: string;
  children: ReactNode;
}) {
  const ctx = useContext(RoomSidebarContext);
  const slot = useRoomSidebarSlot("player");
  const reducedMotion = Boolean(useReducedMotion());
  const targetWidth = ctx ? (slot.collapsed ? COLLAPSED_RAIL_WIDTH : slot.width) : width;

  return (
    <motion.aside
      data-room-part="player"
      data-collapsed={slot.collapsed || undefined}
      data-collapsing={slot.collapsingHint || undefined}
      initial={false}
      animate={{ width: targetWidth }}
      transition={columnTransition(slot.dragging || reducedMotion)}
      className={cn(
        "hidden min-h-0 shrink-0 flex-col overflow-hidden rounded-md border bg-panel transition-opacity md:flex",
        slot.collapsingHint && "opacity-80",
        className
      )}
    >
      {slot.collapsed ? (
        <CollapsedSidebarRail
          side="left"
          icon={Users}
          label="玩家"
          expandLabel="展开玩家栏"
          onExpand={slot.expand}
        />
      ) : (
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          style={{ minWidth: slot.minWidth }}
        >
          {children}
        </div>
      )}
    </motion.aside>
  );
}

/** 右侧聊天栏的桌面外壳；`xl` 以下由覆盖面板承担，桌面端可拖拽调宽并收起为带未读角标的窄栏。 */
export function ChatColumn({ className, children }: { className?: string; children: ReactNode }) {
  const slot = useRoomSidebarSlot("chat");
  const reducedMotion = Boolean(useReducedMotion());

  return (
    <motion.aside
      data-room-part="chat"
      data-collapsed={slot.collapsed || undefined}
      data-collapsing={slot.collapsingHint || undefined}
      initial={false}
      animate={{ width: slot.collapsed ? COLLAPSED_RAIL_WIDTH : slot.width }}
      transition={columnTransition(slot.dragging || reducedMotion)}
      className={cn(
        "hidden min-h-0 shrink-0 flex-col overflow-hidden rounded-md border bg-panel transition-opacity xl:flex",
        slot.collapsingHint && "opacity-80",
        className
      )}
    >
      {slot.collapsed ? (
        <CollapsedSidebarRail
          side="right"
          icon={MessageSquare}
          label="聊天"
          expandLabel="展开聊天栏"
          badge={slot.badge}
          onExpand={slot.expand}
        />
      ) : (
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          style={{ minWidth: slot.minWidth }}
        >
          {children}
        </div>
      )}
    </motion.aside>
  );
}

interface DragSession {
  side: RoomSidebarSide;
  startCollapsed: boolean;
  startWidthRem: number;
  maxRem: number;
  current: DragSideResult;
}

const readContainerWidthRem = (element: HTMLElement): number => {
  const widthPx = element.getBoundingClientRect().width;
  if (widthPx <= 0) return 0;
  const rootFontSize = Number.parseFloat(
    window.getComputedStyle(document.documentElement).fontSize
  );
  const pxPerRem = Number.isFinite(rootFontSize) && rootFontSize > 0 ? rootFontSize : 19.2;
  return widthPx / pxPerRem;
};

/**
 * 三游戏共用的房间页骨架：固定 `h-14` 顶栏 + 三栏主体（玩家栏、游戏区、聊天栏）+ 覆盖面板。
 *
 * 主体宽度、断点、虚拟分界线拖拽与内边距只在这里维护；各游戏传入自己的栏内容与游戏区。
 * 玩家栏与聊天栏在断点以下折叠为覆盖面板。抽屉渲染在主体容器内（不用 Portal），所以视觉上顶栏不被遮挡；
 * 但它是 modal 面板，打开期间顶栏整片对读屏与指针都不可达，离场路径是「先关面板（关闭按钮 / 背板 / Esc）再点离开」。
 */
export function RoomShell({
  before,
  onLeave,
  onBackLeave,
  replay = false,
  title,
  roomId,
  roomTag,
  center,
  actions,
  connectionIssue,
  player,
  game,
  gameRef,
  chat,
  drawers = [],
  openDrawer = null,
  onDrawerChange,
  flush = false,
}: {
  /** 页面级不可见节点（Seo、audio 等），渲染在最外层容器里 */
  before?: ReactNode;
  onLeave: () => void;
  /** 确认系统返回离房时调用；省略时回落到 `onLeave`。 */
  onBackLeave?: () => void;
  /** 舞台上放的是回放而不是真的房间：离开就是退出回放，系统返回键照常往上一页走、不再问一句。 */
  replay?: boolean;
  title: string;
  roomId?: string;
  /** 接在房号后的房间类别标签，见 RoomHeader */
  roomTag?: string;
  /** 顶栏中间的徽章槽（局数、身份、视角） */
  center?: ReactNode;
  /** 顶栏右侧常驻操作（音量等），位于连接状态之后 */
  actions?: ReactNode;
  /** 断线提示文案；为空表示连接正常 */
  connectionIssue?: string | null;
  /** 左侧玩家栏（桌面），通常用 PlayerColumn */
  player?: ReactNode;
  /** 游戏区内容，由 RoomShell 套上统一的外框 */
  game: ReactNode;
  /** 游戏区外框的引用，供页面定位区内浮层（如揭词背板） */
  gameRef?: Ref<HTMLElement>;
  /** 右侧聊天栏（桌面），通常用 ChatColumn */
  chat?: ReactNode;
  drawers?: RoomDrawerSpec[];
  openDrawer?: string | null;
  onDrawerChange?: (key: string | null) => void;
  /** 游戏区不套框、贴着两边，顶栏写出标题：窄屏上放的内容自己就排成一页时用。 */
  flush?: boolean;
}) {
  const leaveRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // 桌面栏按断点决定挂不挂，而不是挂着再用样式藏起来：窄屏下聊天只在抽屉里有一份。
  // 断点要与 PlayerColumn、ChatColumn 的显示断点一致。
  const showPlayer = useMinWidth("md");
  const showChat = useMinWidth("xl");
  const hasPlayer = Boolean(showPlayer && player);
  const hasChat = Boolean(showChat && chat);

  // 草稿留在外壳：抽屉关闭、旋转屏幕、桌面聊天栏收起再展开，没发出去的文字不丢。
  const chatDraft = useChatDraftSource();
  const [triggerRefs] = useState(
    () => new Map<string, ReturnType<typeof createRef<HTMLButtonElement>>>()
  );
  for (const drawer of drawers) {
    if (!triggerRefs.has(drawer.key)) triggerRefs.set(drawer.key, createRef<HTMLButtonElement>());
  }
  const opened = drawers.find((drawer) => drawer.key === openDrawer) ?? null;
  const chatBadge = drawers.find((drawer) => drawer.key === "chat")?.badge;

  // 移动壳的系统返回键不直接离房：先问一句，误触返回不会把玩家带出对局。
  // 顶栏的离开按钮是明确的操作，照旧直接离开；网页端没有壳，浏览器后退不受影响。
  const [backLeaveOpen, setBackLeaveOpen] = useState(false);
  useShellBack(() => setBackLeaveOpen(true), !replay);

  // 进房编排只在房间页挂载后的一小段窗口里打开：窗口内挂载的栏依次就位（RoomShell.css 的 data-room-entering）；
  // 断线重连时房间页不重新挂载，之后补上的栏直接出现，不重播。
  // 窗口从挂载后的第一帧算起：跨页过渡会暂停渲染直到新页就绪，CSS 动画也是那一帧才起播，从挂载就计时会让窗口早于各栏动画收尾。
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => setEntering(false), roomEntranceMs);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);

  // 监听主体容器宽度，用于在显示层保底游戏区宽度并计算两侧最大可调范围。
  const [containerWidthRem, setContainerWidthRem] = useState(0);
  useEffect(() => {
    const node = bodyRef.current;
    if (!node) return;
    const update = () => setContainerWidthRem(readContainerWidthRem(node));
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const savedLayout = useRoomSidebarLayout();
  const [playerOverlayOpen, setPlayerOverlayOpen] = useState(false);
  const [dragSession, setDragSession] = useState<DragSession | null>(null);
  const dragRef = useRef<DragSession | null>(null);

  const displayState: RoomSidebarLayoutState = useMemo(
    () => ({
      player:
        dragSession?.side === "player"
          ? { widthRem: dragSession.current.widthRem, collapsed: dragSession.current.collapsed }
          : savedLayout.player,
      chat:
        dragSession?.side === "chat"
          ? { widthRem: dragSession.current.widthRem, collapsed: dragSession.current.collapsed }
          : savedLayout.chat,
    }),
    [dragSession, savedLayout]
  );

  const effective = useMemo(
    () =>
      resolveEffectiveWidths(displayState, containerWidthRem, { player: hasPlayer, chat: hasChat }),
    [displayState, containerWidthRem, hasPlayer, hasChat]
  );

  const startDrag = useCallback(
    (side: RoomSidebarSide) => {
      const startCollapsed = savedLayout[side].collapsed;
      const startWidthRem = startCollapsed
        ? savedLayout[side].widthRem
        : side === "player"
          ? effective.playerRem
          : effective.chatRem;
      const maxRem = side === "player" ? effective.maxPlayerRem : effective.maxChatRem;
      const session: DragSession = {
        side,
        startCollapsed,
        startWidthRem,
        maxRem,
        current: { widthRem: startWidthRem, collapsed: startCollapsed, collapsingHint: false },
      };
      dragRef.current = session;
      setDragSession(session);
    },
    [
      effective.chatRem,
      effective.maxChatRem,
      effective.maxPlayerRem,
      effective.playerRem,
      savedLayout,
    ]
  );

  const moveDrag = useCallback((side: RoomSidebarSide, deltaRem: number) => {
    const active = dragRef.current;
    if (!active || active.side !== side) return;
    const result = stepDragSide({
      side,
      startCollapsed: active.startCollapsed,
      startWidthRem: active.startWidthRem,
      currentlyCollapsed: active.current.collapsed,
      deltaRem,
      maxRem: active.maxRem,
    });
    if (
      result.widthRem === active.current.widthRem &&
      result.collapsed === active.current.collapsed &&
      result.collapsingHint === active.current.collapsingHint
    ) {
      return;
    }
    const next: DragSession = { ...active, current: result };
    dragRef.current = next;
    setDragSession(next);
  }, []);

  const endDrag = useCallback(
    (side: RoomSidebarSide) => {
      const active = dragRef.current;
      if (!active || active.side !== side) return;
      dragRef.current = null;
      setDragSession(null);
      if (
        active.current.widthRem !== active.startWidthRem ||
        active.current.collapsed !== active.startCollapsed
      ) {
        setRoomSidebarLayout({
          ...savedLayout,
          [side]: { widthRem: active.current.widthRem, collapsed: active.current.collapsed },
        });
      }
    },
    [savedLayout]
  );

  const resetSide = useCallback(
    (side: RoomSidebarSide) => {
      setRoomSidebarLayout({
        ...savedLayout,
        [side]: { widthRem: ROOM_SIDEBAR_SPECS[side].defaultRem, collapsed: false },
      });
    },
    [savedLayout]
  );

  const handleKeyResize = useCallback(
    (side: RoomSidebarSide, key: string, shiftKey: boolean): boolean => {
      const maxRem = side === "player" ? effective.maxPlayerRem : effective.maxChatRem;
      const nextSlot = stepKeyboardSide(savedLayout, side, key, shiftKey, maxRem);
      if (!nextSlot) return false;
      setRoomSidebarLayout({ ...savedLayout, [side]: nextSlot });
      return true;
    },
    [effective.maxChatRem, effective.maxPlayerRem, savedLayout]
  );

  const setCollapsed = useCallback(
    (side: RoomSidebarSide, collapsed: boolean) => {
      setRoomSidebarLayout({
        ...savedLayout,
        [side]: { ...savedLayout[side], collapsed },
      });
    },
    [savedLayout]
  );

  const sidebarContext = useMemo<RoomSidebarContextValue>(() => {
    const playerCollapsed = displayState.player.collapsed;
    const chatCollapsed = displayState.chat.collapsed;
    const playerExpandedWidth = formatRem(
      playerCollapsed
        ? Math.min(savedLayout.player.widthRem, effective.maxPlayerRem)
        : effective.playerRem
    );
    const chatExpandedWidth = formatRem(
      chatCollapsed ? Math.min(savedLayout.chat.widthRem, effective.maxChatRem) : effective.chatRem
    );
    return {
      player: {
        width: playerCollapsed ? COLLAPSED_RAIL_WIDTH : formatRem(effective.playerRem),
        expandedWidth: playerExpandedWidth,
        minWidth: formatRem(ROOM_SIDEBAR_SPECS.player.minRem),
        collapsed: playerCollapsed,
        dragging: dragSession?.side === "player",
        collapsingHint: dragSession?.side === "player" && dragSession.current.collapsingHint,
        expand: () => setCollapsed("player", false),
        collapse: () => setCollapsed("player", true),
      },
      chat: {
        width: chatCollapsed ? COLLAPSED_RAIL_WIDTH : formatRem(effective.chatRem),
        expandedWidth: chatExpandedWidth,
        minWidth: formatRem(ROOM_SIDEBAR_SPECS.chat.minRem),
        collapsed: chatCollapsed,
        dragging: dragSession?.side === "chat",
        collapsingHint: dragSession?.side === "chat" && dragSession.current.collapsingHint,
        expand: () => setCollapsed("chat", false),
        collapse: () => setCollapsed("chat", true),
        badge: chatBadge,
      },
      setPlayerOverlayOpen,
    };
  }, [
    chatBadge,
    displayState.chat.collapsed,
    displayState.player.collapsed,
    dragSession,
    effective.chatRem,
    effective.maxChatRem,
    effective.maxPlayerRem,
    effective.playerRem,
    savedLayout.chat.widthRem,
    savedLayout.player.widthRem,
    setCollapsed,
  ]);

  return (
    <ChatDraftContext.Provider value={chatDraft}>
      <RoomSidebarContext.Provider value={sidebarContext}>
        <div
          data-room-entering={entering || undefined}
          className="flex h-full min-h-0 flex-col overflow-hidden"
        >
          {before}
          <RoomHeader
            onLeave={onLeave}
            replay={replay}
            leaveRef={leaveRef}
            title={title}
            roomId={roomId}
            roomTag={roomTag}
            center={center}
            actions={actions}
            connectionIssue={connectionIssue}
            flush={flush}
            toggles={drawers.map((drawer) => ({
              key: drawer.key,
              triggerRef: triggerRefs.get(drawer.key),
              icon: drawer.icon,
              label: drawer.label,
              expanded: openDrawer === drawer.key,
              onClick: () => onDrawerChange?.(openDrawer === drawer.key ? null : drawer.key),
              hideFrom: drawer.closeFrom,
              badge: drawer.badge,
            }))}
          />

          <div
            ref={bodyRef}
            className={cn(
              "relative flex min-h-0 flex-1 overflow-hidden",
              !flush && "px-2 pb-2 md:px-3 md:pb-3"
            )}
          >
            <section className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
              {showPlayer ? player : null}
              {hasPlayer ? (
                <RoomResizeHandle
                  side="left"
                  label="调整玩家栏宽度"
                  valueNow={displayState.player.collapsed ? 0 : effective.playerRem}
                  valueMin={0}
                  valueMax={effective.maxPlayerRem}
                  valueText={
                    displayState.player.collapsed
                      ? "已收起"
                      : `${Math.round(effective.playerRem * 10) / 10} rem`
                  }
                  collapsed={displayState.player.collapsed}
                  dragging={dragSession?.side === "player"}
                  collapsingHint={
                    dragSession?.side === "player" && dragSession.current.collapsingHint
                  }
                  disabled={playerOverlayOpen}
                  onDragStart={() => startDrag("player")}
                  onDragMove={(delta) => moveDrag("player", delta)}
                  onDragEnd={() => endDrag("player")}
                  onDoubleClick={() => resetSide("player")}
                  onKeyDown={(key, shiftKey) => handleKeyResize("player", key, shiftKey)}
                />
              ) : null}
              {/* `isolate` 使游戏区内的浮层只在游戏区内部层级，不会越过玩家面板去盖住展开的发言历史面板。 */}
              <main
                ref={gameRef}
                data-room-part="game"
                className={cn(
                  "isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
                  !flush && "rounded-md border bg-panel"
                )}
              >
                {game}
              </main>
            </section>
            {hasChat ? (
              <RoomResizeHandle
                side="right"
                label="调整聊天栏宽度"
                valueNow={displayState.chat.collapsed ? 0 : effective.chatRem}
                valueMin={0}
                valueMax={effective.maxChatRem}
                valueText={
                  displayState.chat.collapsed
                    ? "已收起"
                    : `${Math.round(effective.chatRem * 10) / 10} rem`
                }
                collapsed={displayState.chat.collapsed}
                dragging={dragSession?.side === "chat"}
                collapsingHint={dragSession?.side === "chat" && dragSession.current.collapsingHint}
                onDragStart={() => startDrag("chat")}
                onDragMove={(delta) => moveDrag("chat", delta)}
                onDragEnd={() => endDrag("chat")}
                onDoubleClick={() => resetSide("chat")}
                onKeyDown={(key, shiftKey) => handleKeyResize("chat", key, shiftKey)}
              />
            ) : null}
            {showChat ? chat : null}

            {opened ? (
              <RoomDrawer
                key={opened.key}
                triggerRef={triggerRefs.get(opened.key)}
                fallbackFocusRef={leaveRef}
                open
                side={opened.side}
                title={opened.title}
                closeFrom={opened.closeFrom}
                className={opened.className}
                onOpenChange={(next) => {
                  if (!next) onDrawerChange?.(null);
                }}
              >
                {opened.content}
              </RoomDrawer>
            ) : null}
          </div>
        </div>
        <ConfirmDialog
          open={backLeaveOpen}
          onOpenChange={setBackLeaveOpen}
          title="离开房间？"
          description="离开后回到大厅。"
          cancelLabel="留在房间"
          confirmLabel="离开"
          onConfirm={() => {
            setBackLeaveOpen(false);
            (onBackLeave ?? onLeave)();
          }}
        />
      </RoomSidebarContext.Provider>
    </ChatDraftContext.Provider>
  );
}
