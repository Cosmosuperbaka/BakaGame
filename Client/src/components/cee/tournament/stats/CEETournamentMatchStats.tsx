import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentPackedStats } from "@bakagame/shared";
import {
  CEE_TOURNAMENT_RATING_11_VERSION,
  unpackCEETournamentLines,
} from "@bakagame/shared/values";
import { Badge } from "@/components/ui/Badge";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useActiveTabIntoView, useScrollFade } from "@/hooks/UseScrollFade";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import {
  bestLine,
  highlights,
  matchRows,
  METRIC_SHORT,
  metricOf,
  RATING_INDICES,
  ratingName,
  usesRating11,
  type MatchStatTeam,
  type StatMetric,
  type StatRow,
} from "@/lib/tournament/Stats";
import { cn } from "@/lib/Utils";
import { CEETournamentMetricValue } from "./CEETournamentMetricValue";
import "../CEETournament.css";

interface Column {
  metric: StatMetric;
  className?: string;
  /** 放不下时先收起来。 */
  spare?: boolean;
}
/** 猜中与 Rating 之间的几列：旧版是摆动与推进，新版是四项指数。 */
const COLUMNS: readonly Column[] = [
  { metric: "swing", className: "cee-line-swing" },
  { metric: "push", className: "cee-line-cell", spare: true },
];
const COLUMNS_11: readonly Column[] = RATING_INDICES.map(({ index }, place) => ({
  metric: index,
  className: "cee-line-index",
  spare: place > 1,
}));

