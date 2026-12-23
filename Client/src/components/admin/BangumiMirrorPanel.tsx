import type { ReactNode } from "react";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { BANGUMI_MAINTENANCE_LABELS } from "@bakagame/shared/values";
import type { AdminBangumiMirrorStatus } from "@bakagame/shared";
import {
  AdminLedger,
  AdminLedgerRow,
  AdminLedgerSkeleton,
  AdminPanelHeader,
  QueryState,
} from "@/components/admin/AdminParts";
import { StatusGlyph } from "@/components/status/StatusReadout";
import { Collapsible } from "@/components/ui/Collapsible";
import { Skeleton } from "@/components/ui/Skeleton";
import { useAdminQuery } from "@/hooks/UseAdminQuery";
import { formatDay, formatMoment, formatNumber } from "@/lib/AdminFormat";
import { adminQueries } from "@/lib/AdminQueries";
import { cn } from "@/lib/Utils";

type Status = AdminBangumiMirrorStatus;
type Dataset = NonNullable<Status["dataset"]>;
type Run = Dataset["maintenance"][number];

const ALERT = {
  error: { Icon: CircleAlert, label: "故障", tone: "text-destructive" },
  warning: { Icon: TriangleAlert, label: "留意", tone: "text-warning" },
} as const;

/** 现在正不正常，一句话。哪些算问题由服务端判定。 */
const verdictOf = ({ alerts }: Status) => {
  if (!alerts.length) return { level: "operational", title: "资料库一切正常" } as const;
  return alerts.some((alert) => alert.level === "error")
    ? ({ level: "degraded", title: "资料库出了问题" } as const)
    : ({ level: "attention", title: "资料库能用，但有事要留意" } as const);
};

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col-reverse justify-end gap-1.5", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl leading-none tabular-nums">{value}</dd>
    </div>
  );
}

