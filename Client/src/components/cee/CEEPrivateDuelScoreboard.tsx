import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import type { CEEPrivateDuelView } from "@/lib/CEEPrivateDuelView";

const phaseText = { regulation: "常规赛", overtime: "加时赛", finished: "比赛结束" };
const sides = ["A 队", "B 队"];

/** Displays the committed match state, never the client guess history. */
export function CEEPrivateDuelScoreboard({ duel }: { duel: CEEPrivateDuelView }) {
  return (
    <Card asChild>
      <section aria-label="比赛比分" className="space-y-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-serif font-semibold">比赛比分</h2>
          <Badge variant="subtle">{phaseText[duel.phase]}</Badge>
          {duel.overtimeBlock > 0 && duel.overtimeMode === "cs" ? (
            <Badge variant="subtle">加时第 {duel.overtimeBlock} 轮</Badge>
          ) : null}
        </div>
        <ul className="grid grid-cols-2 divide-x rounded-md bg-muted/50 text-center">
          {sides.map((side, index) => (
            <li className="space-y-1 p-3" key={side}>
              <div className="text-sm">
                {side}
                {duel.ownSide === index ? "（你的队伍）" : ""}
              </div>
              <div className="text-3xl font-semibold tabular-nums">{duel.scores[index]}</div>
              {duel.matchPoints?.[index] ? <Badge variant="secondary">赛点</Badge> : null}
            </li>
          ))}
        </ul>
        {duel.overtimeBlock > 0 && duel.overtimeMode === "race" ? (
          <p className="text-sm text-muted-foreground">
            加时命中：{duel.overtimeTotal[0]} : {duel.overtimeTotal[1]}
          </p>
        ) : null}
        {duel.phase === "finished" && duel.winner !== null ? (
          <p className="font-semibold">{sides[duel.winner]}获胜</p>
        ) : null}
      </section>
    </Card>
  );
}
