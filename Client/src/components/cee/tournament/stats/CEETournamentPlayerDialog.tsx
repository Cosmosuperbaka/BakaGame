import { motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import type { CEETournamentStarTitle } from "@bakagame/shared";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import type { OriginPoint } from "@/lib/motion/Origin";
import { spring } from "@/lib/motion/Transitions";
import { matchEntrants } from "@/lib/tournament/Entrants";
import { locateMatch } from "@/lib/tournament/Locate";
import {
  METRIC_TEXT,
  metricOf,
  metricValue,
  playerMatches,
  RATING_PARTS,
  ratingParts,
  type StatMatch,
  type StatRow,
} from "@/lib/tournament/Stats";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStarMark } from "../stars/CEETournamentStarMark";
import { CEETournamentMetricValue } from "./CEETournamentMetricValue";
import "../CEETournament.css";

/** 横条画到平均的两倍为止，中间那道细线就是平均。 */
const FULL = 2;

function Bar({ ratio }: { ratio: number }) {
  return (
    <span aria-hidden="true" className="cee-bar">
      <motion.span
        className="cee-bar-fill"
        style={{ width: `${(Math.min(ratio, FULL) / FULL) * 100}%` }}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={spring.settle}
      />
    </span>
  );
}

function Parts({ row, rows }: { row: StatRow; rows: readonly StatRow[] }) {
  return (
    <section aria-label="Rating 的五项构成" className="space-y-2">
      <h3 className="text-sm font-semibold">Rating 的五项构成</h3>
      <dl className="space-y-1.5 font-ui text-sm tabular-nums">
        {ratingParts(row, rows).map(({ part, ratio }) => (
          <div key={part} className="cee-part items-center">
            <dt className="text-muted-foreground">{RATING_PARTS[part].name}</dt>
            <dd className="contents">
              <Bar ratio={ratio} />
              <span className="text-right">{ratio.toFixed(2)}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">竖线是所有人的平均 1.00。</p>
    </section>
  );
}

function Played({
  memberId,
  matches,
  onMatch,
}: {
  memberId: string;
  matches: readonly StatMatch[];
  onMatch: (matchId: string) => void;
}) {
  const { view, entrants } = useCEETournamentScope();
  return (
    <section aria-label="逐场表现" className="space-y-2">
      <h3 className="text-sm font-semibold">逐场表现</h3>
      <ul className="divide-y border-y font-ui text-sm tabular-nums">
        {playerMatches(memberId, matches).map(({ match: { match, questions }, line }) => {
          const place = locateMatch(view, { nodeId: match.nodeId, matchId: match.id });
          const rivals = matchEntrants(match, entrants).filter(({ id }) => id !== line.entrantId);
          return (
            <li key={match.id}>
              <button
                type="button"
                className="cee-played w-full cursor-pointer items-center py-2 text-left transition-colors hover:bg-primary/5"
                onClick={() => onMatch(match.id)}
              >
                <span className="min-w-0">
                  <span className="block truncate">
                    {rivals.length === 1 ? `对 ${rivals[0]!.name}` : `${rivals.length + 1} 方混战`}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {place?.full ?? match.title}，{questions} 题猜中 {line.hits}
                  </span>
                </span>
                <Bar ratio={line.rating} />
                <span className="text-right font-semibold">
                  <CEETournamentMetricValue metric="rating" value={line.rating} />
                </span>
                <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const FACTS = ["hits", "hitRate", "push", "helpRate"] as const;

/** 一名选手的详细数据：综合表现、五项构成与打过的每一场。 */
export function CEETournamentPlayerDialog({
  open,
  row,
  rank,
  star,
  rows,
  matches,
  origin,
  onClose,
  onMatch,
}: {
  open: boolean;
  row: StatRow | null;
  /** 题数还少的没有名次。 */
  rank: number | null;
  star: CEETournamentStarTitle | undefined;
  rows: readonly StatRow[];
  matches: readonly StatMatch[];
  origin: OriginPoint | null;
  onClose: () => void;
  onMatch: (matchId: string) => void;
}) {
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent>
        {row ? (
          <div className="grid grid-cols-1 gap-5">
            <div className="flex items-end gap-4 pr-8">
              <div className="min-w-0 flex-1">
                <DialogTitle className="flex items-center gap-2 font-serif text-2xl">
                  <span className="truncate">{row.name}</span>
                  {star ? <CEETournamentStarMark title={star} /> : null}
                </DialogTitle>
                <DialogDescription>
                  {[row.note, `打了 ${row.matches} 场`, `${row.stats.questions} 题`]
                    .filter(Boolean)
                    .join(" · ")}
                </DialogDescription>
              </div>
              <p className="shrink-0 text-right font-ui">
                <span className="block text-xs text-muted-foreground">
                  {rank === null ? "Rating，题数还少" : `Rating 第 ${rank} 名`}
                </span>
                <span className="block font-serif text-4xl leading-none font-semibold tabular-nums">
                  <CEETournamentMetricValue metric="rating" value={row.rating} />
                </span>
              </p>
            </div>
            <dl className="grid grid-cols-4 gap-3 border-y py-3 font-ui">
              {FACTS.map((metric) => (
                <div key={metric} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{METRIC_TEXT[metric]}</dt>
                  <dd className="text-base font-semibold tabular-nums">
                    {metricValue(metric, metricOf(row, metric))}
                  </dd>
                </div>
              ))}
            </dl>
            <Parts row={row} rows={rows} />
            <Played memberId={row.id} matches={matches} onMatch={onMatch} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
