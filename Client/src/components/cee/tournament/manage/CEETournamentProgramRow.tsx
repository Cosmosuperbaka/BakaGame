import type { ReactNode } from "react";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { cn } from "@/lib/Utils";
import { TOURNAMENT_MANAGE_STATUS_TEXT } from "@/lib/tournament/Labels";
import { matchupLabel, type Matchup, type MatchupRow } from "@/lib/tournament/Matchup";
import type { ProgramRow, ProgramState } from "@/lib/tournament/Program";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentPips } from "../CEETournamentPips";
import { CEETournamentSpecialMark } from "../CEETournamentSpecialMark";
import { CEETournamentWinMark } from "../CEETournamentWinMark";

/** 一方的名字；挨着比分的一头写赢下几局，赢了的带小三角。 */
function Name({
  row,
  bestOf,
  left = false,
}: {
  row: MatchupRow | undefined;
  bestOf: number;
  /** 写在比分左边。 */
  left?: boolean;
}) {
  if (!row) return <span />;
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-2",
        left ? "justify-end" : "flex-row-reverse justify-end"
      )}
    >
      <span
        className={cn(
          "min-w-0 truncate",
          row.won === false ? "text-muted-foreground" : "font-semibold"
        )}
      >
        {row.name}
      </span>
      {row.wins !== null ? (
        <CEETournamentPips name={row.name} wins={row.wins} bestOf={bestOf} small />
      ) : null}
      {row.won && row.score !== null ? (
        <CEETournamentWinMark className={left ? undefined : "cee-win-flipped"} />
      ) : null}
    </span>
  );
}
/** 一对一写成「甲 2 : 1 乙」，中间对齐成一列；混战把各方连着写。 */
function Sides({ matchup: { rows, bestOf } }: { matchup: Matchup }) {
  const [left, right] = rows;
  if (rows.length > 2)
    return (
      <span className="min-w-0 truncate">
        <span className="mr-3 text-muted-foreground tabular-nums">{rows.length} 方</span>
        {rows.map(({ name }) => name).join("、")}
      </span>
    );
  const mark = (row: MatchupRow | undefined) => row?.verdict ?? row?.score ?? null;
  const scored = mark(left) !== null;
  return (
    <span className="cee-versus grid min-w-0 items-center gap-3">
      <Name row={left} bestOf={bestOf} left />
      <span
        className={cn(
          "text-center tabular-nums",
          scored ? "font-serif font-semibold" : "text-xs text-muted-foreground",
          scored && (left?.verdict ? "text-base" : "text-lg")
        )}
      >
        {scored ? `${mark(left)} : ${mark(right)}` : "对"}
      </span>
      <Name row={right} bestOf={bestOf} />
    </span>
  );
}

/** 要主办方动手的两种，按钮上写什么。 */
const DUE_TEXT: Partial<Record<ProgramState, string>> = { expired: "去裁定", ready: "安排" };

/** 对局列表里的一行：谁对谁，下面写时间或打到哪了；要处理的右边有按钮。整行点开详情。 */
export function CEETournamentProgramRow({
  row,
  check,
  onOpen,
  onPractice,
  practicing = false,
}: {
  row: ProgramRow;
  /** 待安排的行首能勾选。 */
  check?: ReactNode;
  onOpen: (event: { currentTarget: EventTarget | null }) => void;
  /** 有开练习房资格时，直接从管理列表开一间。 */
  onPractice?: () => void;
  practicing?: boolean;
}) {
  const { state, matchup, title } = row;
  const { caption, special, awarded } = matchup;
  const due = DUE_TEXT[state];
  const marked = special && !awarded;
  const status = TOURNAMENT_MANAGE_STATUS_TEXT[state];
  // 要主办方动手的两种没有别的可写；其余先念打到哪了或什么时候打。
  const label = matchupLabel(title, {
    ...matchup,
    caption: due ? status : `${caption}，${status}`,
    special: marked,
  });
  return (
    <li className="flex items-center border-t first:border-t-0">
      {check}
      <button
        type="button"
        aria-label={label}
        className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2 text-left text-sm transition-colors hover:bg-accent/40"
        onClick={onOpen}
      >
        <span className="min-w-0 flex-1 space-y-1">
          <Sides matchup={matchup} />
          {state === "ready" && !marked ? null : (
            <span
              className={cn(
                "flex items-center justify-center gap-1.5 text-xs text-muted-foreground tabular-nums",
                state === "live" && "text-primary",
                state === "expired" && "text-warning"
              )}
            >
              {state === "live" ? <CEETournamentLiveDot /> : null}
              {state === "ready" ? null : caption}
              {marked ? <CEETournamentSpecialMark className="ml-1.5" /> : null}
            </span>
          )}
        </span>
        {due ? (
          <Button asChild size="sm" variant={state === "expired" ? "default" : "outline"}>
            <span>{due}</span>
          </Button>
        ) : null}
      </button>
      {onPractice ? (
        <div className="pr-2">
          <Hint label="开练习房">
            <Button
              variant="ghost"
              size="icon-sm"
              loading={practicing}
              aria-label={`为「${title}」开练习房`}
              className="text-muted-foreground"
              onClick={onPractice}
            >
              {practicing ? null : <FlaskConical aria-hidden="true" />}
            </Button>
          </Hint>
        </div>
      ) : null}
    </li>
  );
}
