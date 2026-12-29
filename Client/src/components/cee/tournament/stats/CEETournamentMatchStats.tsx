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
  type StatRow,
} from "@/lib/tournament/Stats";
import { CEETournamentMetricValue } from "./CEETournamentMetricValue";
import "../CEETournament.css";

function Lines({
  rows,
  best,
  label,
  empty,
  subNoteOf,
}: {
  rows: StatRow[];
  best: string;
  label: string;
  /** 一个作答的人都没有时写的话。 */
  empty: string;
  subNoteOf?: (memberId: string) => string | undefined;
}) {
  return (
    <table aria-label={label} className="w-full table-fixed font-ui text-sm tabular-nums">
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th scope="col" className="pb-1.5 text-left font-normal">
            {label}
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
                    <span className="shrink-0 text-xs text-muted-foreground">{subNote}</span>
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
 * 一场里各人的数据：一对一按两边分开摆，混战按 Rating 排成一张。
 * 打了不止一局的，除了全场还能单看其中一局。
 */
export function CEETournamentMatchStats({
  stats,
  sides,
  nameOf,
  subNoteOf,
  finished,
  exhibition,
}: {
  stats: CEETournamentPackedStats;
  sides: readonly { id: string; name: string }[];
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
  const rows = matchRows(lines, nameOf, (id) => sides.find((side) => side.id === id)?.name);
  const best = bestLine({ lines })?.memberId ?? "";
  const over = finished || (game && game !== stats.games.at(-1));
  const empty = over ? `${game ? "这一局" : "整场"}没有作答` : "还没有作答";
  const sideOf = new Map(lines.map(({ memberId, entrantId }) => [memberId, entrantId]));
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
            className="cee-lines"
          >
            {sides.length > 2 ? (
              <Lines rows={rows} best={best} label="选手" empty={empty} subNoteOf={subNoteOf} />
            ) : (
              sides.map(({ id, name }) => (
                <Lines
                  key={id}
                  rows={rows.filter((row) => sideOf.get(row.id) === id)}
                  best={best}
                  label={name}
                  empty={empty}
                  subNoteOf={subNoteOf}
                />
              ))
            )}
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
