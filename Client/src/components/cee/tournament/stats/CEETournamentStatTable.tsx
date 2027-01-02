import { Fragment, useState, type MouseEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown } from "lucide-react";
import type { CEETournamentStarTitle } from "@bakagame/shared";
import { RankMark } from "@/components/common/RankMark";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Hint } from "@/components/ui/Tooltip";
import { playerRelayout } from "@/lib/motion/Choreography";
import { fadeSwap, readoutSwap } from "@/lib/motion/NamedMoves";
import {
  METRIC_HINT,
  METRIC_SHORT,
  METRIC_TEXT,
  metricOf,
  rankFloor,
  rankRows,
  ratingName,
  teamworkCounts,
  type MetricBoard,
  type MetricBoards,
  type Ranked,
  type StatMetric,
  type StatRow,
} from "@/lib/tournament/Stats";
import { cn } from "@/lib/Utils";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { CEETournamentStarMark } from "../stars/CEETournamentStarMark";
import { CEETournamentMetricValue } from "./CEETournamentMetricValue";
import "../CEETournament.css";

/** 先列这么多行，再多要点一下。 */
const SHOWN = 30;

/** 队员的范围冲突合计，按人题算，不点出是谁。没记录和没机会分开说；窄处在中间换行，数字不截断。 */
function TeamConflicts({ stats }: { stats: StatRow["stats"] }) {
  const counts = teamworkCounts(stats);
  const text = !counts
    ? "没有记录"
    : counts.comparable
      ? `${counts.conflicts} / ${counts.comparable} 人题`
      : "没有可比的题";
  return (
    <span className="block text-xs text-muted-foreground">
      <span className="inline-block">范围冲突</span> <span className="inline-block">{text}</span>
    </span>
  );
}

function Row({
  ranked: { row, rank },
  metrics,
  sort,
  nthOf,
  own,
  star,
  conflicts,
  onOpen,
}: {
  ranked: Ranked;
  metrics: readonly StatMetric[];
  sort: StatMetric;
  nthOf: (metric: StatMetric) => number | undefined;
  own: boolean;
  star: CEETournamentStarTitle | undefined;
  /** 名字下面写范围冲突的合计；只有新版的队伍榜写。 */
  conflicts: boolean;
  onOpen?: (row: StatRow, event: MouseEvent) => void;
}) {
  const name = (
    // 窄处放不下时小牌换到下一行，先让名字写全。
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
      <span className="max-w-full truncate font-serif text-base font-semibold">{row.name}</span>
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
        {conflicts ? <TeamConflicts stats={row.stats} /> : null}
      </th>
      <td className="px-2 text-right text-muted-foreground max-sm:hidden">{row.matches}</td>
      <td className="px-2 text-right text-muted-foreground">{row.stats.questions}</td>
      {metrics.map((metric) => (
        <td
          key={metric}
          data-nth={nthOf(metric)}
          className={cn(
            "px-2 text-right",
            metric === sort ? "text-base font-semibold" : "text-muted-foreground"
          )}
        >
          <CEETournamentMetricValue metric={metric} value={metricOf(row, metric)} />
        </td>
      ))}
    </motion.tr>
  );
}

/**
 * 数据榜：平均与次数各一张，按哪一项排就在哪一张。点表头按那一项从高到低排，行跟着换位置，
 * 表上方写着这一项是什么。窄处只留 Rating 与正在看的一项，用下拉换；宽一些依次多放几项。
 */
export function CEETournamentStatTable({
  rows,
  unit,
  modern,
  boards,
  sort: wanted,
  onSort,
  own,
  stars,
  onOpen,
}: {
  rows: readonly StatRow[];
  unit: "选手" | "队伍";
  /** 用的是 Rating1.1：表上方与下拉里写明版本。 */
  modern: boolean;
  boards: MetricBoards;
  /** 按哪一项排；两张表都没有的一项按 Rating 排。 */
  sort: StatMetric;
  onSort: (metric: StatMetric) => void;
  own: ReadonlySet<string>;
  /** 谁评上了 MVP 或 EVP；队伍榜不用。 */
  stars?: ReadonlyMap<string, CEETournamentStarTitle>;
  onOpen?: (row: StatRow, event: MouseEvent) => void;
}) {
  const [picked, setPicked] = useState<MetricBoard>("average");
  const other = picked === "average" ? "count" : "average";
  // Rating 两张都有，停在原来那张；别的项只在其中一张。
  const board = !boards[picked].includes(wanted) && boards[other].includes(wanted) ? other : picked;
  const metrics = boards[board];
  const sort = metrics.includes(wanted) ? wanted : "rating";
  const [all, setAll] = useState(false);
  const ranked = rankRows(rows, sort);
  const floor = rankFloor(rows, sort);
  const shown = all ? ranked : ranked.slice(0, SHOWN);
  const beside = sort === "rating" ? metrics.find((metric) => metric !== "rating") : sort;
  /** 地方不够时第几个放出来；Rating 与正在看的一项总在。 */
  const nthOf = (metric: StatMetric) => {
    if (metric === "rating" || metric === beside) return undefined;
    return metrics.filter((each) => each !== "rating" && each !== beside).indexOf(metric) + 3;
  };
  const textOf = (metric: StatMetric) =>
    metric === "rating" ? ratingName(modern) : METRIC_TEXT[metric];
  return (
    <div className="cee-stat-board space-y-3 font-ui">
      <div className="cee-stat-picker flex items-center gap-3">
        <span className="text-sm text-muted-foreground">排名看</span>
        <Select value={sort} onValueChange={(value) => onSort(value as StatMetric)}>
          <SelectTrigger aria-label="按哪一项排名" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[...new Set([...boards.average, ...boards.count])].map((metric) => (
              <SelectItem key={metric} value={metric}>
                {textOf(metric)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="cee-stat-boards">
        <SegmentedControl
          size="sm"
          aria-label="看平均还是看次数"
          value={board}
          options={[
            { value: "average", label: "平均每题" },
            { value: "count", label: "累计次数" },
          ]}
          onValueChange={(value) => {
            const next = value as MetricBoard;
            setPicked(next);
            onSort(next === "count" ? boards.count[1]! : "rating");
          }}
        />
      </div>
      <div className="relative">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div
            key={board}
            variants={fadeSwap}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <table className="cee-stat-table w-full table-fixed text-sm tabular-nums">
              <caption className="pb-3 text-left text-muted-foreground">
                <AnimatePresence initial={false} mode="popLayout">
                  <motion.span key={sort} {...readoutSwap} className="block">
                    <span className="font-semibold text-foreground">{textOf(sort)}</span>：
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
                      data-nth={nthOf(metric)}
                      className="cee-stat-cell px-2 pb-2 text-right font-normal"
                    >
                      <Hint label={METRIC_HINT[metric]}>
                        <button
                          type="button"
                          className={cn(
                            "relative cursor-pointer text-balance transition-colors hover:text-foreground",
                            metric === sort && "text-foreground"
                          )}
                          onClick={() => {
                            setPicked(board);
                            onSort(metric);
                          }}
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
                      nthOf={nthOf}
                      own={own.has(entry.row.id)}
                      star={stars?.get(entry.row.id)}
                      conflicts={modern && unit === "队伍"}
                      onOpen={onOpen}
                    />
                  </Fragment>
                ))}
              </tbody>
            </table>
          </motion.div>
        </AnimatePresence>
      </div>
      {ranked.length > shown.length ? (
        <Button variant="outline" className="w-full" onClick={() => setAll(true)}>
          显示全部 {ranked.length} 名
        </Button>
      ) : null}
    </div>
  );
}
