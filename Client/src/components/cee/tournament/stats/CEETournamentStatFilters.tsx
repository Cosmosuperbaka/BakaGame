import { useId, useState, type ReactNode } from "react";
import {
  Ban,
  CircleQuestionMark,
  Hourglass,
  Mountain,
  Palette,
  Scale,
  Sigma,
  Swords,
  Trophy,
} from "lucide-react";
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
import { CEETournamentTips, type CEETournamentTip } from "../CEETournamentTips";
import "../CEETournament.css";

const PARTS = Object.entries(CEE_TOURNAMENT_RATING_WEIGHTS) as [CEETournamentRatingPart, number][];
const TIPS: readonly CEETournamentTip[] = [
  {
    icon: Scale,
    lead: "1.00 是平均",
    text: "五项各和同阶段的平均比，再按比重加起来。阶段刚开打时，也参考此前的场次。",
  },
  { icon: Sigma, lead: "总榜", text: "各场 Rating 按题数平均，队伍的是队员的平均。" },
  { icon: Mountain, lead: "难题更重", text: "越少人猜中的题，分量越重。" },
  {
    icon: Palette,
    lead: "颜色",
    text: `${metricValue("rating", GOOD)} 起是绿色，${metricValue("rating", POOR)} 以下是红色，中间灰色。`,
  },
  {
    icon: Hourglass,
    lead: "题数还少",
    text: "Rating 和五项倍数会往 1.00 靠。按平均排的，要打到最多那位的四分之一、至少 3 题才有名次。",
  },
  { icon: Swords, lead: "对手强弱", text: "不折进 Rating，点开选手能看到对手平均有多强。" },
  { icon: Trophy, lead: "每场最佳", text: "那一场 Rating 最高的人，一样高再比猜中几题。" },
  { icon: Ban, lead: "不算的", text: "表演赛、作废的题，和他没出过手的局。" },
];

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
        <div className="mt-3 space-y-4 border-l py-1 pl-4 text-sm">
          <dl className="cee-rating-weights">
            {PARTS.map(([part, weight]) => (
              <div key={part} className="flex gap-3">
                <dt className="flex w-14 shrink-0 flex-col">
                  <span className="font-serif text-2xl leading-none font-semibold tabular-nums">
                    {Math.round(weight * 100)}
                    <span className="text-sm">%</span>
                  </span>
                  <span className="pt-1 font-semibold">{RATING_PARTS[part].name}</span>
                </dt>
                <dd className="text-muted-foreground">{RATING_PARTS[part].hint}</dd>
              </div>
            ))}
          </dl>
          <CEETournamentTips tips={TIPS} />
          <dl className="cee-rating-parts border-t pt-3">
            {PLAYER_METRICS.count.slice(1).map((metric) => (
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
