import { useState, type ReactNode } from "react";
import { ChevronRight, CircleCheck, ExternalLink } from "lucide-react";
import type { AdminOverview, SentryOverview } from "@bakagame/shared";
import { Skeleton } from "@/components/ui/Skeleton";
import { Hint } from "@/components/ui/Tooltip";
import {
  AdminLedger,
  AdminLedgerRow,
  AdminPanelHeader,
  AdminSegmentedFilter,
  EmptyNote,
  QueryState,
  RowButton,
  ShareBar,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { DailyChart } from "@/components/admin/overview/DailyChart";
import { METRICS, summarize, type MetricKey } from "@/components/admin/overview/DailyMetrics";
import { useAdminQuery } from "@/hooks/UseAdminQuery";
import { useTabJump } from "@/hooks/UseTabJump";
import { formatAgo, formatMs, formatNumber } from "@/lib/AdminFormat";
import { GAME_OPTIONS } from "@/lib/GameLabels";
import { OVERVIEW_DAYS, adminQueries } from "@/lib/AdminQueries";
import { gridColumns } from "@/lib/GridColumns";
import { sectionViews } from "@/lib/SiteSections";
import { cn } from "@/lib/Utils";

const DAY_OPTIONS = [
  { value: "7", label: "7 天" },
  { value: "14", label: "14 天" },
  { value: "30", label: "30 天" },
];
const METRIC_OPTIONS = (Object.keys(METRICS) as MetricKey[]).map((value) => ({
  value,
  label: METRICS[value].label,
}));

/** 排行只看前几名，问题与接口也只列最要紧的几条。 */
const TOP_SECTIONS = 8;
const TOP_ISSUES = 5;
const TOP_REQUESTS = 5;

/** 概览里的一节：小标题加内容，内容撑满这一节的高度，并排的两节才一样高。 */
function Block({
  id,
  title,
  className,
  children,
}: {
  id: string;
  title: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={cn("flex min-w-0 flex-col", className)}>
      <h3 id={id} className="mb-2 text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

const CARD = "rounded-md border bg-card shadow-2xs";

/** 有没有事等着处理：有才着墨，数字最重，点过去就是待处理的那一份。 */
function Waiting({ data }: { data: AdminOverview }) {
  const jump = useTabJump();
  const items = [
    { tab: "feedback" as const, count: data.feedback.open ?? 0, text: "条反馈" },
    { tab: "anticheat" as const, count: data.antiCheatOpen, text: "条可疑记录" },
  ].filter((item) => item.count > 0);
  return (
    <Block id="overview-waiting" title="等着处理">
      {items.length ? (
        <AdminLedger label="等着处理" className="flex-1 auto-rows-fr">
          {items.map((item) => (
            <AdminLedgerRow key={item.tab}>
              <RowButton
                onClick={() => jump(item.tab)}
                className="flex items-baseline gap-2 font-normal"
              >
                <span className="text-2xl font-semibold text-primary">
                  {formatNumber(item.count)}
                </span>
                <span>{item.text}</span>
              </RowButton>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </AdminLedgerRow>
          ))}
        </AdminLedger>
      ) : (
        <p
          className={cn(
            CARD,
            "flex flex-1 items-center justify-center gap-1.5 px-4 py-6 text-sm text-muted-foreground"
          )}
        >
          <CircleCheck aria-hidden="true" className="size-4 text-success" />
          都处理完了
        </p>
      )}
    </Block>
  );
}

/** 此刻有多少人在玩。点一款游戏，去看它开着的房间。 */
function LiveNow({ live }: { live: AdminOverview["live"] }) {
  const jump = useTabJump();
  const rows = GAME_OPTIONS.map(({ value, label }) => ({ value, label, ...live[value] })).sort(
    (a, b) => b.onlinePlayers - a.onlinePlayers || b.rooms - a.rooms
  );
  const players = rows.reduce((total, row) => total + row.onlinePlayers, 0);
  const rooms = rows.reduce((total, row) => total + row.rooms, 0);
  const most = Math.max(1, ...rows.map((row) => row.onlinePlayers));
  return (
    <Block
      id="overview-live"
      title={
        players
          ? `现在 ${formatNumber(players)} 人在线，开着 ${formatNumber(rooms)} 个房间`
          : rooms
            ? `现在没有人在线，还开着 ${formatNumber(rooms)} 个房间`
            : "现在没有人在线"
      }
    >
      <AdminLedger
        label="各游戏在线"
        className="flex-1 auto-rows-fr"
        narrow="auto minmax(0,1fr) auto auto"
      >
        {rows.map((row) => (
          <AdminLedgerRow key={row.value} className="min-h-11 py-2">
            <RowButton onClick={() => jump("rooms", { game: row.value })} className="font-normal">
              {row.label}
            </RowButton>
            <ShareBar share={row.onlinePlayers / most} />
            <span className="text-right tabular-nums">{formatNumber(row.onlinePlayers)} 人</span>
            <span className="text-right tabular-nums text-muted-foreground">
              {formatNumber(row.rooms)} 间
            </span>
          </AdminLedgerRow>
        ))}
      </AdminLedger>
    </Block>
  );
}

/** 最近是涨是跌：先说今天到现在、昨天与平时，再看每天的柱子。 */
function Trend({
  data,
  days,
  onDaysChange,
}: {
  data: AdminOverview;
  days: string;
  onDaysChange: (days: string) => void;
}) {
  const [key, setKey] = useState<MetricKey>("visitors");
  const metric = METRICS[key];
  const { daily } = data;
  const { today, yesterday, average, days: before } = summarize(daily, metric.read);
  const compared = [
    yesterday === null ? null : `昨天 ${formatNumber(yesterday)}`,
    average === null || before < 2 ? null : `前 ${before} 天平均每天 ${formatNumber(average)}`,
    key === "newUsers" ? `一共 ${formatNumber(data.users.total)} 个账号` : null,
  ].filter(Boolean);
  return (
    <section aria-labelledby="overview-trend" className={cn(CARD, "relative p-4")}>
      <h3 id="overview-trend" className="sr-only">
        每天的走势
      </h3>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AdminSegmentedFilter
          label="看什么"
          value={key}
          options={METRIC_OPTIONS}
          onChange={setKey}
        />
        <AdminSegmentedFilter
          label="看多少天"
          value={days}
          options={DAY_OPTIONS}
          onChange={onDaysChange}
        />
      </div>
      <div className="mt-4 mb-5 flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
        <p className="text-sm">
          今天到现在 <span className="text-2xl font-semibold">{formatNumber(today)}</span>{" "}
          {metric.unit}
        </p>
        {compared.length ? (
          <p className="text-xs text-muted-foreground">{compared.join("，")}</p>
        ) : null}
      </div>
      <DailyChart daily={daily} metric={metric} />
      {/* 图的文字版：读屏逐格读得到每一天，四项都在。套一层是因为表格自己不受 1 像素宽的限制，会把页面撑宽。 */}
      <div className="sr-only">
        <table aria-label="每日数据">
          <thead>
            <tr>
              <th scope="col">日期</th>
              {METRIC_OPTIONS.map(({ value, label }) => (
                <th key={value} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {daily.map((day) => (
              <tr key={day.day}>
                <th scope="row">{day.day}</th>
                {METRIC_OPTIONS.map(({ value }) => (
                  <td key={value}>{formatNumber(METRICS[value].read(day))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PageViews({ data }: { data: AdminOverview }) {
  const sections = sectionViews(data.pages).slice(0, TOP_SECTIONS);
  const most = Math.max(1, ...sections.map((section) => section.views));
  return (
    <Block id="overview-pages" title={`近 ${data.daily.length} 天大家在看`}>
      {sections.length ? (
        <ol
          className={cn(
            CARD,
            "grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-4 gap-y-2.5 px-4 py-3.5 text-sm"
          )}
        >
          {sections.map((section) => (
            <li key={section.name} className="col-span-full grid grid-cols-subgrid items-center">
              <span>{section.name}</span>
              <ShareBar share={section.views / most} />
              <span className="text-right tabular-nums">{formatNumber(section.views)} 次</span>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyNote className="py-8">这段时间没有人来过</EmptyNote>
      )}
    </Block>
  );
}

function healthSentence({ errors24h, unresolvedIssues, issues }: SentryOverview): string {
  const facts: string[] = [];
  if (errors24h !== null) facts.push(errors24h ? `报错 ${formatNumber(errors24h)} 次` : "没有报错");
  if (unresolvedIssues === null) {
    if (issues.length) facts.push("有未解决的问题，暂时无法统计总数");
  } else if (unresolvedIssues > 0) {
    facts.push(`有 ${formatNumber(unresolvedIssues)} 个问题仍未解决`);
  } else {
    facts.push(errors24h === 0 ? "也没有出现未解决的问题" : "没有出现未解决的问题");
  }
  return facts.length ? `近 24 小时${facts.join("，")}` : "";
}

function Issues({ issues }: { issues: SentryOverview["issues"] }) {
  return (
    <ul aria-label="没解决的问题" className={cn(CARD, "divide-y divide-border")}>
      {issues.slice(0, TOP_ISSUES).map((issue) => (
        <li key={issue.id} className="px-4 py-2.5">
          <Hint label={issue.title}>
            {issue.permalink ? (
              <a
                href={issue.permalink}
                target="_blank"
                rel="noreferrer"
                className="flex w-fit max-w-full items-center gap-1 text-sm underline-offset-4 hover:underline"
              >
                <span className="truncate">{issue.title}</span>
                <ExternalLink aria-hidden="true" className="size-3 shrink-0 opacity-50" />
              </a>
            ) : (
              <span className="block truncate text-sm">{issue.title}</span>
            )}
          </Hint>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {[
              `${formatNumber(issue.count)} 次`,
              issue.userCount ? `影响 ${formatNumber(issue.userCount)} 人` : null,
              `最近一次在 ${formatAgo(issue.lastSeen)}`,
            ]
              .filter(Boolean)
              .join("，")}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** 调用最多的那些接口里，慢起来最久的排在前面。 */
function Requests({ items }: { items: NonNullable<SentryOverview["transactions"]> }) {
  const slowest = [...items]
    .sort((a, b) => (b.p95 ?? b.p75 ?? 0) - (a.p95 ?? a.p75 ?? 0))
    .slice(0, TOP_REQUESTS);
  return (
    <ul aria-label="常用接口的快慢" className={cn(CARD, "divide-y divide-border")}>
      {slowest.map((item) => (
        <li key={`${item.project}:${item.name}`} className="px-4 py-2.5">
          <Hint label={item.name}>
            <span className="block truncate font-mono text-xs">{item.name}</span>
          </Hint>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {[
              item.p75 === null ? null : `通常 ${formatMs(item.p75)}`,
              item.p95 === null ? null : `慢的时候 ${formatMs(item.p95)}`,
            ]
              .filter(Boolean)
              .join("，") || "没有测到耗时"}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** 站点有没有坏。这一份数据来得最慢，自己加载、自己出错，不拖累上面。 */
function Health() {
  const query = useAdminQuery(adminQueries.sentry(), "报错监控没有读出来");
  const { data } = query;
  const summary = data && healthSentence(data);
  return (
    <Block id="overview-health" title="运行状况">
      <QueryState query={query} skeleton={<Skeleton className="h-60 rounded-md" />} />
      {!data ? null : !data.configured ? (
        <EmptyNote className="py-8">没有接入报错监控</EmptyNote>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {summary ? <p className="text-sm">{summary}</p> : null}
          {data.issues.length ? <Issues issues={data.issues} /> : null}
          {data.transactions?.length ? <Requests items={data.transactions} /> : null}
          {data.warnings.map((warning) => (
            <p key={warning} className="text-xs text-muted-foreground">
              {warning}
            </p>
          ))}
        </div>
      )}
    </Block>
  );
}

const TOP_ROW = "grid grid-cols-(--narrow) gap-6 md:grid-cols-(--columns)";
const TOP_COLUMNS = gridColumns("minmax(0,1fr)", "minmax(0,2fr) minmax(0,3fr)");

/** 首屏骨架与真实内容同布局同高度，数据到了原地换上。 */
function OverviewSkeleton() {
  return (
    <div className="mb-6 grid gap-6">
      <div className={TOP_ROW} style={TOP_COLUMNS}>
        {["waiting", "live"].map((key) => (
          <div key={key}>
            <Skeleton className="mb-3 h-4 w-32" />
            <Skeleton className="h-33.5 rounded-md" />
          </div>
        ))}
      </div>
      <Skeleton className="h-82.5 rounded-md" />
    </div>
  );
}

/** 概览：有没有事等着处理、现在多少人在玩、最近是涨是跌、站点有没有坏。 */
export function OverviewPanel() {
  const [days, setDays] = useState(String(OVERVIEW_DAYS));
  // 待处理与在线固定读默认天数那一份：导航上的待处理数读的也是它，同一屏才不会写着两个数。换天数只换走势与浏览。
  const now = useAdminQuery(adminQueries.overview(), "概览没有读出来");
  const range = useAdminQuery(adminQueries.overview(Number(days)), "这段时间的走势没有读出来");
  // 换的那个天数没读出来时接着看默认的，天数选择还在，不会困在一条报错上。
  const trend = range.data ?? now.data;
  return (
    <div>
      <AdminPanelHeader
        title="概览"
        query={{
          updatedAt: now.updatedAt,
          refreshing: now.refreshing || range.refreshing,
          reload: () => {
            now.reload();
            range.reload();
          },
        }}
      />
      <QueryState query={now} skeleton={<OverviewSkeleton />} />
      <div className="grid gap-6">
        {now.data ? (
          <div className={TOP_ROW} style={TOP_COLUMNS}>
            <Waiting data={now.data} />
            <LiveNow live={now.data.live} />
          </div>
        ) : null}
        {Number(days) !== OVERVIEW_DAYS && range.error ? <QueryState query={range} /> : null}
        {trend ? (
          <SwitchingContent query={range}>
            <Trend data={trend} days={days} onDaysChange={setDays} />
          </SwitchingContent>
        ) : null}
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {trend ? (
            <SwitchingContent query={range}>
              <PageViews data={trend} />
            </SwitchingContent>
          ) : null}
          <Health />
        </div>
      </div>
    </div>
  );
}
