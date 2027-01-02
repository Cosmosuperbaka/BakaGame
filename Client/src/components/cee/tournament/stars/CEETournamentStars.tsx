import { useMemo } from "react";
import { motion } from "framer-motion";
import { CEE_TOURNAMENT_RATING_SMOOTHING } from "@bakagame/shared/values";
import { medalHang } from "@/lib/motion/NamedMoves";
import { STAR_TEXT, starRows, type StarRow } from "@/lib/tournament/Stars";
import {
  METRIC_TEXT,
  metricOf,
  ratingIndices,
  ratingName,
  usesRating11,
  type StatMetric,
} from "@/lib/tournament/Stats";
import { cn } from "@/lib/Utils";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSection } from "../CEETournamentShell";
import { CEETournamentMore } from "../home/CEETournamentMore";
import { CEETournamentMetricValue } from "../stats/CEETournamentMetricValue";
import { CEETournamentMedal } from "./CEETournamentMedal";

const FACTS: readonly StatMetric[] = ["hitRate", "helpRate", "firsts"];
const FACTS_11: readonly StatMetric[] = ["hitRate", "progressIndex", "firsts"];
type Total = NonNullable<StarRow["total"]>;
/** 奖项按评出来那时的数据写，和数据页不一定是同一版，各认各的。 */
const totalName = ({ stats }: Total) => ratingName(usesRating11([stats]));

function Facts({ total }: { total: Total }) {
  const indices = ratingIndices(total.stats, CEE_TOURNAMENT_RATING_SMOOTHING);
  return (indices ? FACTS_11 : FACTS).map((metric) => (
    <div key={metric}>
      <dt className="text-xs text-muted-foreground">{METRIC_TEXT[metric]}</dt>
      <dd className="text-lg leading-tight font-semibold tabular-nums">
        <CEETournamentMetricValue metric={metric} value={metricOf({ ...total, indices }, metric)} />
      </dd>
    </div>
  ));
}

function Medal({ row, index, className }: { row: StarRow; index: number; className: string }) {
  const { initial, animate, transition, step } = medalHang;
  return (
    <motion.span
      initial={initial}
      animate={animate}
      transition={{ ...transition, delay: index * step }}
      className="cee-medal-hang"
    >
      <CEETournamentMedal title={row.title} className={className} />
    </motion.span>
  );
}

/** 最有价值选手：大奖章、名字与几项数据。 */
function Mvp({ row, index }: { row: StarRow; index: number }) {
  const { name, team, total } = row;
  return (
    <li className="flex items-center gap-5 sm:gap-8">
      <Medal row={row} index={index} className="h-40 w-auto sm:h-52" />
      <div className="min-w-0 flex-1 space-y-4">
        <div>
          <p className="font-ui text-sm text-muted-foreground">{STAR_TEXT.MVP}</p>
          <p className="font-serif text-3xl leading-tight font-bold break-words">{name}</p>
          {team ? <p className="mt-1 text-muted-foreground">{team}</p> : null}
        </div>
        {total ? (
          <dl className="flex flex-wrap items-end gap-x-6 gap-y-3 font-ui">
            <div>
              <dt className="text-xs text-muted-foreground">{totalName(total)}</dt>
              <dd className="font-serif text-4xl leading-none font-semibold tabular-nums">
                <CEETournamentMetricValue metric="rating" value={total.rating} />
              </dd>
            </div>
            <Facts total={total} />
          </dl>
        ) : null}
      </div>
    </li>
  );
}

function Evp({ row, index }: { row: StarRow; index: number }) {
  return (
    <li className="flex items-center gap-4 border-b py-2 last:border-b-0">
      <Medal row={row} index={index} className="h-14 w-auto" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-serif text-lg font-semibold">{row.name}</p>
        {row.team ? <p className="truncate text-sm text-muted-foreground">{row.team}</p> : null}
      </div>
      {row.total ? (
        <p className="shrink-0 text-right font-ui">
          <span className="block text-xs text-muted-foreground">{totalName(row.total)}</span>
          <span className="block text-xl leading-tight font-semibold tabular-nums">
            <CEETournamentMetricValue metric="rating" value={row.total.rating} />
          </span>
        </p>
      ) : null}
    </li>
  );
}

/** 赛事打完后公布的 MVP 与 EVP；往届记录里只有名字，没有数据。 */
export function CEETournamentStars() {
  const { view } = useCEETournamentScope();
  const rows = useMemo(() => starRows(view), [view]);
  if (!rows.length) return null;
  const best = rows.filter(({ title }) => title === "MVP");
  const good = rows.filter(({ title }) => title === "EVP");
  return (
    <CEETournamentSection
      title={[best.length && "MVP", good.length && "EVP"].filter(Boolean).join(" 与 ")}
      action={
        rows.some(({ total }) => total) ? (
          <CEETournamentMore tab="stats">看选手数据</CEETournamentMore>
        ) : null
      }
    >
      <div
        className={cn("grid gap-8", best.length && good.length && "items-center lg:grid-cols-2")}
      >
        {best.length ? (
          <ul aria-label="MVP" className="grid gap-6">
            {best.map((row, index) => (
              <Mvp key={row.id} row={row} index={index} />
            ))}
          </ul>
        ) : null}
        {good.length ? (
          <ul aria-label="EVP" className={cn(!best.length && "sm:columns-2 sm:gap-8")}>
            {good.map((row, index) => (
              <Evp key={row.id} row={row} index={best.length + index} />
            ))}
          </ul>
        ) : null}
      </div>
    </CEETournamentSection>
  );
}