function Verdict({ status }: { status: Status }) {
  const { alerts, dataset } = status;
  const { level, title } = verdictOf(status);
  return (
    <section
      aria-labelledby="bangumi-verdict"
      className={cn(
        "rounded-md border bg-card p-5 shadow-2xs",
        level === "degraded" && "border-destructive/40"
      )}
    >
      <div className={cn("flex gap-3 sm:gap-4", alerts.length ? "items-start" : "items-center")}>
        <StatusGlyph level={level} loading={false} />
        <div className="min-w-0 flex-1">
          <h3 id="bangumi-verdict" className="text-base leading-snug font-semibold sm:text-lg">
            {title}
          </h3>
          {alerts.length ? (
            <ul aria-label="要处理的事" className="mt-2 grid gap-1.5 text-sm">
              {alerts.map((alert) => {
                const { Icon, label, tone } = ALERT[alert.level];
                return (
                  <li key={alert.code} className="flex items-start gap-1.5 leading-relaxed">
                    <Icon aria-hidden="true" className={cn("mt-1 size-3.5 shrink-0", tone)} />
                    <span className="sr-only">{label}：</span>
                    <span className="min-w-0 wrap-anywhere">{alert.message}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {dataset?.latestRefreshAt
                ? `${formatMoment(dataset.latestRefreshAt)} 更新过`
                : "收录以后还没有更新过"}
            </p>
          )}
        </div>
      </div>
      {dataset ? (
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 border-t border-border pt-4 sm:grid-cols-3">
          <Figure label="作品" value={formatNumber(dataset.subjects)} />
          <Figure label="角色" value={formatNumber(dataset.characters)} />
          {dataset.latestSubjectDate ? (
            <Figure
              label="最新一部的日期"
              value={formatDay(`${dataset.latestSubjectDate}T00:00:00+08:00`)}
              className="max-sm:col-span-2"
            />
          ) : null}
        </dl>
      ) : null}
    </section>
  );
}

const TASKS = Object.entries(BANGUMI_MAINTENANCE_LABELS).map(([task, label]) => ({ task, label }));

function TaskResult({ run, configured }: { run?: Run; configured: boolean }) {
  if (!run) return <>{configured ? "还没有运行过" : "没有接入来源，不会自动更新"}</>;
  if (run.ok) return <>{run.summary}</>;
  // 没有错误说明的是跑完了、只有一部分没成。
  const { Icon, label, tone } = ALERT[run.error ? "error" : "warning"];
  return (
    <span className="flex items-start gap-1.5 text-foreground">
      <Icon aria-hidden="true" className={cn("mt-0.5 size-3.5 shrink-0", tone)} />
      <span className="sr-only">{label}：</span>
      <span className="min-w-0">{run.summary}</span>
    </span>
  );
}

function Tasks({ status }: { status: Status }) {
  const { schedule } = status;
  const runs = status.dataset?.maintenance ?? [];
  return (
    <section aria-labelledby="bangumi-tasks">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="bangumi-tasks" className="text-sm font-semibold">
          例行任务
        </h3>
        {schedule.nextDailyAt === null ? null : (
          <p className="text-xs tabular-nums text-muted-foreground">
            下次在 {formatMoment(schedule.nextDailyAt)}
          </p>
        )}
      </div>
      <AdminLedger
        label="例行任务"
        columns="md:grid-cols-[auto_minmax(0,1fr)_auto] md:gap-x-6"
        className="mt-2"
      >
        {TASKS.map(({ task, label }) => {
          const run = runs.find((item) => item.task === task);
          return (
            <AdminLedgerRow key={task}>
              <span className="font-medium">{label}</span>
              <span className="text-xs leading-relaxed text-muted-foreground wrap-anywhere max-md:col-span-full max-md:row-start-2">
                <TaskResult
                  run={run}
                  configured={task !== "tagDiff" || schedule.tagDiffConfigured}
                />
              </span>
              <span className="text-right text-xs tabular-nums text-muted-foreground">
                {run ? formatMoment(run.finishedAt) : null}
              </span>
            </AdminLedgerRow>
          );
        })}
      </AdminLedger>
    </section>
  );
}

type Fact = [label: string, value: ReactNode] | null;

const updaterFacts = ({ role, updater, dataset }: Status): Fact[] => [
  [
    "现在",
    updater
      ? !updater.running
        ? "停了"
        : updater.paused
          ? "正在备份，先停一下"
          : "正在更新"
      : role === "reader"
        ? "由另一个服务进程负责"
        : "没有打开",
  ],
  updater?.lastRound
    ? [
        "上一轮",
        `${formatMoment(updater.lastRound.at)}，${formatNumber(updater.lastRound.refreshed)} 部作品`,
      ]
    : null,
  updater ? ["速度", `每秒 ${updater.rate.toFixed(1)} 次`] : null,
  updater?.startedAt ? ["启动", formatMoment(updater.startedAt)] : null,
  dataset?.failingSubjects
    ? ["过会儿再试的", `${formatNumber(dataset.failingSubjects)} 部作品`]
    : null,
];

const datasetFacts = ({ dataset }: Status): Fact[] =>
  dataset
    ? [
        [
          "最近更新",
          dataset.latestRefreshAt ? formatMoment(dataset.latestRefreshAt) : "还没有更新过",
        ],
        ["跟着更新的", `${formatNumber(dataset.refreshed)} 部作品`],
        dataset.baselineAt ? ["首次收录", formatMoment(dataset.baselineAt)] : null,
        dataset.fileUpdatedAt ? ["文件写入", formatMoment(dataset.fileUpdatedAt)] : null,
      ]
    : [];

const searchFacts = ({ search, dataset }: Status): Fact[] => [
  ["现在", !search.configured ? "没有接入" : search.healthy ? "能用" : "连不上"],
  search.subjects === null || search.characters === null
    ? null
    : [
        "能搜到",
        `${formatNumber(search.subjects)} 部作品，${formatNumber(search.characters)} 个角色`,
      ],
  search.configured && dataset
    ? [
        "等着加进去",
        dataset.pendingIndex ? `${formatNumber(dataset.pendingIndex)} 部作品或角色` : "没有",
      ]
    : null,
];

const lookupFacts = ({ provider }: Status): Fact[] => [
  ["现在", provider.mode === "local" ? "用本站的资料库" : "直接问 Bangumi"],
  [
    "改问过 Bangumi",
    provider.degradedCount ? `${formatNumber(provider.degradedCount)} 次` : "没有过",
  ],
  provider.lastDegradedAt ? ["最近一次改问", formatMoment(provider.lastDegradedAt)] : null,
  provider.retryAt ? ["再试本站资料库", formatMoment(provider.retryAt)] : null,
];

/** 排查时才看的细节。读不到的那一项整行不写，不摆横杠。 */
function Details({ status }: { status: Status }) {
  const groups = [
    { title: "自动更新", facts: updaterFacts(status) },
    { title: "资料库", facts: datasetFacts(status) },
    { title: "搜索", facts: searchFacts(status) },
    { title: "查询", facts: lookupFacts(status) },
  ].map(({ title, facts }) => ({ title, facts: facts.filter((fact) => fact !== null) }));
  return (
    <Collapsible title="更多">
      <div className="gap-x-10 rounded-md border bg-card px-4 pt-4 shadow-2xs md:columns-2">
        {groups.map(({ title, facts }) =>
          facts.length ? (
            <section key={title} className="break-inside-avoid pb-4">
              <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
              <dl className="mt-1.5 grid gap-1 text-sm">
                {facts.map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-4">
                    <dt className="shrink-0 text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 text-right tabular-nums wrap-anywhere">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null
        )}
      </div>
    </Collapsible>
  );
}

function MirrorSkeleton() {
  return (
    <div className="grid gap-6">
      <div className="rounded-md border bg-card p-5 shadow-2xs">
        <div className="flex items-center gap-3 sm:gap-4">
          <Skeleton className="size-10 rounded-md sm:size-11" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3.5 w-1/2" />
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-3">
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-24" />
        </div>
      </div>
      <AdminLedgerSkeleton rows={3} />
    </div>
  );
}

/** 番剧数据：本站的番剧资料库现在正不正常。 */
export function BangumiMirrorPanel() {
  const query = useAdminQuery(adminQueries.bangumiMirror(), "番剧数据的状态没有读出来");
  const status = query.data;
  return (
    <div className="max-w-2xl">
      <AdminPanelHeader title="番剧数据" query={query} />
      <QueryState query={query} skeleton={<MirrorSkeleton />} />
      {status ? (
        <div className="grid gap-6">
          <Verdict status={status} />
          <Tasks status={status} />
          <Details status={status} />
        </div>
      ) : null}
    </div>
  );
}
