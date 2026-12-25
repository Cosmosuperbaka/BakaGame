import { Fragment } from "react";
import {
  DoorOpen,
  LayoutDashboard,
  Library,
  Megaphone,
  MessageSquare,
  ScrollText,
  ShieldAlert,
  Swords,
  ToggleRight,
  Trophy,
  Users,
  type LucideIcon,
} from "lucide-react";
import { TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { useCachedQuery } from "@/hooks/UseAdminQuery";
import { useActiveTabIntoView, useScrollFade } from "@/hooks/UseScrollFade";
import { formatNumber } from "@/lib/AdminFormat";
import { adminQueries, prefetchAdminTab, type AdminTab } from "@/lib/AdminQueries";
import { cn } from "@/lib/Utils";

const NAV: Array<{
  group?: string;
  items: Array<{ value: AdminTab; label: string; icon: LucideIcon }>;
}> = [
  { items: [{ value: "overview", label: "概览", icon: LayoutDashboard }] },
  {
    group: "玩家",
    items: [
      { value: "rooms", label: "房间", icon: DoorOpen },
      { value: "games", label: "对局", icon: Swords },
      { value: "tournaments", label: "赛事", icon: Trophy },
      { value: "users", label: "用户", icon: Users },
    ],
  },
  {
    group: "待处理",
    items: [
      { value: "feedback", label: "反馈", icon: MessageSquare },
      { value: "anticheat", label: "反作弊", icon: ShieldAlert },
    ],
  },
  {
    group: "站点",
    items: [
      { value: "statusEvents", label: "状态公告", icon: Megaphone },
      { value: "runtime", label: "功能开关", icon: ToggleRight },
      { value: "bangumi", label: "番剧数据", icon: Library },
      { value: "audit", label: "操作记录", icon: ScrollText },
    ],
  },
];

/**
 * 后台导航：宽屏是左侧竖排、按用途分组；窄屏同一份标签横排成一条，放不下时横滑，分组名收起。
 * 待处理数取自概览那一份缓存，概览还没读到时不显示，不为它单独请求。
 */
export function AdminNav({ current, vertical }: { current: AdminTab; vertical: boolean }) {
  // 右缘淡出读得出后面还有标签；直链进来时当前标签挪进可见范围。
  const [scroller, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  useActiveTabIntoView(scroller, current);
  const overview = useCachedQuery(adminQueries.overview());
  const waiting: Partial<Record<AdminTab, number>> = {
    feedback: overview?.feedback.open,
    anticheat: overview?.antiCheatOpen,
  };
  return (
    <div ref={scrollerRef} className="scrollbar-hidden scroll-fade-x">
      <TabsList
        aria-label="管理后台"
        indicator={vertical ? "tint" : "underline"}
        className={cn("min-w-full", vertical && "flex-col gap-0.5")}
      >
        {NAV.map(({ group, items }) => (
          <Fragment key={group ?? "home"}>
            {group && vertical ? (
              <span aria-hidden="true" className="px-3 pb-1 pt-4 text-2xs">
                {group}
              </span>
            ) : null}
            {items.map(({ value, label, icon: Icon }) => {
              const prefetch = () => {
                if (value !== current) void prefetchAdminTab(value);
              };
              const count = waiting[value];
              return (
                <TabsTrigger
                  key={value}
                  value={value}
                  onPointerEnter={prefetch}
                  onFocus={prefetch}
                  className={cn(
                    "gap-1.5",
                    vertical &&
                      "mb-0 h-8 w-full justify-start gap-2.5 rounded-md data-[state=active]:text-primary"
                  )}
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  {label}
                  {count ? (
                    <span className={cn("tabular-nums text-primary", vertical && "ml-auto")}>
                      {formatNumber(count)}
                      <span className="sr-only"> 条待处理</span>
                    </span>
                  ) : null}
                </TabsTrigger>
              );
            })}
          </Fragment>
        ))}
      </TabsList>
    </div>
  );
}
