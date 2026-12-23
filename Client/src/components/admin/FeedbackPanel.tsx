import { Bug, Lightbulb, MessageSquareText, X, type LucideIcon } from "lucide-react";
import type { AdminFeedback, FeedbackKind, FeedbackStatus } from "@bakagame/shared";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  AdminFilterSelect,
  AdminLedger,
  AdminLedgerRow,
  AdminLedgerSkeleton,
  AdminPanelHeader,
  AdminSegmentedFilter,
  Pager,
  QueryState,
  RowButton,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { FeedbackDialog } from "@/components/admin/FeedbackDialog";
import { useAdminList } from "@/hooks/UseAdminList";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { useTabFilters } from "@/hooks/UseTabJump";
import { formatMoment } from "@/lib/AdminFormat";
import { ADMIN_PAGE_SIZE, QUEUE_STATUS, adminQueries } from "@/lib/AdminQueries";
import {
  FEEDBACK_KIND_LABELS,
  FEEDBACK_STATUS_BADGE,
  FEEDBACK_STATUS_LABELS,
} from "@/lib/FeedbackLabels";
import { siteSectionOf } from "@/lib/SiteSections";

const STATUSES: Array<{ value: FeedbackStatus | "all"; label: string }> = [
  ...(Object.keys(FEEDBACK_STATUS_LABELS) as FeedbackStatus[]).map((status) => ({
    value: status,
    label: FEEDBACK_STATUS_LABELS[status],
  })),
  { value: "all", label: "全部" },
];

const KINDS: Array<{ value: FeedbackKind | ""; label: string }> = [
  { value: "", label: "全部类型" },
  ...(Object.keys(FEEDBACK_KIND_LABELS) as FeedbackKind[]).map((kind) => ({
    value: kind,
    label: FEEDBACK_KIND_LABELS[kind],
  })),
];

const KIND_ICONS: Record<FeedbackKind, LucideIcon> = { bug: Bug, suggestion: Lightbulb };

function FeedbackRow({
  item,
  showStatus,
  onOpen,
}: {
  item: AdminFeedback;
  showStatus: boolean;
  onOpen: () => void;
}) {
  const Icon = KIND_ICONS[item.kind];
  const place = item.page ? siteSectionOf(item.page) : null;
  return (
    <AdminLedgerRow>
      <div className="flex min-w-0 items-start gap-2.5 max-md:col-span-full">
        <span
          role="img"
          aria-label={FEEDBACK_KIND_LABELS[item.kind]}
          className="mt-0.5 shrink-0 text-muted-foreground"
        >
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <RowButton onClick={onOpen} className="leading-snug">
          <span className="line-clamp-2 break-words">{item.title}</span>
        </RowButton>
      </div>
      {/* 宽屏：附属信息排在标题下面，时间单独占右边一列；窄屏：几样连着时间排成一行，放不下再折。 */}
      <div className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-1 pl-[1.625rem] text-xs text-muted-foreground md:contents">
        <div className="contents md:col-start-1 md:row-start-2 md:flex md:min-w-0 md:flex-wrap md:items-center md:gap-x-4 md:gap-y-1 md:pl-[1.625rem]">
          {showStatus ? (
            <Badge variant={FEEDBACK_STATUS_BADGE[item.status]} size="xs">
              {FEEDBACK_STATUS_LABELS[item.status]}
            </Badge>
          ) : null}
          {item.user ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <PlayerAvatar
                name={item.user.name}
                image={item.user.image}
                className="size-4 text-[0.5rem]"
              />
              <span className="min-w-0 max-w-40 truncate">{item.user.name}</span>
            </span>
          ) : (
            <span>匿名</span>
          )}
          {place ? <span>{place}</span> : null}
          {item.lastReplyAt ? (
            <span className="whitespace-nowrap tabular-nums">
              最近回复 {formatMoment(item.lastReplyAt)}
            </span>
          ) : null}
        </div>
        <span className="whitespace-nowrap tabular-nums md:col-start-2 md:row-span-2 md:row-start-1 md:ml-auto md:self-start md:pt-0.5">
          {formatMoment(item.createdAt)}
        </span>
      </div>
    </AdminLedgerRow>
  );
}

/** 反馈：默认只摆还没处理的，点开回复、改状态。 */
export function FeedbackPanel() {
  const [filters, setFilters] = useTabFilters("feedback", {
    status: QUEUE_STATUS as string,
    kind: "",
    user: "",
  });
  const status = STATUSES.find((option) => option.value === filters.status)?.value ?? QUEUE_STATUS;
  const kind = KINDS.find((option) => option.value === filters.kind)?.value ?? "";
  const { user } = filters;
  const dialog = usePanelDialog<AdminFeedback>();
  const list = useAdminList({
    query: adminQueries.feedbackList,
    filters: {
      ...(status === "all" ? {} : { status }),
      ...(kind ? { kind } : {}),
      ...(user ? { userId: user } : {}),
    },
    limit: ADMIN_PAGE_SIZE,
    fallback: "反馈没有读出来",
  });
  const { items } = list;
  const noun = kind ? FEEDBACK_KIND_LABELS[kind] : "反馈";
  // 名字从结果里认；一条也没有时没处可认，只说是「这位用户」。
  const onlyUser = `只看${items.find((item) => item.user?.id === user)?.user?.name ?? "这位用户"}`;

  return (
    <div>
      <AdminPanelHeader title="反馈" count={list.count} query={list.query}>
        <AdminSegmentedFilter
          label="状态"
          value={status}
          options={STATUSES}
          onChange={(value) => setFilters({ status: value })}
        />
        <AdminFilterSelect
          className="w-28"
          label="类型"
          value={kind}
          options={KINDS}
          onChange={(value) => setFilters({ kind: value })}
        />
        {user ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-w-48"
            aria-label={`取消${onlyUser}`}
            onClick={() => setFilters({ user: "" })}
          >
            <span className="min-w-0 truncate">{onlyUser}</span>
            <X />
          </Button>
        ) : null}
      </AdminPanelHeader>
      <SwitchingContent query={list.query}>
        <QueryState
          query={list.query}
          empty={!items.length}
          emptyIcon={MessageSquareText}
          emptyText={
            status === "all" ? `还没有${noun}` : `没有${FEEDBACK_STATUS_LABELS[status]}的${noun}`
          }
          onClearFilters={kind || user ? () => setFilters({ kind: "", user: "" }) : undefined}
          skeleton={<AdminLedgerSkeleton rows={8} tall />}
        />
        {items.length ? (
          <AdminLedger label="反馈">
            {items.map((item) => (
              <FeedbackRow
                key={item.id}
                item={item}
                showStatus={status === "all"}
                onOpen={() => dialog.show(item)}
              />
            ))}
          </AdminLedger>
        ) : null}
      </SwitchingContent>
      <Pager {...list.pager} />
      <FeedbackDialog key={dialog.key} feedback={dialog.value} onClose={dialog.close} />
    </div>
  );
}
