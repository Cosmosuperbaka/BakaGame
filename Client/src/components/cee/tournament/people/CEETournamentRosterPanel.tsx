import { useState } from "react";
import { SearchX, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import type { OriginPoint } from "@/lib/motion/Origin";
import { ROSTER_FILTER_TEXT, rosterRows, type RosterFilter } from "@/lib/tournament/Roster";
import { CEETournamentMemberDialog } from "./CEETournamentMemberDialog";
import { CEETournamentPendingList } from "./CEETournamentPendingList";
import { CEETournamentRosterTable } from "./CEETournamentRosterTable";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSearchInput } from "../CEETournamentSearchInput";
import { CEETournamentEmpty } from "../CEETournamentShell";

/** 名单上找人：按名字，或按身份与队伍。 */
function RosterFilters({
  query,
  filter,
  onQuery,
  onFilter,
}: {
  query: string;
  filter: RosterFilter;
  onQuery: (query: string) => void;
  onFilter: (filter: RosterFilter) => void;
}) {
  const { view } = useCEETournamentScope();
  const options = [
    ...Object.entries(ROSTER_FILTER_TEXT),
    ...view.teams.map(({ id, name }) => [`team:${id}`, name] as const),
  ];
  return (
    <div className="cee-filters flex items-center gap-2">
      <CEETournamentSearchInput label="按名字找" value={query} onChange={onQuery} />
      <Select value={filter} onValueChange={(next) => onFilter(next as RosterFilter)}>
        <SelectTrigger aria-label="只看哪些人" className="w-40 shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** 名单：待审核的在最前，下面一人一行。 */
export function CEETournamentRosterPanel({
  onAdd,
}: {
  onAdd: (event: { currentTarget: EventTarget | null }) => void;
}) {
  const { view } = useCEETournamentScope();
  const [params, setParams] = useTabSearchParams();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{
    open: boolean;
    origin: OriginPoint | null;
    memberId: string | null;
  }>({ open: false, origin: null, memberId: null });
  const filter = (params.get("who") ?? "all") as RosterFilter;
  const pending = view.members.filter(({ player }) => player === "pending");
  const rows = rosterRows(view.members, view.teams, { query, filter });
  const everyone = !query && filter === "all";
  return (
    <div className="space-y-4">
      {pending.length ? <CEETournamentPendingList members={pending} /> : null}
      <RosterFilters
        query={query}
        filter={filter}
        onQuery={setQuery}
        onFilter={(next) => setParams(next === "all" ? {} : { who: next }, { replace: true })}
      />
      {rows.length ? (
        <CEETournamentRosterTable
          members={rows}
          onEdit={({ id }, event) =>
            setEditing({ open: true, origin: originOfEvent(event), memberId: id })
          }
        />
      ) : null}
      {everyone && !view.players.length ? (
        <CEETournamentEmpty
          icon={Users}
          action={
            <Button variant="outline" onClick={onAdd}>
              <UserPlus aria-hidden="true" />
              把名单贴进来
            </Button>
          }
        >
          还没有选手。可以把名单直接贴进来，也可以等人报名，或者发邀请码。
        </CEETournamentEmpty>
      ) : rows.length ? null : (
        <CEETournamentEmpty icon={SearchX}>没有找到这样的人。</CEETournamentEmpty>
      )}
      <CEETournamentMemberDialog
        open={editing.open}
        origin={editing.origin}
        memberId={editing.memberId}
        onClose={() => setEditing((current) => ({ ...current, open: false }))}
      />
    </div>
  );
}
