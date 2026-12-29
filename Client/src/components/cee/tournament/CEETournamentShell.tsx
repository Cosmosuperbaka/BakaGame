import type { ReactNode } from "react";
import { ArrowLeft, type LucideIcon } from "lucide-react";
import { BACK_TO_HOME_CLASS } from "@/components/common/BackToHomeButton";
import { Seo } from "@/components/common/Seo";
import { SettingsEntry } from "@/components/settings/SettingsEntry";
import { Button } from "@/components/ui/Button";
import { DotSeparated } from "@/components/ui/DotSeparated";
import { usePageNavigate, useSharedElementName } from "@/hooks/UsePageTransition";
import type { ProtocolError } from "@/lib/WebsocketClient";
import { cn } from "@/lib/Utils";
import { CEETournamentStaleNotice } from "./CEETournamentStaleNotice";
import "./CEETournament.css";

const FRAME = "cee-frame mx-auto w-full px-4 sm:px-6 md:px-10";

/**
 * 大厅、赛事页与对局页共用的页框：返回、标题、断线提示与设置入口。
 * 断线、或连上后没能重新打开时，正文是上一份状态的只读展示：看得见、点不动，顶栏说明原因；取回全量后恢复。
 */
export function CEETournamentShell({
  path,
  title,
  badge,
  sharedWith = false,
  back,
  actions,
  meta,
  nav,
  stale,
  failure,
  onRetry,
  children,
}: {
  path: string;
  title: string;
  badge?: ReactNode;
  /** 与哪一页互相过渡时，标题读作同一个对象。 */
  sharedWith?: string | false;
  back: { label: string; to: string };
  actions?: ReactNode;
  /** 标题下面的一行：进行到哪、什么时候、多少人。 */
  meta?: ReactNode;
  /** 页签，压在页首的底线上。 */
  nav?: ReactNode;
  /** 正文是上一次取到的内容，眼下不跟着更新。还没取到过内容时为假，由正文自己的占位说明。 */
  stale: boolean;
  /** 连上后没能重新打开的原因，与重试。 */
  failure?: ProtocolError | null;
  onRetry?: () => void;
  children: ReactNode;
}) {
  const navigate = usePageNavigate();
  const titleName = useSharedElementName("room-title", sharedWith);
  return (
    <div className="scrollbar-hidden flex h-full min-h-0 flex-col overflow-x-hidden overflow-y-auto">
      <Seo
        path={path}
        title={`${title} - 那个游戏 - BakaGame`}
        description="那个游戏锦标赛：自定义赛制的赛事，报名、对阵与观战都在这里。"
        indexable={false}
      />
      <header className="border-b border-border">
        <div className={cn(FRAME, "pt-6 md:pt-8", !nav && "pb-4")}>
          <div className="flex items-center gap-2 sm:gap-3">
            <Button
              variant="ghost"
              size="sm"
              className={BACK_TO_HOME_CLASS}
              onClick={() => void navigate(back.to)}
            >
              <ArrowLeft aria-hidden="true" />
              <span className="max-sm:sr-only">{back.label}</span>
            </Button>
            <div className="h-4 w-px shrink-0 bg-border" />
            <h1 className="flex min-w-0 items-center gap-2 text-lg font-bold sm:text-2xl">
              {/* 窄屏放不下一行就折成两行，先在间隔号后面折：认不出是哪个赛事，下面的都没意义。 */}
              <span
                className="line-clamp-2 min-w-0 leading-snug sm:block sm:truncate"
                style={{ viewTransitionName: titleName }}
              >
                <DotSeparated
                  items={title.split(" · ")}
                  itemClassName="max-w-full max-sm:inline-block"
                />
              </span>
              {badge}
            </h1>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <CEETournamentStaleNotice stale={stale} failure={failure} onRetry={onRetry} />
              {actions}
              <SettingsEntry />
            </div>
          </div>
          {meta ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-sm text-muted-foreground tabular-nums sm:gap-x-4">
              {meta}
            </div>
          ) : null}
          {nav ? <div className="-mb-px mt-3">{nav}</div> : null}
        </div>
      </header>
      {/* 换页签时退场的旧内容按这一层定位，跟着正文一起滚，不会错开已经滚过的那一段。 */}
      <main className={cn(FRAME, "cee-page-body relative flex-1 pb-12 pt-6")} inert={stale}>
        {children}
      </main>
    </div>
  );
}

/** 赛事页里的一节：标题一行，这一节的操作放在右端。 */
export function CEETournamentSection({
  title,
  hint,
  action,
  className,
  children,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("space-y-3", className)}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="min-w-0 truncate text-lg font-semibold">{title}</h2>
        {hint ? (
          <div className="min-w-0 font-ui text-sm text-muted-foreground tabular-nums">{hint}</div>
        ) : null}
        {action ? <div className="ml-auto flex shrink-0 items-center gap-1.5">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** 没有内容时的一块占位：说明为什么是空的、接下来会怎样；能由看的人推进的，按钮就在里面。 */
export function CEETournamentEmpty({
  icon: Icon,
  action,
  className,
  children,
}: {
  icon: LucideIcon;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-40 flex-col items-center justify-center gap-4 rounded-md border border-dashed border-border bg-muted/40 px-6 py-6 text-center",
        className
      )}
    >
      <Icon aria-hidden="true" className="size-6 text-muted-foreground" />
      <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>
      {action}
    </div>
  );
}
