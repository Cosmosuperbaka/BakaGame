import { useId } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Megaphone, Plus, TriangleAlert } from "lucide-react";
import type { PublicStatusEvent, PublicStatusIncidentKind } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { ClampedText } from "@/components/ui/ClampedText";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { FormAlert } from "@/components/account/FormAlert";
import {
  AdminLedger,
  AdminLedgerRow,
  AdminPanelHeader,
  AdminSegmentedFilter,
  Pager,
  QueryState,
  RowButton,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { EventDialog } from "@/components/admin/StatusEventDialog";
import { EventIcon, EventStatusBadge } from "@/components/status/StatusEventsSection";
import { affectedOf, isEventActive } from "@/components/status/StatusFormat";
import { useAdminList } from "@/hooks/UseAdminList";
import { useAdminAction, useAdminQuery } from "@/hooks/UseAdminQuery";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { knownOption, useTabFilters } from "@/hooks/UseTabJump";
import { apiErrorMessage } from "@/lib/Api";
import { formatClock, formatDay, formatMoment } from "@/lib/AdminFormat";
import { ADMIN_PAGE_SIZE, adminQueries } from "@/lib/AdminQueries";
import { adminWrites } from "@/lib/AdminWrites";
import { popover } from "@/lib/motion/Choreography";
import {
  STATUS_EVENT_KIND_LABELS,
  STATUS_EVENT_STATUS_LABELS,
  STATUS_EVENT_STEPS,
} from "@/lib/SystemStatus";
import { formatRoughSpan } from "@/lib/Time";
import { cn } from "@/lib/Utils";
import { serverNow } from "@/stores/UseServerClock";

type KindFilter = PublicStatusIncidentKind | "";

const KIND_FILTER: Array<{ value: KindFilter; label: string }> = [
  { value: "", label: "全部" },
  { value: "incident", label: STATUS_EVENT_KIND_LABELS.incident },
  { value: "maintenance", label: STATUS_EVENT_KIND_LABELS.maintenance },
];

/** 同一天的结束时刻只写钟点。 */
const endMoment = (start: number, end: number) =>
  formatDay(start) === formatDay(end) ? formatClock(end) : formatMoment(end);

/** 「昨天 20:00 开始，已经 16 小时，影响网易云音乐 API」。 */
const situationOf = (event: PublicStatusEvent, now: number) =>
  [
    `${formatMoment(event.startedAt)} 开始`,
    event.startedAt > now
      ? `还有 ${formatRoughSpan(event.startedAt - now)}`
      : `已经 ${formatRoughSpan(now - event.startedAt)}`,
    event.plannedEndAt === null
      ? null
      : `预计 ${endMoment(event.startedAt, event.plannedEndAt)} 结束`,
    `影响${affectedOf(event)}`,
  ]
    .filter(Boolean)
    .join("，");

/** 到点了还没往前推的维护：该开始的没开始，该结束的没结束。 */
const overdueOf = (event: PublicStatusEvent, now: number) => {
  if (event.kind !== "maintenance") return null;
  if (event.plannedEndAt !== null && now > event.plannedEndAt)
    return `比预计晚了 ${formatRoughSpan(now - event.plannedEndAt)}，还没有结束`;
  if (event.status === "scheduled" && now > event.startedAt) return "已经到了开始时间";
  return null;
};

/** 进行中的一条：和玩家在状态页看到的是同一张卡，多一排操作。 */
function ActiveCard({
  event,
  disabled,
  onEdit,
}: {
  event: PublicStatusEvent;
  disabled: boolean;
  onEdit: () => void;
}) {
  const action = useAdminAction();
  const steps = STATUS_EVENT_STEPS[event.kind];
  const next = steps[steps.indexOf(event.status) + 1];
  const now = serverNow();
  const overdue = overdueOf(event, now);
  return (
    <motion.li
      variants={popover}
      initial="initial"
      animate="animate"
      exit="exit"
      className={cn(
        "rounded-md border p-4 shadow-2xs",
        event.kind === "incident"
          ? "border-destructive/40 bg-destructive/10"
          : "border-primary/30 bg-card"
      )}
    >
      <div className="flex items-start gap-2">
        <EventIcon event={event} className="mt-0.5 size-4 text-muted-foreground" />
        <h4 className="min-w-0 flex-1 text-sm leading-snug font-semibold wrap-anywhere">
          {event.title}
        </h4>
        <EventStatusBadge event={event} />
      </div>
      <div className="mt-1.5">
        <ClampedText label="正文" className="text-sm leading-relaxed text-muted-foreground">
          {event.body}
        </ClampedText>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {situationOf(event, now)}
      </p>
      {overdue ? (
        <p className="mt-1 flex items-start gap-1 text-xs leading-relaxed text-warning">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {overdue}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {next ? (
          <Button
            type="button"
            size="sm"
            // 还没到时间的维护不急着推进，不用主色催。
            variant={event.startedAt > now ? "outline" : "default"}
            aria-label={`把「${event.title}」改为${STATUS_EVENT_STATUS_LABELS[next]}`}
            loading={Boolean(action.busy)}
            disabled={disabled}
            onClick={() =>
              void action.run(
                "advance",
                () => adminWrites.updateStatusEvent({ id: event.id, status: next }),
                "没有改成功，请稍后重试"
              )
            }
          >
            改为{STATUS_EVENT_STATUS_LABELS[next]}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`修改「${event.title}」`}
          disabled={disabled || Boolean(action.busy)}
          onClick={onEdit}
        >
          修改
        </Button>
      </div>
      {action.error ? <FormAlert className="mt-2">{action.error}</FormAlert> : null}
    </motion.li>
  );
}

function PastRow({ event, onOpen }: { event: PublicStatusEvent; onOpen: () => void }) {
  // 没记下实际结束时刻的维护按计划的算。
  const end = event.resolvedAt ?? event.plannedEndAt;
  const lasted = end !== null && end > event.startedAt ? end - event.startedAt : null;
  return (
    <AdminLedgerRow>
      <RowButton onClick={onOpen} className="flex items-start gap-2 max-md:col-span-full">
        <EventIcon event={event} className="mt-1 size-3.5 text-muted-foreground" />
        <span className="sr-only">{STATUS_EVENT_KIND_LABELS[event.kind]}：</span>
        <span className="line-clamp-2 wrap-anywhere md:line-clamp-1">{event.title}</span>
      </RowButton>
      <span className="text-xs tabular-nums text-muted-foreground max-md:pl-5.5">
        {formatMoment(event.startedAt)}
        {/* 窄屏只留开始时刻：右边有时长，两样一起写会折行。 */}
        {lasted === null ? null : (
          <span className="max-md:hidden">
            {` – ${endMoment(event.startedAt, event.startedAt + lasted)}`}
          </span>
        )}
      </span>
      <span className="text-right text-xs tabular-nums text-muted-foreground">
        {lasted === null ? null : `持续 ${formatRoughSpan(lasted)}`}
      </span>
    </AdminLedgerRow>
  );
}

type Pending = { kind: "create" } | { kind: "edit" | "remove"; event: PublicStatusEvent };

/** 状态公告：发一条，或把正在处理的往前推一步；玩家在「服务状态」页看到的就是这些。 */
export function StatusEventsPanel() {
  const [filters, setFilters] = useTabFilters("statusEvents", { kind: "" });
  const kind = knownOption(KIND_FILTER, filters.kind, "");
  const headingId = useId();
  const dialog = usePanelDialog<Pending>();
  const pending = dialog.value;
  const only = kind ? { kind } : {};
  const list = useAdminList({
    query: adminQueries.statusEvents,
    filters: only,
    limit: ADMIN_PAGE_SIZE,
    fallback: "公告没有读出来",
  });
  const { items, query } = list;

  // 列表按开始时间倒序，忘了结束的老公告会落到后面几页；不止一页时另问一次进行中的，免得漏掉。
  const paged = list.total > ADMIN_PAGE_SIZE;
  const firstPage = { ...only, limit: ADMIN_PAGE_SIZE, offset: 0 };
  const activeQuery = useAdminQuery(
    adminQueries.statusEvents(paged ? { ...firstPage, active: true } : firstPage),
    "进行中的公告没有读全"
  );
  // 还没开始的维护排在最后：正在出的事要先看到。
  const active = (activeQuery.data?.items ?? items)
    .filter(isEventActive)
    .sort((a, b) => Number(a.status === "scheduled") - Number(b.status === "scheduled"));
  const past = items.filter((event) => !isEventActive(event));
  const outdated = query.outdated || activeQuery.outdated;

  return (
    <div>
      <AdminPanelHeader
        title="状态公告"
        count={list.count}
        query={query}
        action={
          <Button type="button" size="sm" onClick={() => dialog.show({ kind: "create" })}>
            <Plus />
            发布公告
          </Button>
        }
      >
        <AdminSegmentedFilter
          label="类型"
          value={kind}
          options={KIND_FILTER}
          onChange={(value) => setFilters({ kind: value })}
        />
      </AdminPanelHeader>
      <SwitchingContent query={query}>
        <QueryState
          query={query}
          empty={!items.length && !active.length}
          emptyIcon={Megaphone}
          emptyText={kind ? `没有发过${STATUS_EVENT_KIND_LABELS[kind]}公告` : "还没有发过公告"}
          onClearFilters={kind ? () => setFilters({ kind: "" }) : undefined}
        />
        {paged && activeQuery.error ? <QueryState query={activeQuery} /> : null}
        <div className="grid gap-6">
          {active.length ? (
            <section aria-labelledby={`${headingId}-active`}>
              <h3 id={`${headingId}-active`} className="text-sm font-semibold">
                进行中
              </h3>
              <ul className="mt-2 grid gap-2">
                <AnimatePresence initial={false}>
                  {active.map((event) => (
                    <ActiveCard
                      key={event.id}
                      event={event}
                      disabled={outdated}
                      onEdit={() => dialog.show({ kind: "edit", event })}
                    />
                  ))}
                </AnimatePresence>
              </ul>
            </section>
          ) : null}
          {past.length ? (
            <section aria-labelledby={`${headingId}-past`}>
              <h3 id={`${headingId}-past`} className="text-sm font-semibold">
                已结束
              </h3>
              <AdminLedger
                label="已结束的公告"
                columns="md:grid-cols-[minmax(0,1fr)_auto_auto] md:gap-x-6"
                className="mt-2"
              >
                {past.map((event) => (
                  <PastRow
                    key={event.id}
                    event={event}
                    onOpen={() => dialog.show({ kind: "edit", event })}
                  />
                ))}
              </AdminLedger>
            </section>
          ) : null}
        </div>
      </SwitchingContent>
      <Pager {...list.pager} />

      {pending?.kind === "create" ? (
        <EventDialog key={dialog.key} event={null} onClose={dialog.close} />
      ) : null}
      {pending?.kind === "edit" ? (
        <EventDialog
          key={dialog.key}
          event={pending.event}
          onClose={dialog.close}
          onRemove={() => dialog.show({ kind: "remove", event: pending.event })}
        />
      ) : null}
      {pending?.kind === "remove" ? (
        <ConfirmDialog
          key={dialog.key}
          open
          onOpenChange={(open) => {
            if (!open) dialog.close();
          }}
          title="删除这条公告？"
          description={`「${pending.event.title}」会从服务状态页上消失，删掉就找不回来了。`}
          confirmLabel="删除"
          onConfirm={async () => {
            try {
              await adminWrites.removeStatusEvent({ id: pending.event.id });
              return null;
            } catch (cause) {
              return apiErrorMessage(cause, "没有删除成功，请稍后重试");
            }
          }}
        />
      ) : null}
    </div>
  );
}
