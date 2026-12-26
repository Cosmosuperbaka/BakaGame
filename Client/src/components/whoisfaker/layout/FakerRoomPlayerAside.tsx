import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ChevronLeft, ChevronRight, History, Users } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import { CollapsedSidebarRail } from "@/components/common/room/CollapsedSidebarRail";
import { COLLAPSED_RAIL_WIDTH } from "@/components/common/room/RoomPanelLayout";
import {
  useRoomSidebarOverlay,
  useRoomSidebarSlot,
} from "@/components/common/room/RoomSidebarContext";
import { Hint } from "@/components/ui/Tooltip";
import { headerTappable } from "@/lib/motion/Feedback";
import { duration, spring } from "@/lib/motion/Transitions";
import { cn } from "@/lib/Utils";

interface FakerRoomPlayerAsideProps {
  historyAvailable: boolean;
  historyOpen: boolean;
  onToggleHistory: () => void;
  /** 侧栏自身的 id：展开按钮用 aria-controls 指向它 */
  panelId: string;
  toggleRef: RefObject<HTMLButtonElement | null>;
  /** 宽度动画结束：收起时据此才不再带着发言列渲染 */
  onSettled: () => void;
  list: ReactNode;
}

/** 玩家栏底部的发言历史操作条：不占用分界线热区，与右侧聊天输入区及收起窄栏底部的历史按钮同高对齐。 */
function HistoryFooterToggle({
  historyOpen,
  panelId,
  toggleRef,
  expandedWidth,
  onToggleHistory,
}: Pick<FakerRoomPlayerAsideProps, "historyOpen" | "panelId" | "toggleRef" | "onToggleHistory"> & {
  expandedWidth: string;
}) {
  return (
    <div className="shrink-0 border-t p-1.5">
      <motion.button
        ref={toggleRef}
        type="button"
        aria-label={historyOpen ? "收起发言历史" : "展开发言历史"}
        aria-expanded={historyOpen}
        aria-controls={panelId}
        onClick={onToggleHistory}
        {...headerTappable}
        style={historyOpen ? { maxWidth: expandedWidth } : undefined}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 font-ui text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground focus-visible:-outline-offset-2",
          historyOpen ? "justify-start" : "justify-between"
        )}
      >
        {historyOpen ? (
          <>
            <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">收起发言历史</span>
          </>
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-1.5">
              <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">发言历史</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </>
        )}
      </motion.button>
    </div>
  );
}

function CollapsedPlayerAsideRail({
  historyAvailable,
  historyOpen,
  panelId,
  toggleRef,
  onToggleHistory,
  onExpand,
}: Pick<
  FakerRoomPlayerAsideProps,
  "historyAvailable" | "historyOpen" | "panelId" | "toggleRef" | "onToggleHistory"
> & {
  onExpand: () => void;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-md">
      <CollapsedSidebarRail
        side="left"
        icon={Users}
        label="玩家"
        expandLabel="展开玩家栏"
        onExpand={onExpand}
        extraAction={
          historyAvailable ? (
            <Hint label="展开发言历史" side="right">
              <button
                ref={toggleRef}
                type="button"
                aria-label="展开发言历史"
                aria-expanded={historyOpen}
                aria-controls={panelId}
                onClick={onToggleHistory}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:-outline-offset-2"
              >
                <History className="h-4 w-4" aria-hidden="true" />
              </button>
            </Hint>
          ) : undefined
        }
      />
    </div>
  );
}

/** 桌面玩家栏：可拖拽调宽/收起，与发言历史向右扩张抽屉共用同一块面板。 */
export function FakerRoomPlayerAside({
  historyAvailable,
  historyOpen,
  onToggleHistory,
  panelId,
  toggleRef,
  onSettled,
  list,
}: FakerRoomPlayerAsideProps) {
  const slot = useRoomSidebarSlot("player");
  const reducedMotion = Boolean(useReducedMotion());
  useRoomSidebarOverlay(historyOpen);

  const showRail = slot.collapsed && !historyOpen;
  const placeholderWidth = slot.collapsed ? COLLAPSED_RAIL_WIDTH : slot.width;
  const targetWidth = historyOpen ? "100%" : placeholderWidth;
  const instant = slot.dragging || reducedMotion;
  const widthTransition =
    !historyOpen && instant ? { duration: duration.none } : { width: spring.settle };

  // 收起态窄栏与展开态底栏按钮之间切换时，把焦点接回新的历史切换按钮，避免落到页面根。
  const prevShowRailRef = useRef(showRail);
  useEffect(() => {
    const prev = prevShowRailRef.current;
    prevShowRailRef.current = showRail;
    if (prev === showRail) return;
    if (historyOpen || document.activeElement === document.body) {
      toggleRef.current?.focus({ preventScroll: true });
    }
  }, [historyOpen, showRail, toggleRef]);

  return (
    <>
      {/* 布局占位：跟随玩家栏常规宽或收起窄栏宽，但展开历史覆盖时保持不动，游戏区不跟着收缩 */}
      <motion.div
        className="hidden shrink-0 md:block"
        initial={false}
        animate={{ width: placeholderWidth }}
        transition={instant ? { duration: duration.none } : { width: spring.settle }}
        aria-hidden="true"
      />

      {/* 玩家栏（桌面）。展开时向右扩张覆盖游戏区。
        宽度必须真实重排（列表要按新宽度排版），是补间布局属性的例外；
        浮起的重阴影放在伪元素上只淡入淡出，不逐帧重算阴影。 */}
      <motion.aside
        id={panelId}
        data-room-part="player"
        data-history-open={historyOpen}
        data-collapsed={showRail || undefined}
        data-collapsing={slot.collapsingHint || undefined}
        className={cn(
          "absolute inset-y-0 left-0 z-drawer hidden flex-col overflow-hidden rounded-md border bg-panel shadow-2xs transition-opacity after:pointer-events-none after:absolute after:-inset-px after:rounded-[inherit] after:opacity-0 after:shadow-lg after:transition-opacity after:duration-(--motion-duration-base) data-[history-open=true]:after:opacity-100 md:flex",
          !historyOpen && slot.collapsingHint && "opacity-80"
        )}
        style={{ "--player-column-width": slot.expandedWidth } as CSSProperties}
        initial={false}
        animate={{ width: targetWidth }}
        transition={widthTransition}
        onAnimationComplete={onSettled}
      >
        {showRail ? (
          <CollapsedPlayerAsideRail
            historyAvailable={historyAvailable}
            historyOpen={historyOpen}
            panelId={panelId}
            toggleRef={toggleRef}
            onToggleHistory={onToggleHistory}
            onExpand={slot.expand}
          />
        ) : (
          <>
            <div
              className="min-h-0 min-w-0 flex-1 overflow-hidden"
              style={{ minWidth: historyOpen ? undefined : slot.minWidth }}
            >
              {list}
            </div>
            {historyAvailable ? (
              <HistoryFooterToggle
                historyOpen={historyOpen}
                panelId={panelId}
                toggleRef={toggleRef}
                expandedWidth={slot.expandedWidth}
                onToggleHistory={onToggleHistory}
              />
            ) : null}
          </>
        )}
      </motion.aside>
    </>
  );
}
