import { useMemo, useState, type MouseEvent } from "react";
import { ChartColumn } from "lucide-react";
import type { CEETournamentStatsView } from "@bakagame/shared";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import type { OriginPoint } from "@/lib/motion/Origin";
import { tournamentWatchPath } from "@/lib/tournament/Labels";
import { starTitles } from "@/lib/tournament/Stars";
import {
  PLAYER_METRICS,
  PLAYER_METRICS_11,
  playerRows,
  rankRows,
  STAT_METRICS,
  statLeaders,
  statMatches,
  TEAM_METRICS,
  TEAM_METRICS_11,
  teamRows,
  usesRating11,
  type StatMetric,
  type StatRow,
} from "@/lib/tournament/Stats";
import { CEETournamentMatchBests } from "./CEETournamentMatchBests";
import { CEETournamentPanel } from "../CEETournamentPanel";
import { CEETournamentPlayerDialog } from "./CEETournamentPlayerDialog";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty, CEETournamentSection } from "../CEETournamentShell";
import { CEETournamentStatFilters } from "./CEETournamentStatFilters";
import { CEETournamentStatLeaders } from "./CEETournamentStatLeaders";
import { CEETournamentStatTable } from "./CEETournamentStatTable";

const EVERY = "all";
const LEADERS = ["rating", "hitRate", "swing", "speed", "firsts", "soles"] as const;
const LEADERS_11 = [
  "rating",
  "resultIndex",
  "progressIndex",
  "speedIndex",
  "setupIndex",
  "firsts",
] as const;

function Stats({ data }: { data: CEETournamentStatsView }) {
  const { view, entrants, own } = useCEETournamentScope();
  const navigate = usePageNavigate();
  const [params, setParams] = useTabSearchParams();
  const [detail, setDetail] = useState<{
    open: boolean;
    id: string;
    origin: OriginPoint | null;
  } | null>(null);
  const every = useMemo(() => statMatches(view, data), [view, data]);
  const stages = view.stages.filter(({ id }) => every.some(({ stage }) => stage?.id === id));
  const chosen = params.get("stage");
  const stage = stages.some(({ id }) => id === chosen) ? chosen : EVERY;
  const matches = useMemo(
    () => (stage === EVERY ? every : every.filter((match) => match.stage?.id === stage)),
    [every, stage]
  );
  const players = useMemo(() => playerRows(matches, entrants, view), [matches, entrants, view]);
  const teams = useMemo(() => teamRows(matches, view), [matches, view]);
  const stars = useMemo(() => starTitles(view), [view]);
  // 用哪一版只看数据里有没有四项总量，不看是哪一届、什么时候打的。
  const modern = useMemo(() => usesRating11(matches.flatMap(({ lines }) => lines)), [matches]);
  if (!every.length)
    return (
      <CEETournamentEmpty icon={ChartColumn}>
        打完第一场对局，这里就有每名选手的数据。
      </CEETournamentEmpty>
    );
  const sort = STAT_METRICS.find((metric) => metric === params.get("sort")) ?? "rating";
  const board = teams.length > 1 && params.get("board") === "team" ? "team" : "player";
  const choose = (key: string, value: string | null) =>
    setParams(
      (current) => {
        if (value === null) current.delete(key);
        else current.set(key, value);
        return current;
      },
      { replace: true }
    );
  const chooseSort = (metric: StatMetric) => choose("sort", metric === "rating" ? null : metric);
  const open = (row: StatRow, event: MouseEvent) =>
    setDetail({ open: true, id: row.id, origin: originOfEvent(event) });
  const watch = (matchId: string) => void navigate(tournamentWatchPath(view.id, matchId));
  const row = players.find(({ id }) => id === detail?.id) ?? null;
  return (
    <div className="space-y-8">
      <CEETournamentStatFilters modern={modern}>
        {teams.length > 1 ? (
          <SegmentedControl
            aria-label="看选手还是队伍"
            value={board}
            options={[
              { value: "player", label: "选手" },
              { value: "team", label: "队伍" },
            ]}
            onValueChange={(value) => choose("board", value === "team" ? value : null)}
          />
        ) : null}
        {stages.length > 1 ? (
          <Select
            value={stage ?? EVERY}
            onValueChange={(value) => choose("stage", value === EVERY ? null : value)}
          >
            <SelectTrigger aria-label="看哪个阶段" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EVERY}>全部阶段</SelectItem>
              {stages.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <p className="font-ui text-sm text-muted-foreground tabular-nums">
          {matches.length} 场，
          {matches.reduce((total, { questions }) => total + questions, 0)} 题
        </p>
      </CEETournamentStatFilters>
      {board === "player" ? (
        <CEETournamentStatLeaders
          key={stage}
          leaders={statLeaders(players, modern ? LEADERS_11 : LEADERS, 3)}
          modern={modern}
          onOpen={open}
        />
      ) : null}
      {board === "team" ? (
        <CEETournamentStatTable
          key="team"
          rows={teams}
          unit="队伍"
          modern={modern}
          boards={modern ? TEAM_METRICS_11 : TEAM_METRICS}
          sort={sort}
          onSort={chooseSort}
          own={own}
        />
      ) : (
        <CEETournamentStatTable
          key="player"
          rows={players}
          unit="选手"
          modern={modern}
          boards={modern ? PLAYER_METRICS_11 : PLAYER_METRICS}
          sort={sort}
          onSort={chooseSort}
          own={own}
          stars={stars}
          onOpen={open}
        />
      )}
      <CEETournamentSection title="每场最佳">
        <CEETournamentMatchBests key={stage} matches={matches} onMatch={watch} />
      </CEETournamentSection>
      <CEETournamentPlayerDialog
        open={detail?.open ?? false}
        row={row}
        rank={rankRows(players, "rating").find((entry) => entry.row === row)?.rank ?? null}
        star={row ? stars.get(row.id) : undefined}
        rows={players}
        matches={matches}
        origin={detail?.origin ?? null}
        onClose={() => setDetail((current) => current && { ...current, open: false })}
        onMatch={watch}
      />
    </div>
  );
}

/** 数据：各项领跑、选手榜与队伍榜、每场最佳。打完一场就多一场，表演赛不算。 */
export function CEETournamentStatsTab() {
  return <CEETournamentPanel panel="stats">{(data) => <Stats data={data} />}</CEETournamentPanel>;
}
