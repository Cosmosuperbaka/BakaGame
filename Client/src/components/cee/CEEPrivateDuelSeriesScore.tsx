import { Badge } from "@/components/ui/Badge";
import type { CEEPrivateDuelSeries } from "@/lib/CEEPrivateDuelView";

export function CEEPrivateDuelSeriesScore({
  series,
  teams,
}: {
  series?: CEEPrivateDuelSeries;
  teams: readonly string[];
}) {
  if (!series || series.bestOf === 1 || teams.length !== 2) return null;
  const target = Math.ceil(series.bestOf / 2);
  return (
    <section aria-label="系列赛比分" className="rounded-md border px-3 py-2">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="outline">BO{series.bestOf}</Badge>
        <span>
          第 {series.game} 小局 · 先胜 {target} 局
        </span>
        {series.phase === "between-games" ? <Badge variant="subtle">小局间休息</Badge> : null}
        {series.phase === "finished" && series.winner !== null ? (
          <Badge variant="secondary">{teams[series.winner]}赢得系列赛</Badge>
        ) : null}
      </div>
      <ul className="grid grid-cols-2 divide-x text-center">
        {teams.map((team, side) => (
          <li
            key={side}
            className="min-w-0 px-2"
            aria-label={`${team}，已胜 ${series.wins[side]} 局，需胜 ${target} 局`}
          >
            <span className="block truncate text-xs text-muted-foreground">{team}</span>
            <span className="mt-1 inline-flex items-center justify-center gap-1" aria-hidden="true">
              {Array.from({ length: target }, (_, index) => (
                <span
                  key={index}
                  className={`h-1.5 w-5 rounded-sm border ${index >= series.wins[side] ? "border-muted-foreground/45 bg-transparent" : side === 0 ? "border-blue-600 bg-blue-600 dark:border-blue-400 dark:bg-blue-400" : "border-orange-600 bg-orange-600 dark:border-orange-400 dark:bg-orange-400"}`}
                />
              ))}
              <span className="ml-1 text-xs tabular-nums">{series.wins[side]} 胜</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
