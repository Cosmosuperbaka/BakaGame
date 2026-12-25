import { useState } from "react";
import { Link2, Lock, type LucideIcon, Plus, SearchX, Trophy } from "lucide-react";
import type { AdminTournament, CEETournamentPhase } from "@bakagame/shared";
import {
  AdminLedger,
  AdminLedgerRow,
  AdminLedgerSkeleton,
  AdminPanelHeader,
  AdminSearchField,
  AdminSegmentedFilter,
  Pager,
  QueryState,
  RowButton,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { TournamentDialog } from "@/components/admin/TournamentDialog";
import { CEETournamentOfficialMark } from "@/components/cee/tournament/CEETournamentOfficialMark";
import { CEETournamentEmpty } from "@/components/cee/tournament/CEETournamentShell";
import { Badge, type BadgeProps } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { useAdminList, useDebouncedValue } from "@/hooks/UseAdminList";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { knownOption, useTabFilters } from "@/hooks/UseTabJump";
import { formatDay } from "@/lib/AdminFormat";
import { ADMIN_PAGE_SIZE, adminQueries } from "@/lib/AdminQueries";
import { chronicleYear } from "@/lib/tournament/Chronicle";
import { TOURNAMENT_PHASE_TEXT, TOURNAMENT_VISIBILITY_TEXT } from "@/lib/tournament/Labels";

type Group = "all" | "current" | "finished" | "official";

const GROUPS: Array<{ value: Group; label: string }> = [
  { value: "all", label: "全部" },
  { value: "current", label: "没结束" },
  { value: "finished", label: TOURNAMENT_PHASE_TEXT.finished },
  { value: "official", label: "官方" },
];
const GROUP_FILTERS = {
  all: {},
  current: { finished: false },
  finished: { finished: true },
  official: { official: true },
} as const;

const PHASE_VARIANT: Record<CEETournamentPhase, BadgeProps["variant"]> = {
  upcoming: "upcoming",
  running: "active",
  finished: "subtle",
};
const HIDDEN_ICON: Record<Exclude<AdminTournament["visibility"], "public">, LucideIcon> = {
  link: Link2,
  members: Lock,
};

/** 不公开的赛事也列在这里，标出来免得以为大家都看得到。 */
function HiddenMark({ visibility }: { visibility: AdminTournament["visibility"] }) {
  if (visibility === "public") return null;
  const Icon = HIDDEN_ICON[visibility];
  const label = TOURNAMENT_VISIBILITY_TEXT[visibility];
  return (
    <Hint label={label}>
      <span role="img" aria-label={label} className="relative shrink-0 text-muted-foreground">
        <Icon aria-hidden="true" className="size-3.5" />
      </span>
    </Hint>
  );
}

function TournamentRow({
  tournament: { title, official, visibility, phase, owner, players, startAt, chronicle },
  onOpen,
}: {
  tournament: AdminTournament;
  onOpen: () => void;
}) {
  // 当年只记下是哪一年的，不拿占位的日子充数。
  const year = chronicle?.precision === "year";
  return (
    <AdminLedgerRow>
      <div className="flex min-w-0 items-center gap-2 max-md:col-span-full">
        <RowButton onClick={onOpen} className="break-words">
          {title}
        </RowButton>
        {official ? <CEETournamentOfficialMark /> : null}
        <HiddenMark visibility={visibility} />
      </div>
      {/* 窄屏收成一行接在标题下面，宽屏各占一列。 */}
      <div className="col-span-full flex items-center gap-2 text-xs text-muted-foreground md:contents">
        <span>
          <Badge variant={PHASE_VARIANT[phase]} size="sm">
            {TOURNAMENT_PHASE_TEXT[phase]}
          </Badge>
        </span>
        <span className="min-w-0 flex-1 truncate">
          {owner ? (
            <>
              {owner.name}
              <span className="md:hidden"> 主办</span>
            </>
          ) : (
            "主办者已注销"
          )}
        </span>
        {/* 窄屏放不下四样，人数点开就有。 */}
        <span className="tabular-nums max-md:hidden md:text-right">{players}</span>
        <span className="tabular-nums md:text-right">
          {year ? chronicleYear(Date.parse(startAt)) : formatDay(startAt)}
          {year ? null : <span className="md:hidden">开始</span>}
        </span>
      </div>
    </AdminLedgerRow>
  );
}

/** 赛事：全站的都在这里，没公开的也看得到；能新建、改信息、标官方、换创建者和删除。 */
export function TournamentsPanel() {
  const [keyword, setKeyword] = useState("");
  const [filters, setFilters] = useTabFilters("tournaments", { group: "all" });
  const group = knownOption(GROUPS, filters.group, "all");
  // `tournament` 为空就是新建一个。
  const dialog = usePanelDialog<{ tournament: AdminTournament | null }>();
  const query = useDebouncedValue(keyword.trim());
  const list = useAdminList({
    query: adminQueries.tournaments,
    filters: { ...(query ? { query } : {}), ...GROUP_FILTERS[group] },
    limit: ADMIN_PAGE_SIZE,
    fallback: "赛事没有读出来",
  });
  const { items } = list;
  const filtered = Boolean(query) || group !== "all";
  return (
    <div>
      <AdminPanelHeader
        title="赛事"
        count={list.count}
        query={list.query}
        crowded
        action={
          <Button type="button" size="sm" onClick={() => dialog.show({ tournament: null })}>
            <Plus />
            新建赛事
          </Button>
        }
      >
        <AdminSegmentedFilter
          label="看哪些赛事"
          value={group}
          options={GROUPS}
          onChange={(value) => setFilters({ group: value })}
        />
        <AdminSearchField label="赛事名称或编号" value={keyword} onChange={setKeyword} />
      </AdminPanelHeader>
      <SwitchingContent query={list.query}>
        <QueryState query={list.query} skeleton={<AdminLedgerSkeleton rows={8} />} />
        {list.query.data !== null && !items.length ? (
          <CEETournamentEmpty
            icon={filtered ? SearchX : Trophy}
            action={
              filtered ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setKeyword("");
                    setFilters({ group: "all" });
                  }}
                >
                  清除筛选
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => dialog.show({ tournament: null })}
                >
                  新建赛事
                </Button>
              )
            }
          >
            {filtered ? "没有找到这样的赛事。" : "还没有办过赛事。"}
          </CEETournamentEmpty>
        ) : null}
        {items.length ? (
          <AdminLedger
            label="赛事"
            columns="minmax(0,2fr) auto minmax(0,1fr) auto auto"
            head={
              <>
                <span>赛事</span>
                <span>状态</span>
                <span>主办</span>
                <span className="text-right">选手</span>
                <span className="text-right">开始</span>
              </>
            }
            className="md:gap-x-6"
          >
            {items.map((tournament) => (
              <TournamentRow
                key={tournament.id}
                tournament={tournament}
                onOpen={() => dialog.show({ tournament })}
              />
            ))}
          </AdminLedger>
        ) : null}
      </SwitchingContent>
      <Pager {...list.pager} />
      {dialog.value ? (
        <TournamentDialog
          key={dialog.key}
          tournament={dialog.value.tournament}
          onClose={dialog.close}
        />
      ) : null}
    </div>
  );
}
