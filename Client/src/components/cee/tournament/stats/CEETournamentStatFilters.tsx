import { useId, useState, type ReactNode } from "react";
import {
  Ban,
  CircleQuestionMark,
  Coins,
  Handshake,
  Hourglass,
  Mountain,
  Palette,
  Scale,
  Sigma,
  Sprout,
  Swords,
  Target,
  Trophy,
  Users,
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
  RATING_INDICES,
  RATING_PARTS,
  ratingName,
  weightText,
} from "@/lib/tournament/Stats";
import { CEETournamentTips, type CEETournamentTip } from "../CEETournamentTips";
import "../CEETournament.css";

interface Weighted {
  name: string;
  weight: number;
  hint: string;
}
const PARTS: readonly Weighted[] = (
  Object.entries(CEE_TOURNAMENT_RATING_WEIGHTS) as [CEETournamentRatingPart, number][]
).map(([part, weight]) => ({ ...RATING_PARTS[part], weight }));

const COLORS: CEETournamentTip = {
  icon: Palette,
  lead: "颜色",
  text: `${metricValue("rating", GOOD)} 起是绿色，${metricValue("rating", POOR)} 以下是红色，中间灰色。`,
};
const RIVALS: CEETournamentTip = {
  icon: Swords,
  lead: "对手强弱",
  text: "不折进 Rating，点开选手能看到对手平均有多强。",
};
const BEST: CEETournamentTip = {
  icon: Trophy,
  lead: "每场最佳",
  text: "那一场 Rating 最高的人，一样高再比猜中几题。",
};
const EXCLUDED: CEETournamentTip = {
  icon: Ban,
  lead: "不算的",
  text: "表演赛、作废的题，和他没出过手的局。",
};
const TIPS: readonly CEETournamentTip[] = [
  {
    icon: Scale,
    lead: "1.00 是平均",
    text: "五项各和同阶段的平均比，再按比重加起来。阶段刚开打时，也参考此前的场次。",
  },
  { icon: Sigma, lead: "总榜", text: "各场 Rating 按题数平均，队伍的是队员的平均。" },
  { icon: Mountain, lead: "难题更重", text: "越少人猜中的题，分量越重。" },
  COLORS,
  {
    icon: Hourglass,
    lead: "题数还少",
    text: "Rating 和五项倍数会往 1.00 靠。按平均排的，要打到最多那位的四分之一、至少 3 题才有名次。",
  },
  RIVALS,
  BEST,
  EXCLUDED,
];
const TIPS_11: readonly CEETournamentTip[] = [
  {
    icon: Scale,
    lead: "1.00 是平均",
    text: "四项各和同一场的平均比，再按比重加起来。",
  },
  { icon: Sigma, lead: "总榜", text: "各场按题数合在一起算，队伍的是队员的平均。" },
  {
    icon: Sprout,
    lead: "机会还少",
    text: "命中效率和团队协作只在有机会时算，没机会的不扣，机会少的影响也小。",
  },
  {
    icon: Target,
    lead: "命中效率",
    text: "只看自己猜中的题。本队用掉的次数占七成，自己用掉的占三成，自己那份按这一局出过手的人数平分机会来比。没有队友的只看自己。",
  },
  {
    icon: Handshake,
    lead: "有效铺垫",
    text: "本队每题的第一手和后面几手分开，各和这一场同类的平均线索量比。同一题里给得越多，再多给的加得越少。队友猜中前来不及看的不算。",
  },
  {
    icon: Users,
    lead: "范围冲突",
    text: "来得及参考队友的明确范围，猜的却明显在范围外，又没带来新线索、没猜到同系列，才记一次，每人每题至多一次，只记在猜的人自己名下。来不及看或分不清先后的不算。队伍榜写的是队员合计，一人一题算 1 人题。",
  },
  COLORS,
  {
    icon: Hourglass,
    lead: "题数还少",
    text: "Rating 和四项指数会往 1.00 靠。按平均排的，要打到最多那位的四分之一、至少 3 题才有名次。",
  },
  RIVALS,
  BEST,
  EXCLUDED,
  {
    icon: Coins,
    lead: "已结算的预测",
    text: "照结算那时的数据定，不跟着这张榜改。",
  },
];

/** 筛选那一行，末尾是「数据怎么算」：Rating 与各项的算法，点开在下面看。 */
export function CEETournamentStatFilters({
  modern,
  children,
}: {
  /** 下面的榜用的是 Rating1.1。 */
  modern: boolean;
  children: ReactNode;
}) {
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
          <dl aria-label={`${ratingName(modern)} 的比重`} className="cee-rating-weights">
            {(modern ? RATING_INDICES : PARTS).map(({ name, weight, hint }) => (
              <div key={name} className="flex gap-3">
                <dt className="flex w-14 shrink-0 flex-col">
                  <span className="font-serif text-2xl leading-none font-semibold tabular-nums">
                    {weightText(weight)}
                    <span className="text-sm">%</span>
                  </span>
                  <span className="pt-1 font-semibold whitespace-nowrap">{name}</span>
                </dt>
                <dd className="text-muted-foreground">{hint}</dd>
              </div>
            ))}
          </dl>
          <CEETournamentTips tips={modern ? TIPS_11 : TIPS} />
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
