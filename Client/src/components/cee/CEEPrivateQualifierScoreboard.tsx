import { useId } from "react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import type { CEEPrivateQualifierView } from "@/lib/CEEPrivateQualifierView";

const phaseLabel = {
  qualifier: "预选赛",
  tiebreak: "晋级加赛",
  finals: "决赛",
  finished: "比赛结束",
};

const stageDetail = {
  qualifier: "预选赛成绩决定晋级，决赛积分清零。",
  tiebreak: "只有争夺晋级名额的同分参赛方作答。",
  finals: "达到赛点后，从下一题起可争冠。",
  finished: "本场已结算，积分榜仅供查看。",
};

export function CEEPrivateQualifierScoreboard({
  qualifier,
}: {
  qualifier: CEEPrivateQualifierView;
}) {
  const summaryId = useId();
  return (
    <Card asChild>
      <section className="space-y-3 p-4" aria-label="晋级赛积分榜" aria-describedby={summaryId}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-serif font-semibold">晋级赛积分榜</h2>
          <Badge variant="subtle">
            <span role="status">{phaseLabel[qualifier.phase]}</span>
          </Badge>
        </div>
        <p id={summaryId} className="text-sm text-muted-foreground">
          {stageDetail[qualifier.phase]}
        </p>
        <ul className="divide-y rounded-md bg-muted/50">
          {qualifier.standings.map(({ label, score, eligible }, index) => (
            <li key={index} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{label}</strong>
                {qualifier.phase === "finals" && eligible ? (
                  <Badge variant="secondary">可争冠</Badge>
                ) : null}
              </div>
              <span className="font-semibold tabular-nums">{score} 分</span>
            </li>
          ))}
        </ul>
        {qualifier.phase === "finished" && qualifier.winner ? (
          <p className="font-semibold">{qualifier.winner}获胜</p>
        ) : null}
      </section>
    </Card>
  );
}
