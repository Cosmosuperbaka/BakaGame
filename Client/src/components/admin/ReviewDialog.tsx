import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { AdminAntiCheatReview, AntiCheatReviewStatus } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  AdminDetailDialog,
  AdminLedger,
  AdminLedgerRow,
  RowButton,
} from "@/components/admin/AdminParts";
import { GuessIntervals } from "@/components/admin/GuessIntervals";
import { UserDetailDialog, type UserRef } from "@/components/admin/UserDetailDialog";
import { useAdminAction, useAdminQuery } from "@/hooks/UseAdminQuery";
import { useLastValue } from "@/hooks/UseLastValue";
import { formatMoment } from "@/lib/AdminFormat";
import { adminQueries } from "@/lib/AdminQueries";
import { adminWrites } from "@/lib/AdminWrites";
import { ANTI_CHEAT_REVIEW_ACTION_LABELS, CEE_CLIENT_TYPE_LABELS } from "@/lib/AntiCheatCopy";
import { recentReviews, reviewReasons } from "@/lib/AntiCheatReasons";

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="grid grid-cols-1 gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {note}
      </div>
      {children}
    </section>
  );
}

/** 同一个人的近期记录单独取，读不到也只空这一块，判断照常能做。 */
function RecentReviews({ id }: { id: string }) {
  const { data, error } = useAdminQuery(adminQueries.antiCheatHistory(id), "近期记录没有读出来");
  if (data) return <p className="text-sm">{recentReviews(data)}</p>;
  if (error) return <FormAlert>{error}</FormAlert>;
  return (
    <div role="status">
      <span className="sr-only">加载中</span>
      <Skeleton className="h-4 w-4/5" />
    </div>
  );
}

/** 这条记录是哪个账号的，点开看用户详情。标记在途时点不开：回执一到复核弹窗就关，会把刚叠开的详情一起带走。 */
function ReviewAccount({ player, busy }: { player: UserRef | null; busy: boolean }) {
  const [user, setUser] = useState<UserRef | null>(null);
  if (!player)
    return <p className="text-sm text-muted-foreground">当时没有登录，或者账号已经注销</p>;
  return (
    <>
      <AdminLedger label="账号">
        <AdminLedgerRow className="px-3">
          <RowButton
            onClick={() => setUser(player)}
            disabled={busy}
            className="flex items-center gap-2.5"
          >
            <PlayerAvatar name={player.name} image={player.image} className="size-7 text-xs" />
            <span className="min-w-0 truncate">{player.name}</span>
            <span className="shrink-0 font-mono text-xs font-normal text-muted-foreground">
              {player.qqNumber}
            </span>
          </RowButton>
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </AdminLedgerRow>
      </AdminLedger>
      <UserDetailDialog user={user} onClose={() => setUser(null)} />
    </>
  );
}

/** 按这个顺序摆，已经是的那个状态不出现。 */
const DECISIONS = [
  "open",
  "cleared",
  "actioned",
] as const satisfies readonly AntiCheatReviewStatus[];

function ReviewDetail({
  item,
  open,
  onClose,
}: {
  item: AdminAntiCheatReview;
  open: boolean;
  onClose: () => void;
}) {
  const action = useAdminAction();
  const decide = async (status: AntiCheatReviewStatus) => {
    const done = await action.run(status, () =>
      adminWrites.setReviewStatus({ id: item.id, status })
    );
    // 看完一条就关上，回到列表接着看下一条。
    if (done) onClose();
  };

  return (
    <AdminDetailDialog
      open={open}
      action={action}
      onClose={onClose}
      contentClassName="sm:max-w-xl"
      title={item.playerName}
      titleClassName="break-words leading-snug"
      description={
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            <span className="font-mono">{item.roomId}</span> 房第 {item.roundNumber} 回合
          </span>
          <span className="tabular-nums">{formatMoment(item.createdAt)}</span>
          <span>{CEE_CLIENT_TYPE_LABELS[item.clientType]}</span>
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-5">
        <Section
          title="哪里可疑"
          note={
            <span className="text-xs text-muted-foreground">
              可疑度 <span className="font-semibold text-foreground">{item.score}</span>
            </span>
          }
        >
          <ul className="divide-y divide-border rounded-md border bg-card text-sm shadow-2xs">
            {reviewReasons(item).map((reason) => (
              <li key={reason.full} className="break-words px-3 py-2">
                {reason.full}
              </li>
            ))}
            {item.clientType === "web" ? (
              <li className="px-3 py-2">是从网页进的，增强房本来只让客户端进</li>
            ) : null}
          </ul>
        </Section>
        <Section title="两次猜测隔了几秒">
          <GuessIntervals intervals={item.features.intervals} />
        </Section>
        <Section title="这个人最近的记录">
          <RecentReviews id={item.id} />
        </Section>
        <ReviewAccount player={item.player} busy={action.busy !== null} />

        <div className="grid gap-3 border-t pt-4">
          {action.error ? <FormAlert>{action.error}</FormAlert> : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="mr-auto text-xs text-muted-foreground">只在这里做标记，不会自动封号</p>
            {DECISIONS.filter((status) => status !== item.status).map((status) => (
              <Button
                key={status}
                type="button"
                variant={status === "open" ? "ghost" : "outline"}
                size="sm"
                disabled={action.busy !== null}
                loading={action.busy === status}
                onClick={() => void decide(status)}
              >
                {ANTI_CHEAT_REVIEW_ACTION_LABELS[status]}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </AdminDetailDialog>
  );
}

/**
 * 一条复核记录：哪里可疑、猜测的节奏、这个人最近的记录，看完做个决定。`review` 为空就是关着。
 * 条目由调用处整条交进来：处理完它就不在「待复核」的列表里了，弹窗不能跟着突然消失。
 */
export function ReviewDialog({
  review,
  onClose,
}: {
  review: AdminAntiCheatReview | null;
  onClose: () => void;
}) {
  const shown = useLastValue(review);
  if (shown === null) return null;
  return <ReviewDetail key={shown.id} item={shown} open={review !== null} onClose={onClose} />;
}
