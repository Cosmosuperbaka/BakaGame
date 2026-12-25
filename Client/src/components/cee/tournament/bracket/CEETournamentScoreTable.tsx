import { Fragment } from "react";
import { motion } from "framer-motion";
import type { CEETournamentStage } from "@bakagame/shared";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { playerRelayout } from "@/lib/motion/Choreography";
import { TOURNAMENT_UNIT_TEXT } from "@/lib/tournament/Labels";
import { cn } from "@/lib/Utils";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { useCEETournamentScope } from "../CEETournamentScope";
import { useCEEEntrantSpotlight } from "./UseCEEEntrantSpotlight";

export interface ScoreColumn<Row> {
  header: string;
  value: (row: Row) => string | number;
  /** 排名次先看的那一列。 */
  strong?: boolean;
  className?: string;
}
export interface ScoreTail {
  text: string;
  /** exit：定下来有去处；out：定下来没有去处，整行变淡；plain：还会变，或只是一句备注。 */
  tone: "exit" | "out" | "plain";
}

/** 一个阶段的积分榜：名次、名字、几列数字，最右一列写去向或备注；某一名下面可以画一道虚线，写明从这里分开。 */
export function CEETournamentScoreTable<Row extends { entrantId: string }>({
  label,
  unit,
  columns,
  rows,
  ranked,
  lines,
  tail,
}: {
  label: string;
  unit: CEETournamentStage["unit"];
  columns: readonly ScoreColumn<Row>[];
  /** 已按名次排好。 */
  rows: readonly Row[];
  /** 一场都没打完时谁也没有名次。 */
  ranked: boolean;
  /** 第几名下面画线、写什么。 */
  lines: ReadonlyMap<number, string>;
  tail: { header: string; of: (row: Row) => ScoreTail | null } | null;
}) {
  const { entrants, own } = useCEETournamentScope();
  const [, ref] = useScrollFade<HTMLDivElement>("x");
  const spotlight = useCEEEntrantSpotlight<HTMLTableSectionElement>();
  const cell = "px-2 py-2 text-center whitespace-nowrap tabular-nums";
  return (
    <div className="isolate font-ui">
      <div ref={ref} className="scrollbar-hidden scroll-fade-x">
        <table aria-label={label} className="w-full border-b text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="w-10 px-2 py-2 text-center font-medium whitespace-nowrap">
                名次
              </th>
              <th scope="col" className="min-w-18 px-2 py-2 text-left font-medium">
                {TOURNAMENT_UNIT_TEXT[unit]}
              </th>
              {columns.map(({ header, className }) => (
                <th key={header} scope="col" className={cn(cell, "font-medium", className)}>
                  {header}
                </th>
              ))}
              {tail ? (
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  {tail.header}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className="cee-spotlight" {...spotlight}>
            {rows.map((row, index) => {
              const rank = index + 1;
              const line = lines.get(rank);
              const end = tail?.of(row);
              return (
                <Fragment key={row.entrantId}>
                  <motion.tr
                    layout="position"
                    transition={playerRelayout}
                    data-entrant={row.entrantId}
                    className={cn(
                      index > 0 && !lines.has(index) && "border-t",
                      end?.tone === "out" && "text-muted-foreground"
                    )}
                  >
                    <td className="relative px-2 py-2 text-center font-serif text-muted-foreground tabular-nums">
                      {own.has(row.entrantId) ? (
                        <CEETournamentOwnMark className="inset-y-1 left-0" />
                      ) : null}
                      {ranked ? rank : "–"}
                    </td>
                    <th
                      scope="row"
                      className="max-w-48 truncate px-2 py-2 text-left font-serif text-base font-semibold"
                    >
                      {entrants.get(row.entrantId)?.name}
                    </th>
                    {columns.map(({ header, value, strong, className }) => (
                      <td
                        key={header}
                        className={cn(
                          cell,
                          strong ? "font-serif text-lg font-semibold" : "text-muted-foreground",
                          className
                        )}
                      >
                        {value(row)}
                      </td>
                    ))}
                    {tail ? (
                      <td
                        className={cn(
                          "max-w-48 truncate px-2 py-2 text-right text-xs",
                          end?.tone === "exit" ? "text-success" : "text-muted-foreground"
                        )}
                      >
                        {end?.text}
                      </td>
                    ) : null}
                  </motion.tr>
                  {line ? (
                    <tr className="text-xs text-muted-foreground">
                      <td colSpan={columns.length + (tail ? 3 : 2)} className="px-2 pb-1.5">
                        <span className="block border-t border-dashed border-foreground/30 pt-1.5">
                          {line}
                        </span>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
