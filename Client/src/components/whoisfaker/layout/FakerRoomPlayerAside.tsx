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
import { iconTappable } from "@/lib/motion/Feedback";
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

function HistoryEdgeToggle({
  historyOpen,
  panelId,
  toggleRef,
  onToggleHistory,
  reducedMotion,
}: Pick<FakerRoomPlayerAsideProps, "historyOpen" | "panelId" | "toggleRef" | "onToggleHistory"> & {
  reducedMotion: boolean;
}) {
  return (
    <motion.div
      className="absolute -right-4 top-1/2 z-dropdown -translate-y-1/2"
      initial={false}
      animate={{ x: historyOpen ? "-1.5rem" : 0 }}
      transition={reducedMotion ? { duration: duration.none } : spring.settle}
    >
      <motion.button
        ref={toggleRef}
        type="button"
        aria-label={historyOpen ? "收起发言历史" : "展开发言历史"}
        aria-expanded={historyOpen}
        aria-controls={panelId}
        onClick={onToggleHistory}
        {...iconTappable}
        className="flex h-8 w-8 items-center justify-center floating-surface text-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        {/* 箭头指向面板将要移动的方向：收起时向右展开，展开时向左收回 */}
        {historyOpen ? (
          <ChevronLeft className="h-4 w-4" />
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
      </motion.button>
    </motion.div>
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

  // 收起态窄栏与展开态骑缝按钮之间切换时，把焦点接回新的历史切换按钮，避免落到页面根。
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
          "absolute inset-y-0 left-0 z-drawer hidden flex-col rounded-md border bg-panel shadow-2xs transition-opacity after:pointer-events-none after:absolute after:-inset-px after:rounded-[inherit] after:opacity-0 after:shadow-lg after:transition-opacity after:duration-(--motion-duration-base) data-[history-open=true]:after:opacity-100 md:flex",
          !historyOpen && slot.collapsingHint && "opacity-80"
        )}
        style={{ "--player-column-width": slot.expandedWidth } as CSSProperties}
        initial={false}
        animate={{ width: targetWidth }}
        transition={widthTransition}
        onAnimationComplete={onSettled}
      >
        {/* 展开/收起按钮：仅在游戏开始且未收起成窄栏时骑缝显示。 */}
        {historyAvailable && !showRail ? (
          <HistoryEdgeToggle
            historyOpen={historyOpen}
            panelId={panelId}
            toggleRef={toggleRef}
            onToggleHistory={onToggleHistory}
            reducedMotion={reducedMotion}
          />
        ) : null}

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
          <div
            className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-md"
            style={{ minWidth: historyOpen ? undefined : slot.minWidth }}
          >
            {list}
          </div>
        )}
      </motion.aside>
    </>
  );
}
