import { useState } from "react";
import type { CEETournamentMemberView } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { memberChange, memberIdentity } from "@/lib/tournament/Roster";
import { cn } from "@/lib/Utils";
import { useCEETournamentScope } from "../CEETournamentScope";

const NO_TEAM = "none";

/** 队伍一格：平时只是一行字，点开才变成下拉，几百人的名单不必先备好几百份选项。 */
function TeamCell({
  member,
  busy,
  onChange,
}: {
  member: CEETournamentMemberView;
  busy: boolean;
  onChange: (teamId: string | null) => void;
}) {
  const { view } = useCEETournamentScope();
  const [choosing, setChoosing] = useState(false);
  const team = view.teams.find(({ id }) => id === member.teamId);
  if (member.player !== "approved" || !view.teams.length) return null;
  if (!choosing)
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        aria-label={`「${member.label}」的队伍：${team?.name ?? "没分队"}`}
        className={cn(
          "-ml-3 max-w-full justify-start font-serif text-sm font-normal",
          !team && "text-warning"
        )}
        onClick={() => setChoosing(true)}
      >
        <span className="truncate">{team?.name ?? "没分队"}</span>
      </Button>
    );
  return (
    <Select
      defaultOpen
      value={member.teamId ?? NO_TEAM}
      onOpenChange={(open) => open || setChoosing(false)}
      onValueChange={(next) => onChange(next === NO_TEAM ? null : next)}
    >
      <SelectTrigger aria-label={`「${member.label}」的队伍`} className="-ml-3 h-8">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_TEAM}>没分队</SelectItem>
        {view.teams.map(({ id, name }) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 身份一格：只写有的。管着赛事的身份用标记点出来，只是选手的写一行字。 */
function Identities({
  member,
  isSubstitute,
}: {
  member: CEETournamentMemberView;
  isSubstitute: boolean;
}) {
  const { duties, playing } = memberIdentity(member);
  return (
    <span className="cee-member-roles flex flex-wrap items-center gap-1.5 text-sm">
      {duties.map((duty) => (
        <Badge key={duty} variant="active">
          {duty}
        </Badge>
      ))}
      {playing}
      {isSubstitute ? <Badge variant="subtle">替补</Badge> : null}
      {member.player === "rejected" ? <Badge variant="alert">报名没通过</Badge> : null}
    </span>
  );
}

function MemberRow({
  member,
  isSubstitute,
  successorLabel,
  onEdit,
}: {
  member: CEETournamentMemberView;
  isSubstitute: boolean;
  successorLabel?: string;
  onEdit: (event: { currentTarget: EventTarget | null }) => void;
}) {
  const { view } = useCEETournamentScope();
  const { run, busy } = useCEETournamentAction();
  return (
    <li className="cee-member border-b py-1.5 transition-colors hover:bg-accent/40">
      <span className="cee-member-name min-w-0">
        <span className="block truncate text-base font-semibold">{member.label}</span>
        {member.awaiting ? (
          <span className="block truncate text-xs text-muted-foreground tabular-nums">
            等 QQ {member.awaiting} 登录
          </span>
        ) : successorLabel ? (
          <span className="block truncate text-xs text-muted-foreground">
            已由 {successorLabel} 接替
          </span>
        ) : null}
      </span>
      <Identities member={member} isSubstitute={isSubstitute} />
      <span className="cee-member-team min-w-0">
        <TeamCell
          member={member}
          busy={busy}
          onChange={(teamId) =>
            void run("cee.tournament.member", {
              tournamentId: view.id,
              ...memberChange(member, { teamId }),
            })
          }
        />
      </span>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`修改「${member.label}」`}
        className="cee-member-edit text-muted-foreground"
        onClick={onEdit}
      >
        修改
      </Button>
    </li>
  );
}

/** 名单：一人一行，队伍就地改，名字、身份与账号点「修改」改。 */
export function CEETournamentRosterTable({
  members,
  onEdit,
}: {
  members: readonly CEETournamentMemberView[];
  onEdit: (member: CEETournamentMemberView, event: { currentTarget: EventTarget | null }) => void;
}) {
  const { view } = useCEETournamentScope();
  const subIds = new Set<string>();
  for (const sub of view.substitutions ?? []) subIds.add(sub.memberId);
  for (const match of view.matches) {
    for (const sub of match.substitutions ?? []) subIds.add(sub.memberId);
  }
  const successors = new Map(
    view.players.flatMap((player) =>
      player.successor ? [[player.id, player.successor.label] as const] : []
    )
  );
  return (
    <div className="cee-roster" data-teams={view.teams.length > 0}>
      <div aria-hidden="true" className="cee-member cee-member-head border-b pb-1.5 text-xs">
        <span className="cee-member-name">名字</span>
        <span className="cee-member-roles">身份</span>
        <span className="cee-member-team">队伍</span>
      </div>
      <ul aria-label="名单">
        {members.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            isSubstitute={subIds.has(member.id)}
            successorLabel={successors.get(member.id)}
            onEdit={(event) => onEdit(member, event)}
          />
        ))}
      </ul>
    </div>
  );
}
