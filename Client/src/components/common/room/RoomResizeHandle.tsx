import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/Utils";

const readRootFontSizePx = (): number => {
  if (typeof window === "undefined") return 19.2;
  const parsed = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 19.2;
};

/**
 * 三栏之间占据原 `md:gap-3`（0.75rem）间隙的虚拟分界线。
 * 静止态完全隐形，仅在悬停、聚焦或拖拽时显形一条淡灰圆头虚线；双击恢复默认宽度，支持方向键调整与收起。
 */
export function RoomResizeHandle({
  side,
  label,
  valueNow,
  valueMin,
  valueMax,
  valueText,
  collapsed,
  dragging,
  collapsingHint,
  disabled = false,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDoubleClick,
  onKeyDown,
}: {
  side: "left" | "right";
  label: string;
  valueNow: number;
  valueMin: number;
  valueMax: number;
  valueText: string;
  collapsed: boolean;
  dragging: boolean;
  collapsingHint: boolean;
  disabled?: boolean;
  onDragStart: () => void;
  onDragMove: (deltaRem: number) => void;
  onDragEnd: () => void;
  onDoubleClick: () => void;
  onKeyDown: (key: string, shiftKey: boolean) => boolean;
}) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    rootFontSizePx: number;
  } | null>(null);
  const savedStylesRef = useRef<{ cursor: string; userSelect: string } | null>(null);

  const restoreBodyStyles = () => {
    const saved = savedStylesRef.current;
    if (!saved) return;
    document.documentElement.style.cursor = saved.cursor;
    document.body.style.userSelect = saved.userSelect;
    savedStylesRef.current = null;
  };

  const finishDrag = (target?: HTMLElement, pointerId?: number) => {
    if (!dragRef.current) return;
    const activeId = pointerId ?? dragRef.current.pointerId;
    dragRef.current = null;
    restoreBodyStyles();
    if (target?.hasPointerCapture?.(activeId)) {
      target.releasePointerCapture(activeId);
    }
    onDragEnd();
  };

  useEffect(() => () => restoreBodyStyles(), []);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      rootFontSizePx: readRootFontSizePx(),
    };
    savedStylesRef.current = {
      cursor: document.documentElement.style.cursor,
      userSelect: document.body.style.userSelect,
    };
    document.documentElement.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    target.setPointerCapture?.(event.pointerId);
    onDragStart();
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const deltaRem = (event.clientX - active.startX) / active.rootFontSizePx;
    onDragMove(deltaRem);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    finishDrag(event.currentTarget, event.pointerId);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (onKeyDown(event.key, event.shiftKey)) event.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(valueNow * 10) / 10}
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      data-resize-side={side}
      data-collapsed={collapsed || undefined}
      data-dragging={dragging || undefined}
      data-collapsing={collapsingHint || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onDoubleClick={disabled ? undefined : onDoubleClick}
      onKeyDown={handleKeyDown}
      className={cn(
        "group relative z-panel flex w-3 shrink-0 touch-none select-none items-center justify-center rounded-sm py-4 focus-visible:-outline-offset-2",
        disabled ? "pointer-events-none" : "cursor-col-resize"
      )}
    >
      <svg
        aria-hidden="true"
        width={2}
        className={cn(
          "pointer-events-none h-full shrink-0 overflow-visible transition-all duration-(--motion-duration-quick) ease-(--motion-ease-out)",
          dragging
            ? collapsingHint
              ? "text-muted-foreground/15 opacity-100"
              : "text-muted-foreground/30 opacity-100"
            : disabled
              ? "text-muted-foreground/20 opacity-0"
              : "text-muted-foreground/20 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        )}
      >
        <line
          x1="1"
          y1="1"
          x2="1"
          y2="100%"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray="8 14"
        />
      </svg>
    </div>
  );
}
