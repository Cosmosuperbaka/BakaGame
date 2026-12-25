import { Fragment, useState, type MouseEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown } from "lucide-react";
import type { CEETournamentMetric, CEETournamentStarTitle } from "@bakagame/shared";
import { RankMark } from "@/components/common/RankMark";
import { Button } from "@/components/ui/Button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Hint } from "@/components/ui/Tooltip";
import { playerRelayout } from "@/lib/motion/Choreography";
import { readoutSwap } from "@/lib/motion/NamedMoves";
import {
  METRIC_HINT,
  METRIC_SHORT,
  METRIC_TEXT,
  metricOf,
  metricUnit,
  rankFloor,
  rankRows,
  type Ranked,
  type StatRow,
} from "@/lib/tournament/Stats";
import { cn } from "@/lib/Utils";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { CEETournamentStarMark } from "../stars/CEETournamentStarMark";
import { CEETournamentMetricValue } from "./CEETournamentMetricValue";
import "../CEETournament.css";

/** 先列这么多行，再多要点一下。 */
const SHOWN = 30;
/** 摆不下全部各项时留着的几项，手机上还要再少。 */
const MEDIUM: readonly CEETournamentMetric[] = ["hits", "hitRate", "push", "firsts"];

function Row({
  ranked: { row, rank },
  metrics,
  sort,
  visibility,
  own,
  star,
  onOpen,
}: {
  ranked: Ranked;
  metrics: readonly CEETournamentMetric[];
  sort: CEETournamentMetric;
  visibility: (metric: CEETournamentMetric) => string | undefined;
  own: boolean;
  star: CEETournamentStarTitle | undefined;
  onOpen?: (row: StatRow, event: MouseEvent) => void;
}) {
  const name = (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate font-serif text-base font-semibold">{row.name}</span>
      {star ? <CEETournamentStarMark title={star} /> : null}
    </span>
  );
  return (
    <motion.tr
      layout="position"
      transition={playerRelayout}
      className={cn("relative border-b", onOpen && "transition-colors hover:bg-primary/5")}
    >
      <td className="relative w-14 py-2">
        {own ? <CEETournamentOwnMark /> : null}
        <span className="flex justify-center">
          {rank === null ? (
            <span className="text-muted-foreground">
              <span aria-hidden="true">–</span>
              <span className="sr-only">不排名次</span>
            </span>
          ) : (
            // 皇冠只给总的 Rating：单独一项常有好些人并列第一。
            <RankMark rank={rank} plain={sort !== "rating"} />
          )}
        </span>
      </td>
      <th scope="row" className="cee-stat-name px-2 py-2 text-left font-normal">
        {onOpen ? (
          // 整行都能点；读屏与键盘只有名字这一个按钮。
          <button
            type="button"
            aria-label={`${row.name}的详细数据`}
            aria-description={star}
            className="cee-row-button flex max-w-full cursor-pointer"
            onClick={(event) => onOpen(row, event)}
          >
            {name}
          </button>
        ) : (
          <span className="flex">{name}</span>
        )}
        {row.note ? (
          <span className="block truncate text-xs text-muted-foreground">{row.note}</span>
        ) : null}
      </th>
      <td className="px-2 text-right text-muted-foreground max-sm:hidden">{row.matches}</td>
      <td className="px-2 text-right text-muted-foreground">{row.stats.questions}</td>
      {metrics.map((metric) => (
        <td
          key={metric}
          className={cn(
            "px-2 text-right",
            metric === sort ? "text-base font-semibold" : "text-muted-foreground",
            visibility(metric)
          )}
        >
          <CEETournamentMetricValue metric={metric} value={metricOf(row, metric)} />
        </td>
      ))}
    </motion.tr>
  );
}

/**
 * 数据榜：点表头按那一项从高到低排，行跟着换位置，表上方写着这一项是什么。
 * 手机摆不下十来列，留 Rating 与正在看的一项，用下拉换；再宽一些多几项常看的。
 */
