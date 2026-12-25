import { useState } from "react";
import { Ticket } from "lucide-react";
import type { CEETournamentGrant, CEETournamentInviteView } from "@bakagame/shared";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { Collapsible } from "@/components/ui/Collapsible";
import { useCEETournamentConfirm } from "@/hooks/UseCEETournamentForm";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { grantText } from "@/lib/tournament/Labels";
import { inviteBatches } from "@/lib/tournament/Roster";
import { CEETournamentCopyLinks } from "./CEETournamentCopyLinks";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";

type Revoke = (codes: string[], event: { currentTarget: EventTarget | null }) => void;

/** 邀请码给的是什么：身份，加上哪支队伍。 */
function useGrantText() {
  const { view } = useCEETournamentScope();
  return (grant: CEETournamentGrant) =>
    grantText(grant, view.teams.find(({ id }) => id === grant.teamId)?.name ?? null);
}

function Batch({ title, codes, onRevoke }: { title: string; codes: string[]; onRevoke: Revoke }) {
  const many = codes.length > 1;
  return (
    <section aria-label={title} className="space-y-1">
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold">{title}</h3>
        <span className="text-sm text-muted-foreground tabular-nums">{codes.length} 个没用</span>
        {many ? (
          <span className="ml-auto flex gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={(event) => onRevoke(codes, event)}
            >
              全部撤回
            </Button>
            <CEETournamentCopyLinks codes={codes} variant="outline" size="sm">
              复制全部链接
            </CEETournamentCopyLinks>
          </span>
        ) : null}
      </div>
      <ul className="cee-codes grid gap-x-6 border-t">
        {codes.map((code) => (
          <li key={code} className="flex items-center gap-1 border-b py-1">
            <span className="min-w-0 flex-1 truncate font-mono text-sm">{code}</span>
            <Button
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              aria-label={`撤回 ${code}`}
              onClick={(event) => onRevoke([code], event)}
            >
              撤回
            </Button>
            <CEETournamentCopyLinks codes={[code]} variant="ghost" size="xs">
              复制链接
            </CEETournamentCopyLinks>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Used({ invites }: { invites: readonly CEETournamentInviteView[] }) {
  const { view } = useCEETournamentScope();
  const textOf = useGrantText();
  return (
    <Collapsible title={`已经用掉 ${invites.length} 个`}>
      <ul className="cee-codes grid gap-x-6">
        {invites.map(({ code, grant, memberId }) => (
          <li key={code} className="flex items-center gap-3 border-b py-1.5 text-sm">
            <span className="font-mono text-muted-foreground">{code}</span>
            <span className="min-w-0 flex-1 truncate font-semibold">
              {view.members.find(({ id }) => id === memberId)?.label ?? "已离开"}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{textOf(grant)}</span>
          </li>
        ))}
      </ul>
    </Collapsible>
  );
}

/** 发出去的邀请码：没用掉的按给的身份分批，能复制与撤回；用掉的写明是谁。 */
export function CEETournamentInviteList({
  onAdd,
}: {
  onAdd: (event: { currentTarget: EventTarget | null }) => void;
}) {
  const { view } = useCEETournamentScope();
  const textOf = useGrantText();
  const confirm = useCEETournamentConfirm();
  const { origin, capture } = useOriginTracker();
  const [revoking, setRevoking] = useState<{ open: boolean; codes: string[] }>({
    open: false,
    codes: [],
  });
  const used = view.invites.filter(({ memberId }) => memberId !== null);
  if (!view.invites.length)
    return (
      <CEETournamentEmpty
        icon={Ticket}
        action={
          <Button variant="outline" onClick={onAdd}>
            生成邀请码
          </Button>
        }
      >
        还没有发过邀请码。每个码只能用一次，用它加入的人不用再审核。
      </CEETournamentEmpty>
    );
  return (
    <div className="space-y-6">
      {inviteBatches(view.invites).map(({ grant, codes }) => (
        <Batch
          key={textOf(grant)}
          title={textOf(grant)}
          codes={codes}
          onRevoke={(chosen, event) => {
            capture(event);
            setRevoking({ open: true, codes: chosen });
          }}
        />
      ))}
      {used.length ? <Used invites={used} /> : null}
      <ConfirmDialog
        open={revoking.open}
        onOpenChange={(open) => setRevoking((current) => ({ ...current, open }))}
        origin={origin}
        title={`撤回这${revoking.codes.length > 1 ? ` ${revoking.codes.length} ` : ""}个邀请码？`}
        description="已经发出去的链接会马上失效。"
        confirmLabel="撤回"
        onConfirm={() =>
          confirm("cee.tournament.inviteRevoke", { tournamentId: view.id, codes: revoking.codes })
        }
      />
    </div>
  );
}
