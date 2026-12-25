import { useId, useState, type ReactNode } from "react";
import { CircleQuestionMark } from "lucide-react";
import type { CEETournamentRatingPart } from "@bakagame/shared";
import {
  CEE_TOURNAMENT_RATING_GOOD as GOOD,
  CEE_TOURNAMENT_RATING_POOR as POOR,
  CEE_TOURNAMENT_RATING_WEIGHTS,
} from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import {
  METRIC_HINT,
  METRIC_TEXT,
  metricValue,
  PLAYER_METRICS,
  RATING_PARTS,
} from "@/lib/tournament/Stats";
import "../CEETournament.css";

const PARTS = Object.entries(CEE_TOURNAMENT_RATING_WEIGHTS) as [CEETournamentRatingPart, number][];

/** 筛选那一行，末尾是「数据怎么算」：Rating 与各项的算法，点开在下面看。 */
export function CEETournamentStatFilters({ children }: { children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="cee-stat-filters flex flex-wrap items-center gap-3">
        {children}
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          className="cee-stat-help -mr-2 text-muted-foreground aria-expanded:text-foreground"
          onClick={() => setOpen(!open)}
        >
          <CircleQuestionMark aria-hidden="true" />
          数据怎么算
          <DisclosureChevron open={open} />
        </Button>
      </div>
      <CollapsibleRegion open={open} id={id}>
        <div className="mt-3 space-y-3 border-l py-1 pl-4 text-sm">
          <p>
            Rating 由五项合成：各和所有人的平均比，再按比重加起来，1.00
            就是平均水平。没几个人猜中的题分量更重，人人都猜中的题分量更轻。
          </p>
          <p>
            Rating 在 {metricValue("rating", GOOD)} 及以上写成
            <span className="text-success">绿色</span>，{metricValue("rating", POOR)} 及以下写成
            <span className="text-destructive">红色</span>，中间是灰色。
          </p>
          <dl className="cee-rating-parts">
            {PARTS.map(([part, weight]) => (
              <div key={part}>
                <dt className="font-semibold">
                  {RATING_PARTS[part].name}
                  <span className="pl-2 font-ui font-normal text-muted-foreground tabular-nums">
                    {Math.round(weight * 100)}%
                  </span>
                </dt>
                <dd className="text-muted-foreground">{RATING_PARTS[part].hint}</dd>
              </div>
            ))}
          </dl>
          <p>
            打的题还少的人会往 1.00 靠，多打几场才拉得开差距。表演赛与作废的题不算。每场最佳是那一场
            Rating 最高的人，一样高就比猜中几题，再比题均推进。
          </p>
          <p>
            Rating、猜中率、题均推进与参与率都是平均数，题数要够才排名次：至少打到最多那位的四分之一，也不能少于
            3 题。
          </p>
          <dl className="cee-rating-parts border-t pt-3">
            {PLAYER_METRICS.filter((metric) => metric !== "rating").map((metric) => (
              <div key={metric}>
                <dt className="font-semibold">{METRIC_TEXT[metric]}</dt>
                <dd className="text-muted-foreground">{METRIC_HINT[metric]}</dd>
              </div>
            ))}
          </dl>
        </div>
      </CollapsibleRegion>
    </div>
  );
}
