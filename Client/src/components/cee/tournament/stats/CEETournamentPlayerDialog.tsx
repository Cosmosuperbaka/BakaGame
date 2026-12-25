import { Fragment } from "react";
import { motion } from "framer-motion";
import { ChevronRight } from "lucide-react";
import type { CEETournamentStarTitle } from "@bakagame/shared";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import type { OriginPoint } from "@/lib/motion/Origin";
import { spring } from "@/lib/motion/Transitions";
import { matchEntrants } from "@/lib/tournament/Entrants";
import { locateMatch } from "@/lib/tournament/Locate";
import {
  METRIC_SHORT,
  metricOf,
  metricValue,
  PLAYER_METRICS,
  playerMatches,
  RATING_PARTS,
  ratingParts,
  rivalRating,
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

/** 五项各写两个数：他自己打出来的，和折进 Rating 的倍数；倍数和 Rating 一样补过几题平均。 */
function Parts({ row }: { row: StatRow }) {
  return (
    <section aria-label="Rating 的五项构成" className="space-y-2">
      <h3 className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
        Rating 的五项构成
        <span className="font-ui text-xs font-normal text-muted-foreground">
          竖线是平均 1.00，题少时往它靠
        </span>
      </h3>
      <dl className="space-y-1.5 font-ui text-sm tabular-nums">
        {ratingParts(row).map(({ part, ratio }) => {
          const { name, metric } = RATING_PARTS[part];
          return (
            <div key={part} className="cee-part items-center">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="contents">
                <span className="text-right font-semibold">
                  <CEETournamentMetricValue metric={metric} value={metricOf(row, metric)} />
                </span>
                <Bar ratio={ratio} />
                <span className="text-right">
                  <CEETournamentMetricValue metric="rating" value={ratio} />
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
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
        {playerMatches(memberId, matches).map(({ match: { match }, line }) => {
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
                    {place?.full ?? match.title}，
                    <span className="inline-block">
                      {line.questions} 题猜中 {line.hits}
                    </span>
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

/** 一共做到了几次；猜中的那些题平均用了几次机会、多少秒，跟在后面。 */
function Counts({ row }: { row: StatRow }) {
  const { hits, hitAttempts, hitMs } = row.stats;
  const facts = PLAYER_METRICS.count
    .filter((metric) => metric !== "rating")
    .map((metric) => ({
      name: METRIC_SHORT[metric],
      value: metricValue(metric, metricOf(row, metric)),
    }));
  if (hits)
    facts.push(
      { name: "几次猜中", value: (hitAttempts / hits).toFixed(1) },
      { name: "几秒猜中", value: String(Math.round(hitMs / hits / 1_000)) }
    );
  return (
    <dl className="grid grid-cols-4 gap-x-2 gap-y-2 border-y py-3 font-ui sm:gap-x-3">
      {facts.map(({ name, value }) => (
        <div key={name} className="min-w-0">
          <dt className="truncate text-xs text-muted-foreground">{name}</dt>
          <dd className="text-base font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 一名选手的详细数据：综合表现、累计次数、五项构成与打过的每一场。 */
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
  const rivals = row ? rivalRating(row.id, matches, rows) : null;
  const facts = row
    ? [
        row.note,
        `${row.matches} 场 ${row.stats.questions} 题`,
        rivals === null ? null : `对手平均 ${metricValue("rating", rivals)}`,
      ].filter((fact) => fact !== null)
    : [];
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent>
        {row ? (
          <div className="grid grid-cols-1 gap-5">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4 gap-y-1">
              <DialogTitle className="flex flex-wrap items-center gap-x-2 font-serif text-2xl">
                <span className="max-w-full truncate">{row.name}</span>
                {star ? <CEETournamentStarMark title={star} /> : null}
              </DialogTitle>
              <p className="pr-8 text-right font-ui sm:row-span-2">
                <span className="block text-xs text-muted-foreground">
                  {rank === null ? "Rating，题数还少" : `Rating 第 ${rank} 名`}
                </span>
                <span className="block font-serif text-4xl leading-none font-semibold tabular-nums">
                  <CEETournamentMetricValue metric="rating" value={row.rating} />
                </span>
              </p>
              <DialogDescription className="max-sm:col-span-2">
                {facts.map((fact, index) => (
                  <Fragment key={fact}>
                    {index ? " · " : null}
                    <span className="inline-block">{fact}</span>
                  </Fragment>
                ))}
              </DialogDescription>
            </div>
            <Parts row={row} />
            <Counts row={row} />
            <Played memberId={row.id} matches={matches} onMatch={onMatch} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
