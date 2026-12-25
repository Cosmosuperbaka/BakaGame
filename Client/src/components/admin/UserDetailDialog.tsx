import { useState, type ReactNode } from "react";
import { Ban, ChevronRight } from "lucide-react";
import type { AdminUser, AdminUserDetail, ManualBadgeKind } from "@bakagame/shared";
import { BADGE_LABELS, MANUAL_BADGE_KINDS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { BadgeChip } from "@/components/common/BadgeList";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  AdminDetailDialog,
  AdminLedger,
  AdminLedgerRow,
  AdminNotice,
  QueryState,
  RowButton,
} from "@/components/admin/AdminParts";
import { BanDialog } from "@/components/admin/BanDialog";
import { CopyableValue } from "@/components/admin/CopyableValue";
import { GameRecordDialog } from "@/components/admin/GameRecordDialog";
import {
  banTermOf,
  userActionSpec,
  userLimits,
  type UserActionKind,
  type UserActionSpec,
} from "@/components/admin/UserActions";
import { AdminMark } from "@/components/admin/UserFlags";
import { useAdminAction, useAdminQuery, type AdminAction } from "@/hooks/UseAdminQuery";
import { useLastValue } from "@/hooks/UseLastValue";
import { useTabJump } from "@/hooks/UseTabJump";
import { apiErrorMessage } from "@/lib/Api";
import { formatDay } from "@/lib/AdminFormat";
import { GAME_LABELS } from "@/lib/GameLabels";
import { adminQueries } from "@/lib/AdminQueries";
import { adminWrites } from "@/lib/AdminWrites";
import { useAccountStore } from "@/stores/UseAccountStore";

/** 打开详情前手上已有的那几样：弹窗一开就能认出是谁，其余自己取。 */
export type UserRef = Pick<AdminUser, "id" | "name" | "qqNumber" | "image">;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** 封禁中的账号先说这件事：到什么时候、为什么。 */
function BanBanner({ user }: { user: AdminUserDetail }) {
  return (
    <div className="grid gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
      <p className="flex items-center gap-1.5 font-medium text-destructive">
        <Ban aria-hidden="true" className="size-4 shrink-0" />
        {banTermOf(user)}
      </p>
      <p className="min-w-0 break-words">{user.banReason ?? "当时没有写原因"}</p>
    </div>
  );
}

