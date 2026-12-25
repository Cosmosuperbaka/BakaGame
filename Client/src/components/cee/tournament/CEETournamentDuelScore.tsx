import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import type { Matchup, MatchupRow } from "@/lib/tournament/Matchup";
import { cn } from "@/lib/Utils";
import { CEETournamentOvertime } from "./CEETournamentOvertime";
import { CEETournamentPips } from "./CEETournamentPips";
import "./CEETournament.css";

const SIZES = {
  /** 弹窗里：窄屏收小一档，把宽度让给两边的名字。 */
  dialog: { score: "cee-detail-score text-4xl", colon: "text-3xl" },
  md: { score: "text-5xl", colon: "text-3xl" },
  lg: { score: "cee-score", colon: "text-4xl" },
} as const;
export type DuelScoreSize = keyof typeof SIZES;

/**
 * 一对一中间的一栏：总比分是最大的字，裁定的写判谁胜谁负；加时比分、裁定之前的比分与赢下几局写在下面。
 * 只用行内元素，可以放进按钮里。
 */
export function CEETournamentDuelScore({
  matchup: { rows, bestOf, game },
  size,
}: {
  matchup: Pick<Matchup, "rows" | "bestOf" | "game">;
  size: DuelScoreSize;
}) {
  const [left, right] = rows as [MatchupRow, MatchupRow];
  if (left.score === null && left.verdict === null)
    return <span className="font-serif text-2xl text-muted-foreground">对</span>;
  const { score, colon } = SIZES[size];
  const mark = (row: MatchupRow) => {
    const faded = cn(row.won === false && "text-muted-foreground");
    return row.verdict ? (
      <span className={faded}>{row.verdict}</span>
    ) : (
      <AnimatedNumber value={row.score ?? 0} className={faded} />
    );
  };
  return (
    <span className="flex flex-col items-center gap-1.5 font-ui text-sm text-muted-foreground tabular-nums">
      <span
        className={cn(
          "flex items-center gap-3 font-serif leading-none font-semibold text-foreground",
          left.verdict ? "text-4xl" : score
        )}
      >
        {mark(left)}
        <span aria-hidden="true" className={cn("text-muted-foreground", colon)}>
          :
        </span>
        {mark(right)}
      </span>
      {left.before !== null ? (
        <span>
          裁定时打到 {left.before} : {right.before}
        </span>
      ) : null}
      {left.overtime === null ? null : (
        <CEETournamentOvertime scores={[left.overtime, right.overtime]} />
      )}
      {left.wins !== null && right.wins !== null ? (
        <span className="flex items-center gap-2">
          <CEETournamentPips name={left.name} wins={left.wins} bestOf={bestOf} />第 {game} 局
          <CEETournamentPips name={right.name} wins={right.wins} bestOf={bestOf} />
        </span>
      ) : null}
    </span>
  );
}
