import { useId, useState, type FormEvent, type ReactNode } from "react";
import { FEEDBACK_REPLY_MAX_LENGTH, roomIdOfPath } from "@bakagame/shared/values";
import type { AdminFeedback, AdminFeedbackDetail, FeedbackStatus } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { Hint } from "@/components/ui/Tooltip";
import { AdminDetailDialog, AdminSegmentedFilter, QueryState } from "@/components/admin/AdminParts";
import { CopyableValue } from "@/components/admin/CopyableValue";
import { useAdminAction, useAdminQuery, type AdminAction } from "@/hooks/UseAdminQuery";
import { useLastValue } from "@/hooks/UseLastValue";
import { formatMoment } from "@/lib/AdminFormat";
import { adminQueries } from "@/lib/AdminQueries";
import { adminWrites } from "@/lib/AdminWrites";
import { deviceOf } from "@/lib/DeviceLabel";
import { FEEDBACK_KIND_LABELS, FEEDBACK_STATUS_LABELS } from "@/lib/FeedbackLabels";
import { siteSectionOf } from "@/lib/SiteSections";
import { cn } from "@/lib/Utils";

const STATUS_CHOICES = (Object.keys(FEEDBACK_STATUS_LABELS) as FeedbackStatus[]).map((status) => ({
  value: status,
  label: FEEDBACK_STATUS_LABELS[status],
}));

/** 离上限还剩这么多字才开始报数，平时不占地方。 */
const COUNTDOWN_FROM = 100;

/** 「猜歌房间 R48213」：在哪个板块提的，房间里提的带上房号，好去对局里找那一局。 */
const placeOf = (page: string) =>
  [siteSectionOf(page), roomIdOfPath(page)].filter(Boolean).join(" ") || null;

/** 对话里的一段：玩家说的靠左，管理员答的往里收一档、换底色。 */
function Message({
  name,
  image,
  note,
  at,
  reply = false,
  children,
}: {
  name: string;
  image: string | null;
  note?: ReactNode;
  at: string;
  reply?: boolean;
  children: string;
}) {
  return (
    <li className={cn("grid gap-1.5", reply && "pl-6 sm:pl-12")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <PlayerAvatar name={name} image={image} className="size-5 text-2xs" />
        <span className="min-w-0 max-w-56 truncate font-medium text-foreground">{name}</span>
        {note}
        <span className="ml-auto tabular-nums">{formatMoment(at)}</span>
      </div>
      <p
        className={cn(
          "whitespace-pre-wrap break-words rounded-md border px-3 py-2.5 text-sm",
          reply ? "border-primary/30 bg-primary/5" : "bg-card"
        )}
      >
        {children}
      </p>
    </li>
  );
}

function FeedbackThread({ detail, action }: { detail: AdminFeedbackDetail; action: AdminAction }) {
  const { id, user, replies } = detail;
  const [reply, setReply] = useState("");
  // 点了就先显示成新状态，失败再退回去。
  const [choice, setChoice] = useState<FeedbackStatus | null>(null);
  const replyId = useId();
  const left = FEEDBACK_REPLY_MAX_LENGTH - reply.length;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const content = reply.trim();
    if (!content) return;
    const sent = await action.run(
      "reply",
      () => adminWrites.replyFeedback({ id, content }),
      "回复失败，请稍后重试"
    );
    if (sent) setReply("");
  };
  const changeStatus = async (status: FeedbackStatus) => {
    if (action.busy !== null) return;
    setChoice(status);
    await action.run(
      "status",
      () => adminWrites.setFeedbackStatus({ id, status }),
      "状态没有改成，请稍后重试"
    );
    setChoice(null);
  };

  return (
    <div className="grid gap-5">
      <ol className="grid gap-4" aria-label="对话">
        <Message
          name={user?.name ?? "匿名"}
          image={user?.image ?? null}
          note={
            user ? (
              <span>
                QQ <span className="font-mono">{user.qqNumber}</span>
              </span>
            ) : null
          }
          at={detail.createdAt}
        >
          {detail.content}
        </Message>
        {replies.map((item) => (
          <Message
            key={item.id}
            reply
            name={item.assistantName || (item.author?.name ?? "管理员")}
            image={item.author?.image ?? null}
            at={item.createdAt}
          >
            {item.content}
          </Message>
        ))}
      </ol>
      <form
        onSubmit={(event) => void submit(event)}
        className="grid grid-cols-1 gap-3 border-t pt-4"
      >
        {user ? (
          <div className="grid gap-1.5">
            <label htmlFor={replyId} className="text-sm font-semibold">
              回复
            </label>
            <Textarea
              id={replyId}
              value={reply}
              maxLength={FEEDBACK_REPLY_MAX_LENGTH}
              onChange={(event) => setReply(event.target.value)}
              placeholder="对方会在「我的反馈」里看到"
            />
            {left <= COUNTDOWN_FROM ? (
              <p className="text-right text-xs tabular-nums text-muted-foreground">
                还能写 {left} 字
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">匿名提的，没有账号能收到回复。</p>
        )}
        {action.error ? <FormAlert>{action.error}</FormAlert> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <AdminSegmentedFilter
            label="状态"
            value={choice ?? detail.status}
            options={STATUS_CHOICES}
            onChange={(status) => void changeStatus(status)}
          />
          {user ? (
            <Button
              type="submit"
              className="ml-auto"
              disabled={!reply.trim() || action.busy === "status"}
              loading={action.busy === "reply"}
            >
              发送回复
            </Button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

/** 与详情同布局的占位：一段话，下面是回复框。 */
function ThreadSkeleton() {
  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-28" />
      </div>
      <Skeleton className="h-24" />
    </div>
  );
}

function FeedbackDetail({
  seed,
  open,
  onClose,
}: {
  seed: AdminFeedback;
  open: boolean;
  onClose: () => void;
}) {
  const query = useAdminQuery(adminQueries.feedback(seed.id), "这条反馈没有读出来");
  const action = useAdminAction();
  const { data } = query;
  const place = seed.page ? placeOf(seed.page) : null;
  const device = data?.userAgent ? deviceOf(data.userAgent) : null;
  return (
    <AdminDetailDialog
      open={open}
      action={action}
      onClose={onClose}
      title={seed.title}
      titleClassName="break-words leading-snug"
      description={
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>{FEEDBACK_KIND_LABELS[seed.kind]}</span>
          {place ? (
            <Hint label={seed.page}>
              <span>{place}</span>
            </Hint>
          ) : null}
          {device ? (
            <Hint label={data?.userAgent}>
              <span>{device}</span>
            </Hint>
          ) : null}
          {seed.sentryEventId ? (
            <CopyableValue
              label="错误编号"
              value={seed.sentryEventId}
              shown={seed.sentryEventId.slice(0, 8)}
            />
          ) : null}
        </span>
      }
    >
      <QueryState query={query} skeleton={<ThreadSkeleton />} />
      {data ? <FeedbackThread detail={data} action={action} /> : null}
    </AdminDetailDialog>
  );
}

/** 一条反馈：原文与来往回复读下来像一段对话，底部回复、改状态。`feedback` 为空就是关着。 */
export function FeedbackDialog({
  feedback,
  onClose,
}: {
  feedback: AdminFeedback | null;
  onClose: () => void;
}) {
  const shown = useLastValue(feedback);
  if (shown === null) return null;
  return <FeedbackDetail key={shown.id} seed={shown} open={feedback !== null} onClose={onClose} />;
}
