import { Cable, CornerDownRight, MousePointerClick, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { exitTexts, freeSeatsText, stageSteps, type StageCard } from "@/lib/tournament/StageCards";
import { StageChartCard } from "../bracket/CEETournamentStageChart";
import { CEETournamentTips, type CEETournamentTip } from "../CEETournamentTips";
import { CEETournamentLinkButton } from "./CEETournamentLinkButton";

const TIPS: readonly CEETournamentTip[] = [
  { icon: MousePointerClick, lead: "点卡片", text: "改这个阶段" },
  { icon: Plus, lead: "点加号", text: "往后接一个" },
  { icon: Cable, lead: "从别的阶段接人", text: "在它的「参赛方」里加来源" },
];

/** 窄屏上的赛制图：横着的图一屏只露得出一张卡，改成按先后竖着排，每张卡下面写打完去哪。 */
export function CEETournamentStageList({
  cards,
  selected,
  locked,
  frozen,
  full,
  onSelect,
  onAdd,
}: {
  cards: readonly StageCard[];
  selected: string;
  locked: ReadonlySet<string>;
  /** 整个赛制已经锁定，不能再加阶段。 */
  frozen: boolean;
  /** 阶段加满了。 */
  full: boolean;
  onSelect: (stageId: string) => void;
  onAdd: (after?: string) => void;
}) {
  return (
    <div className="space-y-6 pb-4 pt-5">
      <ol aria-label="正在编辑的赛制图" className="space-y-6">
        {stageSteps(cards).map((step) => (
          <li key={step[0]!.id} className="space-y-3">
            {step.map((card) => (
              <div key={card.id} data-stage={card.id} className="cee-stage space-y-1.5">
                <div className={frozen ? undefined : "relative mr-3"}>
                  <StageChartCard
                    card={card}
                    fluid
                    selected={card.id === selected}
                    locked={locked.has(card.id)}
                    free={freeSeatsText(card)}
                    onSelect={() => onSelect(card.id)}
                  />
                  {frozen ? null : (
                    <CEETournamentLinkButton name={card.name} onClick={() => onAdd(card.id)} />
                  )}
                </div>
                {exitTexts(card, cards).map((text) => (
                  <p
                    key={text}
                    className="flex items-start gap-1.5 pl-3 text-xs leading-relaxed text-muted-foreground"
                  >
                    <CornerDownRight aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    {text}
                  </p>
                ))}
              </div>
            ))}
          </li>
        ))}
      </ol>
      {frozen ? null : (
        <>
          <Button variant="outline" disabled={full} onClick={() => onAdd()}>
            <Plus aria-hidden="true" />
            新阶段
          </Button>
          <CEETournamentTips inline tips={TIPS} />
        </>
      )}
    </div>
  );
}
