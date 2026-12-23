import { ShieldCheck } from "lucide-react";
import type { AdminAntiCheatReview, AntiCheatReviewStatus } from "@bakagame/shared";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { Badge } from "@/components/ui/Badge";
import {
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
import { ReviewDialog } from "@/components/admin/ReviewDialog";
import { useAdminList } from "@/hooks/UseAdminList";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { knownOption, useTabFilters } from "@/hooks/UseTabJump";
import { formatMoment } from "@/lib/AdminFormat";
import { ADMIN_PAGE_SIZE, QUEUE_STATUS, adminQueries } from "@/lib/AdminQueries";
import { ANTI_CHEAT_REVIEW_LABELS, CEE_CLIENT_TYPE_LABELS } from "@/lib/AntiCheatCopy";
import { reviewReasons } from "@/lib/AntiCheatReasons";

const STATUSES = (Object.keys(ANTI_CHEAT_REVIEW_LABELS) as AntiCheatReviewStatus[]).map(
  (status) => ({ value: status, label: ANTI_CHEAT_REVIEW_LABELS[status] })
);

function ReviewRow({ item, onOpen }: { item: AdminAntiCheatReview; onOpen: () => void }) {
  return (
    <AdminLedgerRow>
      <div className="flex min-w-0 items-center gap-2.5">
        <PlayerAvatar
          name={item.playerName}
          image={item.player?.image ?? null}
          className="size-7 text-xs"
        />
        <div className="grid min-w-0 gap-0.5">
          <RowButton onClick={onOpen} className="truncate">
            {item.playerName}
          </RowButton>
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>
              <span className="font-mono">{item.roomId}</span> 房第 {item.roundNumber} 回合
            </span>
            {/* 增强房本来只让客户端进，网页才值得标。 */}
            {item.clientType === "web" ? (
              <Badge variant="outline" size="xs">
                {CEE_CLIENT_TYPE_LABELS.web}
              </Badge>
            ) : null}
          </span>
        </div>
      </div>
      {/* 窄屏：时间与可疑度叠在名字右边，理由另起一行占满；宽屏：理由、可疑度、时间各占一列。 */}
      <div className="grid gap-1 text-right text-xs text-muted-foreground md:contents">
        <span className="tabular-nums md:order-3">{formatMoment(item.createdAt)}</span>
        <span className="whitespace-nowrap md:order-2">
          可疑度 <span className="font-semibold text-foreground">{item.score}</span>
        </span>
      </div>
      <span className="min-w-0 text-xs text-muted-foreground max-md:col-span-full max-md:pl-9.5 md:order-1 md:text-sm">
        {reviewReasons(item)
          .map((reason) => reason.brief)
          .join("，")}
      </span>
    </AdminLedgerRow>
  );
}

/** 反作弊：系统觉得可疑的回合排在这里，由人看过再决定。 */
export function AntiCheatPanel() {
  const [filters, setFilters] = useTabFilters("anticheat", { status: QUEUE_STATUS });
  const status = knownOption(STATUSES, filters.status, QUEUE_STATUS);
  const dialog = usePanelDialog<AdminAntiCheatReview>();
  const list = useAdminList({
    query: adminQueries.antiCheatList,
    filters: { status },
    limit: ADMIN_PAGE_SIZE,
    fallback: "可疑记录没有读出来",
  });
  const { items } = list;

  return (
    <div>
      <AdminPanelHeader title="反作弊" count={list.count} query={list.query}>
        <AdminSegmentedFilter
          label="状态"
          value={status}
          options={STATUSES}
          onChange={(value) => setFilters({ status: value })}
        />
      </AdminPanelHeader>
      <SwitchingContent query={list.query}>
        <QueryState
          query={list.query}
          empty={!items.length}
          emptyIcon={ShieldCheck}
          emptyText={`没有${ANTI_CHEAT_REVIEW_LABELS[status]}的记录`}
          skeleton={<AdminLedgerSkeleton rows={5} tall />}
        />
        {items.length ? (
          <AdminLedger
            label="可疑记录"
            columns="minmax(0,15rem) minmax(0,1fr) auto auto"
            className="md:gap-x-6"
          >
            {items.map((item) => (
              <ReviewRow key={item.id} item={item} onOpen={() => dialog.show(item)} />
            ))}
          </AdminLedger>
        ) : null}
      </SwitchingContent>
      <Pager {...list.pager} />
      <ReviewDialog key={dialog.key} review={dialog.value} onClose={dialog.close} />
    </div>
  );
}
