import { useId, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { Hint } from "@/components/ui/Tooltip";
import { UnreadBadge } from "./RoomHeader";

/**
 * 桌面侧栏收起后的贴边窄边栏（`2.5rem` 宽）。
 * 保留与展开态相同的面板表面，点击主区域即可按原宽度展开；聊天收起时挂出同一枚未读角标与礼貌播报。
 */
export function CollapsedSidebarRail({
  side,
  icon: Icon,
  label,
  expandLabel,
  badge,
  onExpand,
  extraAction,
}: {
  side: "left" | "right";
  icon: LucideIcon;
  /** 竖排短标题（如「玩家」「聊天」）。 */
  label: string;
  /** 展开按钮的可访问名与悬停说明。 */
  expandLabel: string;
  /** 未读条数；传了数字（含 0）才挂角标与读屏播报区。 */
  badge?: number;
  onExpand: () => void;
  /** 可选底部辅助动作（如谁是卧底收起玩家栏后仍可展开发言历史）。 */
  extraAction?: ReactNode;
}) {
  const descriptionId = useId();
  const unread = badge ?? 0;
  const Arrow = side === "left" ? ChevronRight : ChevronLeft;
  const hintSide = side === "left" ? "right" : "left";

  return (
    <div className="flex h-full w-full flex-col items-center">
      <Hint label={expandLabel} side={hintSide}>
        <button
          type="button"
          onClick={onExpand}
          aria-label={expandLabel}
          aria-describedby={unread > 0 ? descriptionId : undefined}
          aria-expanded={false}
          className="flex min-h-0 w-full flex-1 cursor-pointer flex-col items-center gap-2.5 pt-3 pb-3 text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground focus-visible:-outline-offset-2"
        >
          <Arrow className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="relative inline-flex shrink-0 items-center justify-center">
            <Icon className="h-5 w-5" aria-hidden="true" />
            {badge === undefined ? null : (
              <UnreadBadge
                count={unread}
                ringClass="ring-panel"
                className="-right-2.5 -top-2"
              />
            )}
          </span>
          <span className="font-ui text-xs font-medium" style={{ writingMode: "vertical-rl" }}>
            {label}
          </span>
        </button>
      </Hint>
      {badge === undefined ? null : (
        <>
          {unread > 0 ? (
            <span id={descriptionId} className="sr-only">
              {unread} 条未读
            </span>
          ) : null}
          <span role="status" className="sr-only">
            {unread > 0 ? `${label}，${unread} 条未读` : ""}
          </span>
        </>
      )}
      {extraAction ? (
        <div className="flex w-full shrink-0 flex-col items-center gap-2 pb-2.5 pt-1">
          <span className="h-px w-6 bg-border" aria-hidden="true" />
          {extraAction}
        </div>
      ) : null}
    </div>
  );
}
