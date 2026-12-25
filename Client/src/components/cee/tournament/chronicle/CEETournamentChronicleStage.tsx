import type { CEETournamentChronicle } from "@bakagame/shared";
import {
  chronicleMatchup,
  type ChronicleColumn,
  type ChronicleExit,
  type ChronicleHeat,
  type ChronicleStage,
} from "@/lib/tournament/Chronicle";
import { recordText } from "@/lib/tournament/Labels";
import { cn } from "@/lib/Utils";
import { CEETournamentBracketTree } from "../bracket/CEETournamentBracketTree";
import { CEETournamentExitCard } from "../bracket/CEETournamentExitCard";
import {
  CEETournamentPoolSection,
  CEETournamentRoundColumn,
  CEETournamentRoundsScroller,
} from "../bracket/CEETournamentRoundColumns";
import { CEETournamentScoreTable, type ScoreColumn } from "../bracket/CEETournamentScoreTable";
import { CEETournamentMatchCard } from "../CEETournamentMatchCard";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSection } from "../CEETournamentShell";

function HeatCard({ entry, heading }: { entry: ChronicleHeat; heading?: string }) {
  const { entrants, own, openMatch } = useCEETournamentScope();
  const name = heading ?? entry.heat.name;
  return (
    <CEETournamentMatchCard
      matchup={chronicleMatchup(entry, entrants)}
      title={entry.title}
      heading={name ? { tag: null, title: name } : undefined}
      own={own}
      full
      onOpen={(event) => openMatch({ nodeId: entry.id, matchId: null }, event)}
    />
  );
}
const Heats = ({ heats }: { heats: readonly ChronicleHeat[] }) => (
  <ol className="space-y-2">
    {heats.map((entry) => (
      <li key={entry.id}>
        <HeatCard entry={entry} />
      </li>
    ))}
  </ol>
);
const ExitCard = ({ exit: { record, label, up, rows } }: { exit: ChronicleExit }) => (
  <CEETournamentExitCard record={recordText(record)} label={label} advanced={up} rows={rows} />
);

/** 一轮一列；瑞士轮按开打前的战绩分格，打完就定下去向的写在下一列。 */
function Rounds({
  label,
  title,
  columns,
}: {
  label: string;
  title: string | null;
  columns: readonly ChronicleColumn[];
}) {
  // 前后轮有承接的，各列居中对着看；只是按天排开的从上往下列，放不下就换行。
  const linked =
    title !== null ||
    columns.some(({ exits, pools }) => exits.length || pools.some(({ record }) => record));
  return (
    <section className="space-y-3">
      {title ? <h3 className="font-serif text-base font-semibold">{title}</h3> : null}
      <CEETournamentRoundsScroller label={label} wrapped={!linked}>
        {columns.map(({ key, title: round, note, pools, exits }) => (
          <CEETournamentRoundColumn key={key} title={round} note={note}>
            <div className={cn("flex flex-1 flex-col gap-5", linked && "cee-round-linked")}>
              {exits
                .filter(({ up }) => up)
                .map((exit) => (
                  <ExitCard key={exit.label} exit={exit} />
                ))}
              {pools.map(({ record, heats }) =>
                record ? (
                  <CEETournamentPoolSection key={record.join()} title={recordText(record)}>
                    <Heats heats={heats} />
                  </CEETournamentPoolSection>
                ) : (
                  <Heats key="all" heats={heats} />
                )
              )}
              {exits
                .filter(({ up }) => !up)
                .map((exit) => (
                  <ExitCard key={exit.label} exit={exit} />
                ))}
            </div>
          </CEETournamentRoundColumn>
        ))}
      </CEETournamentRoundsScroller>
    </section>
  );
}

function Board({ stage: { name, board } }: { stage: ChronicleStage }) {
  switch (board.kind) {
    case "tree":
      return (
        <CEETournamentBracketTree
          label={`${name}对阵图`}
          layout={board.layout}
          winnerOf={({ entry: { heat } }) => (heat.up ? heat.sides[0]!.entrantId : null)}
        >
          {({ lane, entry, heading }) => (
            // 季军赛另占一格，栏头上没有它。
            <HeatCard entry={entry} heading={lane === "third" ? heading.title : undefined} />
          )}
        </CEETournamentBracketTree>
      );
    case "rounds":
      return (
        <div className="space-y-8">
          {board.regions.map(({ title, columns }) => (
            <Rounds
              key={title ?? "rounds"}
              label={`${name}${title ?? ""}对阵图`}
              title={title}
              columns={columns}
            />
          ))}
        </div>
      );
    case "single":
      return (
        <ol
          className={cn(
            "grid items-start gap-3",
            board.heats.length === 1 ? "max-w-md" : "cee-matches"
          )}
        >
          {board.heats.map((entry) => (
            <li key={entry.id}>
              <HeatCard entry={entry} />
            </li>
          ))}
          {board.exits.map((exit) => (
            <li key={exit.label + recordText(exit.record)}>
              <ExitCard exit={exit} />
            </li>
          ))}
        </ol>
      );
  }
}

type Table = NonNullable<CEETournamentChronicle["stages"][number]["table"]>;
type TableRow = Table["rows"][number];
/** 循环赛与自由约战留下的积分榜。 */
function Table({ name, table: { up, rows } }: { name: string; table: Table }) {
  const { view } = useCEETournamentScope();
  const pointed = rows.some(({ points }) => points !== null);
  const columns: ScoreColumn<TableRow>[] = [
    { header: "胜", value: ({ wins }) => wins, strong: !pointed },
    { header: "负", value: ({ losses }) => losses },
    ...(pointed
      ? [{ header: "积分", value: ({ points }: TableRow) => points ?? "–", strong: true }]
      : []),
  ];
  return (
    <CEETournamentScoreTable
      label={`${name}积分榜`}
      unit={view.teams.length ? "team" : "solo"}
      columns={columns}
      rows={rows}
      ranked
      lines={new Map(up ? [[up, `前 ${up} 名晋级`]] : [])}
      tail={
        rows.some(({ note }) => note)
          ? { header: "备注", of: ({ note }) => (note ? { text: note, tone: "plain" } : null) }
          : null
      }
    />
  );
}

/** 往届赛事的一个阶段：打了什么、谁赢了，有积分榜的榜在左边。 */
export function CEETournamentChronicleStage({ stage }: { stage: ChronicleStage }) {
  const { name, days, note, table } = stage;
  return (
    <CEETournamentSection title={name} hint={days}>
      {note ? <p className="font-ui text-sm text-muted-foreground tabular-nums">{note}</p> : null}
      {table ? (
        <div className="cee-league grid items-start gap-8">
          <Table name={name} table={table} />
          <Board stage={stage} />
        </div>
      ) : (
        <Board stage={stage} />
      )}
    </CEETournamentSection>
  );
}