export function CEETournamentStatTable({
  rows,
  unit,
  metrics,
  sort: wanted,
  onSort,
  own,
  stars,
  onOpen,
}: {
  rows: readonly StatRow[];
  unit: "选手" | "队伍";
  metrics: readonly CEETournamentMetric[];
  /** 按哪一项排；这张表没有的一项按 Rating 排。 */
  sort: CEETournamentMetric;
  onSort: (metric: CEETournamentMetric) => void;
  own: ReadonlySet<string>;
  /** 谁评上了 MVP 或 EVP；队伍榜不用。 */
  stars?: ReadonlyMap<string, CEETournamentStarTitle>;
  onOpen?: (row: StatRow, event: MouseEvent) => void;
}) {
  const sort = metrics.includes(wanted) ? wanted : "rating";
  const [all, setAll] = useState(false);
  const ranked = rankRows(rows, sort);
  const floor = rankFloor(rows, sort);
  const shown = all ? ranked : ranked.slice(0, SHOWN);
  const beside = sort === "rating" ? metrics.find((metric) => metric !== "rating") : sort;
  const visibility = (metric: CEETournamentMetric) => {
    if (metric === "rating" || metric === beside) return undefined;
    return MEDIUM.includes(metric) ? "max-sm:hidden" : "cee-stat-extra";
  };
  return (
    <div className="space-y-3 font-ui">
      <div className="cee-stat-picker flex items-center gap-3">
        <span className="text-sm text-muted-foreground">排名看</span>
        <Select value={sort} onValueChange={(value) => onSort(value as CEETournamentMetric)}>
          <SelectTrigger aria-label="按哪一项排名" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {metrics.map((metric) => (
              <SelectItem key={metric} value={metric}>
                {METRIC_TEXT[metric]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <table className="cee-stat-table w-full table-fixed text-sm tabular-nums">
        <caption className="pb-3 text-left text-muted-foreground">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span key={sort} {...readoutSwap} className="block">
              <span className="font-semibold text-foreground">{METRIC_TEXT[sort]}</span>：
              {METRIC_HINT[sort]}
            </motion.span>
          </AnimatePresence>
        </caption>
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            <th scope="col" className="cee-stat-rank pb-2 text-center font-normal">
              名次
            </th>
            <th scope="col" className="cee-stat-name px-2 pb-2 text-left font-normal">
              {unit}
            </th>
            <th scope="col" className="w-14 px-2 pb-2 text-right font-normal max-sm:hidden">
              场次
            </th>
            <th scope="col" className="cee-stat-count px-2 pb-2 text-right font-normal">
              题数
            </th>
            {metrics.map((metric) => (
              <th
                key={metric}
                scope="col"
                aria-sort={metric === sort ? "descending" : undefined}
                className={cn(
                  "cee-stat-cell px-2 pb-2 text-right font-normal",
                  (metric === "rating" || metricUnit(metric)) && "cee-stat-wide",
                  visibility(metric)
                )}
              >
                <Hint label={METRIC_HINT[metric]}>
                  <button
                    type="button"
                    className={cn(
                      "relative cursor-pointer text-balance transition-colors hover:text-foreground",
                      metric === sort && "text-foreground"
                    )}
                    onClick={() => onSort(metric)}
                  >
                    {metric === sort ? (
                      <ArrowDown aria-hidden="true" className="cee-stat-arrow size-3" />
                    ) : null}
                    {METRIC_SHORT[metric]}
                  </button>
                </Hint>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((entry, index) => (
            <Fragment key={entry.row.id}>
              {entry.rank === null && shown[index - 1]?.rank !== null ? (
                <tr className="border-b">
                  <th
                    colSpan={3}
                    className="px-2 pt-5 pb-2 text-left text-xs font-normal text-muted-foreground"
                  >
                    题数不到 {floor}，只作参考
                  </th>
                </tr>
              ) : null}
              <Row
                ranked={entry}
                metrics={metrics}
                sort={sort}
                visibility={visibility}
                own={own.has(entry.row.id)}
                star={stars?.get(entry.row.id)}
                onOpen={onOpen}
              />
            </Fragment>
          ))}
        </tbody>
      </table>
      {ranked.length > shown.length ? (
        <Button variant="outline" className="w-full" onClick={() => setAll(true)}>
          显示全部 {ranked.length} 名
        </Button>
      ) : null}
    </div>
  );
}
