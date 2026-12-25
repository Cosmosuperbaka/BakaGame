import type { CEETournamentStageView, CEETournamentTableRow } from "@bakagame/shared";
import { stageExits } from "@/lib/tournament/Labels";
import { exitLines, tableGoal, tableStarted } from "@/lib/tournament/Standings";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentScoreTable, type ScoreColumn } from "./CEETournamentScoreTable";
import { CEETournamentTieOrder } from "./CEETournamentTieOrder";

const NO_LINES: ReadonlyMap<number, string> = new Map();
const NARROW_HIDDEN = "max-sm:hidden";
const columnsOf = (league: boolean, series: boolean): ScoreColumn<CEETournamentTableRow>[] => [
  { header: "场", value: ({ played }) => played, className: NARROW_HIDDEN },
  { header: "胜", value: ({ wins }) => wins, strong: !league },
  { header: "负", value: ({ losses }) => losses },
  ...(series
    ? [
        {
          header: "局分",
          value: ({ gameWins, gameLosses }: CEETournamentTableRow) => `${gameWins}–${gameLosses}`,
          className: NARROW_HIDDEN,
        },
      ]
    : []),
  league
    ? { header: "积分", value: ({ points }) => points, strong: true }
    : { header: "对手分", value: ({ strength }) => strength, className: NARROW_HIDDEN },
];

/**
 * 循环赛与瑞士轮的积分榜。出线的名次下面一道虚线写明进哪个阶段；去向定下来才写，
 * 还会变的写暂列。一场都没打完时谁也没有名次，不画线，前几名进哪个阶段写在表下面。
 */
export function CEETournamentTable({ stage }: { stage: CEETournamentStageView }) {
  const { view } = useCEETournamentScope();
  const { format, table } = stage;
  if (format.kind !== "league" && format.kind !== "swiss") return null;
  const exits = stageExits(stage.id, view.stages);
  const started = tableStarted(stage);
  const lines = exitLines(exits);
  const goalOf = (row: CEETournamentTableRow) => {
    const { text, settled, exit } = tableGoal(row, exits);
    return { text, tone: exit ? "exit" : settled ? "out" : "plain" } as const;
  };
  return (
    <div className="max-w-3xl space-y-2">
      <CEETournamentScoreTable
        label={`${stage.name}积分榜`}
        unit={stage.unit}
        columns={columnsOf(format.kind === "league", format.size === 2 && format.bestOf > 1)}
        rows={table}
        ranked={started}
        lines={started ? lines : NO_LINES}
        tail={{ header: "去向", of: (row) => (started ? goalOf(row) : null) }}
      />
      {!started && lines.size ? <p className="text-sm">{[...lines.values()].join("，")}</p> : null}
      <CEETournamentTieOrder stage={stage} />
    </div>
  );
}
