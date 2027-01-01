import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentPackedStats } from "@bakagame/shared";
import { unpackCEETournamentLines } from "@bakagame/shared/values";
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
  metricValue,
  type MatchStatTeam,
  type StatRow,
} from "@/lib/tournament/Stats";
import { CEETournamentMetricValue } from "./CEETournamentMetricValue";
import "../CEETournament.css";

function Lines({
  rows,
  best,
  team,
  empty,
  subNoteOf,
}: {
  rows: StatRow[];
  best: string;
  team?: MatchStatTeam;
  /** 一个作答的人都没有时写的话。 */
  empty: string;
  subNoteOf?: (memberId: string) => string | undefined;
}) {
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
          <th scope="col" className="cee-line-swing pb-1.5 text-right font-normal">
            {METRIC_SHORT.swing}
          </th>
          <th scope="col" className="cee-line-cell cee-line-push pb-1.5 text-right font-normal">
            {METRIC_SHORT.push}
          </th>
          <th scope="col" className="cee-line-cell pb-1.5 text-right font-normal">
            {METRIC_SHORT.rating}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.length ? null : (
          <tr className="border-b">
            <td colSpan={5} className="py-3 text-muted-foreground">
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
              <td className="text-right">
                <CEETournamentMetricValue metric="swing" value={metricOf(row, "swing")} />
              </td>
              <td className="cee-line-push text-right text-muted-foreground">
                {metricValue("push", metricOf(row, "push"))}
              </td>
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
  const best = bestLine({ lines })?.memberId ?? "";
  const over = finished || (game && game !== stats.games.at(-1));
  const empty = over ? `${game ? "这一局" : "整场"}没有作答` : "还没有作答";
  // 队员和替补都以本场统计行中的参赛方为准，赛后换队不改写历史。
  const groups = teams?.map((team) => ({
    team,
    lines: lines.filter(({ entrantId }) => entrantId === team.id),
  })) ?? [{ team: undefined, lines }];
  return (
    <div className="cee-match-stats space-y-3">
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
                best={best}
                team={team}
                empty={empty}
                subNoteOf={subNoteOf}
              />
            ))}
          </motion.div>
        </AnimatePresence>
      </div>
      {/* 题难的一场人人都低：不说明拿什么当 1.00，最佳的 0.9 会被当成算错了。 */}
      <p className="font-ui text-xs text-muted-foreground">
        Rating 的 1.00 是{exhibition ? "这一场" : "同阶段打到这一场为止"}的平均水平。
      </p>
    </div>
  );
}
