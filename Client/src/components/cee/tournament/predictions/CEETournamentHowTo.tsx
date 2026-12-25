import { useId, useState } from "react";
import { CircleQuestionMark } from "lucide-react";
import { CEE_TOURNAMENT_PURSE as PURSE } from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";

const RULES = [
  `每人一开始有 ${PURSE.start} 积分，开赛之后每天还能来捡 ${PURSE.daily}。`,
  "押中了，拿回押的积分 × 截止时的倍率；截止前倍率会变。押的人越少倍率越高，最低 1 倍，不会亏。",
  "一项只能押一个选项，押了不能改，可以加注。",
  "第一场会影响结果的对局开出第一题时截止，提前或推迟开打都跟着走。",
  "数据正好等于那条界线、对局取消、没打完就裁定，或主办方作废的，押的都退回。",
  "打完以后改判的，猜谁赢、猜名次按新赛果重新算，比分和数据仍按打出来的。",
  "猜谁的 Rating 这类平均数最高时，打的题不到最多那个人四分之一的不算。",
  "参赛选手只能押自己赢，自己上场的比分和数据不能押。",
  "积分只在这个赛事里有用，充不了，也提不出来。",
];

/** 一句话说清这一栏怎么办，细则展开看。 */
export function CEETournamentHowTo({ children }: { children: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="font-ui">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">{children}</p>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          className="-mr-2 shrink-0 text-muted-foreground aria-expanded:text-foreground"
          onClick={() => setOpen(!open)}
        >
          <CircleQuestionMark aria-hidden="true" />
          怎么玩
          <DisclosureChevron open={open} />
        </Button>
      </div>
      <CollapsibleRegion open={open} id={id}>
        <ul className="space-y-2 border-l py-1 pl-4 text-sm text-muted-foreground">
          {RULES.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </CollapsibleRegion>
    </div>
  );
}
