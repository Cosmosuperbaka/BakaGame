import type { ReactNode } from "react";
import { useOpenAtCurrent, useScrollFade } from "@/hooks/UseScrollFade";
import { cn } from "@/lib/Utils";
import { useCEEEntrantSpotlight } from "./UseCEEEntrantSpotlight";

// ==================== 一轮一列的赛程 ====================
// 瑞士轮、循环赛、混战、抽签的淘汰赛与往届记录共用：横向滚动，打开就停在正在打的那一轮。

export function CEETournamentRoundsScroller({
  label,
  wrapped = false,
  embedded = false,
  children,
}: {
  label: string;
  /** 各列之间没有承接、只是按天排开的：放得下几列就几列，其余换行；手机上仍横滑。 */
  wrapped?: boolean;
  /** 嵌入跨阶段完整流程图时，不自建滚动区与聚光容器。 */
  embedded?: boolean;
  children: ReactNode;
}) {
  const [scrollerRef, ref] = useScrollFade<HTMLDivElement>("x");
  useOpenAtCurrent(scrollerRef);
  const spotlight = useCEEEntrantSpotlight<HTMLDivElement>();
  if (embedded) return <div className="flex w-max items-stretch gap-4">{children}</div>;
  return (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      tabIndex={0}
      className="scrollbar-hidden scroll-fade-x pb-2"
    >
      <div
        className={cn("cee-spotlight", wrapped ? "cee-rounds-wrapped" : "flex w-max gap-4")}
        {...spotlight}
      >
        {children}
      </div>
    </div>
  );
}

export function CEETournamentRoundColumn({
  title,
  note,
  current = false,
  children,
}: {
  title: string;
  note?: string;
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      data-current={current ? "" : undefined}
      className="cee-round flex shrink-0 flex-col gap-3"
    >
      <h4 className="flex items-baseline justify-between gap-2 px-1 font-ui text-sm">
        <span className="truncate">{title}</span>
        {note ? <span className="shrink-0 text-xs text-muted-foreground">{note}</span> : null}
      </h4>
      {children}
    </section>
  );
}

/** 瑞士轮同一轮里战绩相同的一格。 */
export function CEETournamentPoolSection({
  title,
  badge,
  children,
}: {
  title: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h5 className="flex items-center justify-between gap-2 px-1">
        <span className="font-serif text-base font-semibold tabular-nums">{title}</span>
        {badge}
      </h5>
      {children}
    </section>
  );
}
