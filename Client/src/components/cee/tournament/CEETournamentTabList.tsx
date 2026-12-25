import { TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { useActiveTabIntoView, useScrollFade } from "@/hooks/UseScrollFade";
import { CEETournamentLiveDot } from "./CEETournamentMatchCard";

export interface TournamentTabEntry {
  value: string;
  text: string;
  /** 有事可做的带上数目；`live` 是正在打的，前面多一个点。 */
  count?: { value: number; label: string; live?: boolean };
  /** 里面有改了还没保存的。 */
  unsaved?: boolean;
}

/** 压在页首底线上的一排页签，放不下时横滑。 */
export function CEETournamentTabList({
  label,
  tabs,
  active,
}: {
  label: string;
  tabs: readonly TournamentTabEntry[];
  active: string;
}) {
  const [scroller, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  useActiveTabIntoView(scroller, active);
  return (
    <div ref={scrollerRef} className="scrollbar-hidden scroll-fade-x">
      <TabsList aria-label={label} className="cee-tabs min-w-full">
        {tabs.map(({ value, text, count, unsaved }) => (
          <TabsTrigger key={value} value={value} className="cee-tab gap-1.5 text-base">
            {text}
            {count?.value ? (
              <span className="flex items-center gap-1 text-sm text-primary tabular-nums">
                {count.live ? <CEETournamentLiveDot /> : null}
                {count.value}
                <span className="sr-only">{count.label}</span>
              </span>
            ) : null}
            {unsaved ? <span className="text-xs text-muted-foreground">还没保存</span> : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </div>
  );
}