/** 有什么徽章、戴着哪一枚。由人授予的几种没有时也各留一行给「授予」，系统自动给的只展示。 */
function Badges({
  user,
  onAsk,
}: {
  user: AdminUserDetail;
  onAsk: (kind: ManualBadgeKind) => void;
}) {
  const missing = MANUAL_BADGE_KINDS.filter(
    (kind) => !user.badges.some((badge) => badge.kind === kind)
  );
  return (
    <ul className="divide-y divide-border rounded-md border bg-card text-sm shadow-2xs">
      {user.badges.map((badge) => {
        const manual = MANUAL_BADGE_KINDS.find((kind) => kind === badge.kind);
        return (
          <li key={badge.kind} className="flex min-h-11 items-center gap-3 px-3 py-1.5">
            <BadgeChip badge={badge} />
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">
              {user.equippedBadge === badge.kind ? "正戴着" : null}
            </span>
            {manual ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                aria-label={`收回${BADGE_LABELS[manual]}`}
                onClick={() => onAsk(manual)}
              >
                收回
              </Button>
            ) : null}
          </li>
        );
      })}
      {missing.map((kind) => (
        <li key={kind} className="flex min-h-11 items-center gap-3 px-3 py-1.5">
          <BadgeChip badge={{ kind, serial: null }} className="border-dashed" />
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">还没有</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`授予${BADGE_LABELS[kind]}`}
            onClick={() => onAsk(kind)}
          >
            授予
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** 先列这么多局，其余收着：列满了会把下面的操作挤出弹窗。 */
const GAMES_SHOWN = 5;

function RecentGames({
  games,
  onOpen,
}: {
  games: AdminUserDetail["recentGames"];
  onOpen: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  if (!games.length) return <p className="text-sm text-muted-foreground">还没有打完的对局</p>;
  const hidden = all ? 0 : games.length - GAMES_SHOWN;
  return (
    <AdminLedger label="最近对局" columns="minmax(0,1fr) auto auto">
      {(hidden > 0 ? games.slice(0, GAMES_SHOWN) : games).map((game) => (
        <AdminLedgerRow key={game.id} className="min-h-10 px-3 py-2">
          <RowButton onClick={() => onOpen(game.id)} className="flex items-baseline gap-2">
            <span className="shrink-0">{GAME_LABELS[game.game]}</span>
            <span className="truncate font-mono text-xs font-normal text-muted-foreground">
              {game.roomId}
            </span>
          </RowButton>
          <span className="text-right text-xs tabular-nums text-muted-foreground max-md:hidden">
            {game.roundCount} 回合
          </span>
          <span className="text-right text-xs tabular-nums text-muted-foreground">
            {formatDay(game.endedAt)}
          </span>
        </AdminLedgerRow>
      ))}
      {hidden > 0 ? (
        <AdminLedgerRow className="min-h-10 px-3 py-2">
          <RowButton
            onClick={() => setAll(true)}
            className="text-xs font-normal text-muted-foreground"
          >
            再看 {hidden} 局
          </RowButton>
        </AdminLedgerRow>
      ) : null}
    </AdminLedger>
  );
}

function UserDetailBody({
  user,
  action,
  onClose,
}: {
  user: AdminUserDetail;
  action: AdminAction;
  onClose: () => void;
}) {
  const self = useAccountStore((state) => state.profile?.id) === user.id;
  const limits = userLimits(user, self);
  const jump = useTabJump();
  const [record, setRecord] = useState<string | null>(null);
  // 确认框的文案在点下按钮时定稿（见 userActionSpec），open 与 spec 分开存：关闭后文案保留到退场动画结束。
  const [confirm, setConfirm] = useState<{ spec: UserActionSpec; open: boolean } | null>(null);
  // 每次打开都是一张空表，换 key 重建；关上时先不拆，留给退场动画。
  const [ban, setBan] = useState({ key: 0, open: false });
  const [notice, setNotice] = useState<string | null>(null);

  const ask = (kind: UserActionKind) => {
    setNotice(null);
    action.clearError();
    setConfirm({ spec: userActionSpec(kind, user, self), open: true });
  };
  const confirmed = async () => {
    if (!confirm) return null;
    try {
      await confirm.spec.run();
    } catch (cause) {
      return apiErrorMessage(cause, "操作失败，请稍后重试");
    }
    setNotice(confirm.spec.success);
    return null;
  };
  const unban = async () => {
    setNotice(null);
    const done = await action.run("unban", () => adminWrites.unbanUser({ userId: user.id }));
    if (done) setNotice(`已解封「${user.name}」。`);
  };

  return (
    <div className="grid gap-5">
      {user.banned ? <BanBanner user={user} /> : null}
      <Section title="徽章">
        <Badges user={user} onAsk={ask} />
      </Section>
      <Section title="最近对局">
        <RecentGames games={user.recentGames} onOpen={setRecord} />
      </Section>
      {user.feedbackCount ? (
        <AdminLedger label="反馈">
          <AdminLedgerRow className="min-h-10 px-3 py-2">
            {/* 跳走会关掉弹窗：解封在途时先不让，免得看不到成没成。 */}
            <RowButton
              disabled={action.busy !== null}
              onClick={() => {
                action.clearError();
                onClose();
                jump("feedback", { status: "all", user: user.id });
              }}
            >
              提过 {user.feedbackCount} 条反馈
            </RowButton>
            <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
          </AdminLedgerRow>
        </AdminLedger>
      ) : null}

      <div className="grid gap-3 border-t pt-4">
        {action.error ? <FormAlert>{action.error}</FormAlert> : null}
        {notice ? <AdminNotice>{notice}</AdminNotice> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {limits.note ? (
            <p className="mr-auto text-xs text-muted-foreground">{limits.note}</p>
          ) : null}
          {limits.revoke ? (
            <Button type="button" variant="outline" size="sm" onClick={() => ask("revoke")}>
              强制下线
            </Button>
          ) : null}
          {limits.role ? (
            <Button type="button" variant="outline" size="sm" onClick={() => ask("role")}>
              {user.role === "admin" ? "取消管理员" : "设为管理员"}
            </Button>
          ) : null}
          {limits.ban ? (
            user.banned ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={action.busy === "unban"}
                onClick={() => void unban()}
              >
                解封
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  setNotice(null);
                  setBan(({ key }) => ({ key: key + 1, open: true }));
                }}
              >
                封禁
              </Button>
            )
          ) : null}
        </div>
      </div>

      {confirm ? (
        <ConfirmDialog
          open={confirm.open}
          onOpenChange={(open) => setConfirm((current) => current && { ...current, open })}
          title={confirm.spec.title}
          description={confirm.spec.description}
          confirmLabel={confirm.spec.confirmLabel}
          destructive={confirm.spec.destructive}
          onConfirm={confirmed}
        />
      ) : null}
      {ban.key ? (
        <BanDialog
          key={ban.key}
          user={user}
          open={ban.open}
          onClose={() => setBan((current) => ({ ...current, open: false }))}
          onBanned={() => setNotice(`已封禁「${user.name}」。`)}
        />
      ) : null}
      <GameRecordDialog id={record} onClose={() => setRecord(null)} />
    </div>
  );
}

/** 与详情同布局的占位：一条徽章、几行对局。 */
function UserDetailSkeleton() {
  return (
    <div className="grid gap-5">
      {[1, 4].map((rows) => (
        <div key={rows} className="grid gap-3">
          <Skeleton className="h-3.5 w-16" />
          <div className="divide-y divide-border rounded-md border bg-card shadow-2xs">
            {Array.from({ length: rows }, (_, index) => (
              <div key={index} className="flex h-11 items-center gap-4 px-3">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="ml-auto h-3 w-16" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function UserDialog({
  seed,
  open,
  onClose,
}: {
  seed: UserRef;
  open: boolean;
  onClose: () => void;
}) {
  const query = useAdminQuery(adminQueries.user(seed.id), "这位用户的资料没有读出来");
  const action = useAdminAction();
  const { data } = query;
  const { name, image, qqNumber } = data ?? seed;
  return (
    <AdminDetailDialog
      open={open}
      action={action}
      onClose={onClose}
      contentClassName="sm:max-w-xl"
      leading={<PlayerAvatar name={name} image={image} className="size-11 text-lg" />}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words leading-snug">{name}</span>
          {data?.role === "admin" ? <AdminMark /> : null}
        </span>
      }
      description={
        <span className="flex flex-wrap items-center gap-x-4">
          {/* 核对身份以 QQ 号为准：昵称随便改，QQ 号改不了。 */}
          <CopyableValue label="QQ" name=" QQ 号" value={qqNumber} />
          {data ? <span>{formatDay(data.createdAt)}注册</span> : null}
        </span>
      }
    >
      <QueryState query={query} skeleton={<UserDetailSkeleton />} />
      {/* 不按角色与封禁状态换 key：操作成功后详情重读，重挂载会吞掉成功说明、切断确认框的退场动画。 */}
      {data ? <UserDetailBody user={data} action={action} onClose={onClose} /> : null}
    </AdminDetailDialog>
  );
}

/** 用户详情与管理操作。`user` 为空就是关着；用在保活面板里时，`usePanelDialog` 给的 `key` 要交给它。 */
export function UserDetailDialog({ user, onClose }: { user: UserRef | null; onClose: () => void }) {
  const shown = useLastValue(user);
  if (shown === null) return null;
  return <UserDialog key={shown.id} seed={shown} open={user !== null} onClose={onClose} />;
}
