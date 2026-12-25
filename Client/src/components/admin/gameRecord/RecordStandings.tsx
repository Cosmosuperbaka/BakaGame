import { useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { Hint } from "@/components/ui/Tooltip";
import { ShareBar } from "@/components/admin/AdminParts";
import { gridColumns } from "@/components/admin/GridColumns";
import type { StandingView, StandingsView } from "@/lib/AdminGameRecord";
import { formatNumber } from "@/lib/AdminFormat";
import { cn } from "@/lib/Utils";

/** 先给前几名，赢家不用翻；其余的人点开再看。 */
const LEADING = 5;

const points = (score: number) => `${formatNumber(score)} 分`;

function StandingRow({ row }: { row: StandingView }) {
  const won = row.rank === 1;
  return (
    <li className="col-span-full grid grid-cols-subgrid items-center py-1.5">
      <span
        className={cn(
          "text-right font-mono text-xs tabular-nums",
          won ? "text-primary" : "text-muted-foreground"
        )}
      >
        {row.rank}
        <span className="sr-only">，</span>
      </span>
      <Hint label={row.name}>
        <span className={cn("truncate text-sm", won && "font-semibold")}>{row.name}</span>
      </Hint>
      {/* 只有一种颜色：赢家给足，其余的退一档，长短仍然能比。 */}
      <ShareBar share={row.share} quiet={!won} />
      <span
        className={cn(
          "text-right text-sm tabular-nums",
          won ? "font-semibold" : "text-muted-foreground"
        )}
      >
        {points(row.score)}
      </span>
    </li>
  );
}

const GRID = "grid grid-cols-(--narrow) gap-x-3 sm:grid-cols-(--columns)";
const GRID_COLUMNS = gridColumns(
  "1rem minmax(0,1.25fr) minmax(0,1fr) auto",
  "1rem minmax(0,14rem) minmax(0,1fr) auto"
);

function RankedStandings({ rows }: { rows: StandingView[] }) {
  const [open, setOpen] = useState(false);
  const restId = useId();
  const rest = rows.slice(LEADING);
  return (
    <>
      <ol aria-label="名次" className={GRID} style={GRID_COLUMNS}>
        {rows.slice(0, LEADING).map((row) => (
          <StandingRow key={row.key} row={row} />
        ))}
      </ol>
      {rest.length ? (
        <>
          <CollapsibleRegion open={open} id={restId}>
            <ol aria-label="其余名次" className={GRID} style={GRID_COLUMNS}>
              {rest.map((row) => (
                <StandingRow key={row.key} row={row} />
              ))}
            </ol>
          </CollapsibleRegion>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-1 ml-4 text-muted-foreground"
            aria-expanded={open}
            aria-controls={open ? restId : undefined}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "收起" : `展开其余 ${rest.length} 人`}
            <DisclosureChevron open={open} iconClassName="size-3.5" />
          </Button>
        </>
      ) : null}
    </>
  );
}

/** 这一局谁赢了。只有一个人、没有人得分时没有名次可排，写一句话就够。 */
export function RecordStandings({ standings }: { standings: StandingsView }) {
  switch (standings.kind) {
    case "none":
      return null;
    case "solo":
      return (
        <p className="text-sm break-words">
          单人局，<span className="font-semibold">{standings.name}</span> 得{" "}
          {points(standings.score)}
        </p>
      );
    case "scoreless":
      return (
        <section aria-labelledby="record-standings">
          <h3 id="record-standings" className="text-sm font-semibold">
            没有人得分
          </h3>
          <p className="mt-1.5 text-sm break-words text-muted-foreground">
            {standings.names.length} 人参加：{standings.names.join("、")}
          </p>
        </section>
      );
    case "ranked":
      return (
        <section aria-labelledby="record-standings">
          <h3 id="record-standings" className="mb-1.5 text-sm font-semibold">
            名次
          </h3>
          <RankedStandings rows={standings.rows} />
        </section>
      );
  }
}