function Lines({
  rows,
  modern,
  best,
  team,
  empty,
  subNoteOf,
}: {
  rows: StatRow[];
  /** 整张表都是 Rating1.1 的数据。 */
  modern: boolean;
  best: string;
  team?: MatchStatTeam;
  /** 一个作答的人都没有时写的话。 */
  empty: string;
  subNoteOf?: (memberId: string) => string | undefined;
}) {
  const columns = modern ? COLUMNS_11 : COLUMNS;
  return (
    <table
      aria-label={team?.name ?? "选手"}
      className="w-full table-fixed font-ui text-sm tabular-nums"
    >
      {team ? (
        <caption className="pb-2 text-left">
          <span className="flex items-baseline gap-2">
            {team.rank !== undefined ? (
              <span className="shrink-0 text-xs text-muted-foreground">第 {team.rank} 名</span>
            ) : null}
            <span className="min-w-0 break-all font-serif text-base font-semibold">
              {team.name}
            </span>
          </span>
        </caption>
      ) : null}
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th scope="col" className="pb-1.5 text-left font-normal">
            选手
          </th>
          <th scope="col" className="cee-line-cell pb-1.5 text-right font-normal">
            {METRIC_SHORT.hits}
          </th>
          {columns.map(({ metric, className, spare }) => (
            <th
              key={metric}
              scope="col"
              className={cn("pb-1.5 text-right font-normal", className, spare && "cee-line-spare")}
            >
              {METRIC_SHORT[metric]}
            </th>
          ))}
          <th
            scope="col"
            className={cn(
              "pb-1.5 text-right font-normal",
              modern ? "cee-line-version" : "cee-line-cell"
            )}
          >
            {ratingName(modern)}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.length ? null : (
          <tr className="border-b">
            <td colSpan={columns.length + 3} className="py-3 text-muted-foreground">
              {empty}
            </td>
          </tr>
        )}
        {rows.map((row) => {
          const subNote = subNoteOf?.(row.id);
          return (
            <tr key={row.id} className="border-b">
              <th scope="row" className="py-2 pr-2 text-left font-normal">
                <span className="flex flex-wrap items-center gap-x-1.5">
                  <span className="max-w-full truncate font-serif text-base font-semibold">
                    {row.name}
                  </span>
                  {subNote ? (
                    <span className="max-w-full break-all text-xs text-muted-foreground">
                      {subNote}
                    </span>
                  ) : null}
                  {row.id === best ? (
                    <Badge variant="active" size="xs" className="shrink-0">
                      最佳
                    </Badge>
                  ) : null}
                </span>
                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  {highlights(row.stats).map(({ name, value }) => (
                    <span key={name}>
                      {name} {value}
                    </span>
                  ))}
                </span>
              </th>
              <td className="text-right text-muted-foreground">
                {row.stats.hits}/{row.stats.questions}
              </td>
              {columns.map(({ metric, spare }) => (
                <td
                  key={metric}
                  className={cn("text-right text-muted-foreground", spare && "cee-line-spare")}
                >
                  <CEETournamentMetricValue metric={metric} value={metricOf(row, metric)} />
                </td>
              ))}
              <td className="text-right text-base font-semibold">
                <CEETournamentMetricValue metric="rating" value={row.rating} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const WHOLE = "all";

/** 看全场，还是单看其中一局。局数多、放不下时横滑。 */
function GamePicker({
  games,
  value,
  onChange,
}: {
  games: readonly number[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [scroller, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  useActiveTabIntoView(scroller, value);
  return (
    <div ref={scrollerRef} className="scrollbar-hidden scroll-fade-x">
      <div className="w-max">
        <SegmentedControl
          size="sm"
          aria-label="看哪一局"
          value={value}
          options={[
            { value: WHOLE, label: "全场" },
            ...games.map((game) => ({ value: String(game), label: `第 ${game} 局` })),
          ]}
          onValueChange={onChange}
        />
      </div>
    </div>
  );
}

/**
 * 团队赛按当场实际参赛方分表，个人赛一张表。每张表里按 Rating 从高到低。
 * 打了不止一局的，除了全场还能单看其中一局。
 * 转播会单独采集这一块，凭 `data-rating-version` 认版本：看着的各行都带新版数据才标。
 */
export function CEETournamentMatchStats({
  stats,
  teams,
  nameOf,
  subNoteOf,
  finished,
  exhibition,
}: {
  stats: CEETournamentPackedStats;
  /** 已按本场名次排好；个人赛没有队伍。 */
  teams: readonly MatchStatTeam[] | null;
  /** 查不到的是已经离开的人。 */
  nameOf: (memberId: string) => string | undefined;
  /** 替补选手旁附的替代说明（如 `代 雾切`），主名仍认实际参赛者。 */
  subNoteOf?: (memberId: string) => string | undefined;
  /** 已经有赛果；没有的还会随着每题结束更新。 */
  finished: boolean;
  exhibition: boolean;
}) {
  const [chosen, setChosen] = useState(WHOLE);
  const game = stats.games.find((entry) => String(entry.game) === chosen);
  const shown = game ? chosen : WHOLE;
  const lines = unpackCEETournamentLines((game ?? stats).lines);
  const modern = usesRating11(lines);
  const best = bestLine({ lines })?.memberId ?? "";
  const over = finished || (game && game !== stats.games.at(-1));
  const empty = over ? `${game ? "这一局" : "整场"}没有作答` : "还没有作答";
  // 队员和替补都以本场统计行中的参赛方为准，赛后换队不改写历史。
  const groups = teams?.map((team) => ({
    team,
    lines: lines.filter(({ entrantId }) => entrantId === team.id),
  })) ?? [{ team: undefined, lines }];
  return (
    <div
      className="cee-match-stats space-y-3"
      data-rating-version={modern ? CEE_TOURNAMENT_RATING_11_VERSION : undefined}
    >
      {stats.games.length ? (
        <GamePicker
          games={stats.games.map((entry) => entry.game)}
          value={shown}
          onChange={setChosen}
        />
      ) : null}
      <div className="relative">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div
            key={shown}
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="cee-lines items-start"
          >
            {groups.map(({ team, lines: own }) => (
              <Lines
                key={team?.id ?? "players"}
                rows={matchRows(own, nameOf, () => team?.name)}
                modern={modern}
                best={best}
                team={team}
                empty={empty}
                subNoteOf={subNoteOf}
              />
            ))}
          </motion.div>
        </AnimatePresence>
      </div>
      {/* 题难的一场人人都低：不说明拿什么当 1.00，最佳的 0.9 会被当成算错了。新版只跟本场的人比。 */}
      <p className="font-ui text-xs text-muted-foreground">
        {ratingName(modern)} 的 1.00 是{modern || exhibition ? "这一场" : "同阶段打到这一场为止"}
        的平均水平。
      </p>
    </div>
  );
}
