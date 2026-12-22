import { CEEPrivateCorrectMark } from "./CEEPrivateCorrectMark";
import { useEffect, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { CEEPrivateMatchBroadcastView } from "@/hooks/UseCEEPrivateMatchBroadcast";
import { CEEPrivateGuessClues } from "./CEEPrivateGuessClues";

type Board = NonNullable<CEEPrivateMatchBroadcastView["duelBoard"]>;
type Team = Board["sides"][number];

function TeamHeader({
  team,
  series,
  matchPoint,
}: {
  team: Team;
  series: CEEPrivateMatchBroadcastView["duelSeries"];
  matchPoint?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const won = series?.wins[team.side] ?? 0;
  const goal = series ? Math.ceil(series.bestOf / 2) : 0;
  const recent = (team.bpRecent ?? team.bpLabels.slice(0, 2)).map((name) => name ?? "名称未核定");
  const color = team.side === 0 ? "border-blue-500/80" : "border-orange-500/80";
  return (
    <header className={`min-w-0 rounded-md border-t-2 bg-muted/35 px-3 py-3 sm:px-4 ${color}`}>
      <h2 className="break-words font-serif text-lg font-bold leading-tight sm:text-2xl">
        {team.label}
      </h2>
      {matchPoint && <Badge variant="secondary">赛点</Badge>}
      {series && series.bestOf !== 1 && (
        <div
          aria-label={`${team.label}，已胜 ${won} 局，需胜 ${goal} 局`}
          className="my-2 flex flex-wrap items-center gap-1"
        >
          {Array.from({ length: goal }, (_, i) => (
            <span
              key={i}
              aria-hidden="true"
              className={`h-1.5 w-4 rounded-sm border ${i >= won ? "border-muted-foreground/50" : team.side === 0 ? "border-blue-600 bg-blue-600 dark:bg-blue-400" : "border-orange-600 bg-orange-600 dark:bg-orange-400"}`}
            />
          ))}
          <span className="ml-1 text-xs tabular-nums">{won} 胜</span>
        </div>
      )}
      <button
        type="button"
        aria-label={`${team.label}作品封锁`}
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded(!expanded)}
        className="mt-2 flex max-w-full items-center gap-1 rounded py-1 text-xs font-medium"
      >
        作品封锁 <b className="tabular-nums">{team.bpCount}</b>
        <ChevronDown aria-hidden="true" className={`size-3 ${expanded ? "rotate-180" : ""}`} />
      </button>
      {!expanded && recent.length > 0 && (
        <p className="truncate text-xs text-muted-foreground" title={recent.join("、")}>
          {recent.join(" · ")}
        </p>
      )}
      {expanded && (
        <div
          id={listId}
          role="region"
          aria-label={`${team.label}封锁列表`}
          tabIndex={0}
          className="mt-1 max-h-28 overflow-y-auto break-words rounded border bg-background px-2 py-1 text-xs"
        >
          {team.bpLabels.length ? (
            <ul>
              {team.bpLabels.map((label, i) => (
                <li key={i}>{label}</li>
              ))}
            </ul>
          ) : (
            <p>{team.bpCount ? "暂无公开作品名" : "暂无作品封锁"}</p>
          )}
          {team.bpCount > team.bpLabels.length && team.bpLabels.length > 0 && (
            <p className="text-muted-foreground">仅列出已核准的公开名称</p>
          )}
        </div>
      )}
    </header>
  );
}

/** Monotonic interpolation of a server-accepted deadline. Reaching zero never advances play. */
function OfficialClock({ clock }: { clock: NonNullable<Board["clock"]> }) {
  const remaining = () => Math.max(0, clock.deadlineAt - clock.serverNow);
  const [ms, setMs] = useState(remaining);
  useEffect(() => {
    const sampled = performance.now(),
      initial = Math.max(0, clock.deadlineAt - clock.serverNow);
    const update = () => setMs(Math.max(0, initial - (performance.now() - sampled)));
    update();
    const handle = window.setInterval(update, 200);
    return () => window.clearInterval(handle);
  }, [clock.deadlineAt, clock.serverNow]);
  const seconds = Math.ceil(ms / 1000);
  return (
    <span
      role="timer"
      aria-label={clock.kind === "resuming" ? "恢复倒计时" : "本题剩余时间"}
      className="text-xs tabular-nums"
    >
      {clock.kind === "resuming" ? "恢复 " : ""}
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

export function CEEPrivateDuelBroadcastBoard({
  snapshot,
  board,
}: {
  snapshot: CEEPrivateMatchBroadcastView;
  board: Board;
}) {
  const sides = board.sides;
  const series = snapshot.duelSeries;
  const rows = snapshot.liveGuesses ?? [];
  return (
    <section aria-label="双队赛场" className="space-y-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-1.5 sm:gap-3">
        <TeamHeader team={sides[0]} series={series} matchPoint={snapshot.scores[0]?.matchPoint} />
        <div
          role="group"
          aria-label="本局比分"
          className="flex flex-col items-center justify-center gap-1 px-1 py-3 text-center"
        >
          {series && series.bestOf !== 1 && (
            <span className="text-xs text-muted-foreground">
              BO{series.bestOf} · 第 {series.game} 小局
            </span>
          )}
          <strong className="whitespace-nowrap font-semibold tabular-nums text-2xl sm:text-4xl">
            {snapshot.scores[0]?.score ?? "—"} : {snapshot.scores[1]?.score ?? "—"}
          </strong>
          {series?.phase === "between-games" && <Badge variant="subtle">小局间休息</Badge>}
          {series?.winner != null && series.phase === "finished" && (
            <Badge variant="secondary">{sides[series.winner].label}赢得系列赛</Badge>
          )}
          {board.clock && (!snapshot.pause || snapshot.pause.state === "resuming") && (
            <OfficialClock
              key={`${board.clock.roundNumber}:${board.clock.kind}`}
              clock={board.clock}
            />
          )}
          {(!board.clock || snapshot.pause?.state !== "resuming") &&
            snapshot.pause?.remainingMs != null && (
              <span aria-label="暂停余时" className="text-xs tabular-nums">
                余 {Math.ceil(snapshot.pause.remainingMs / 1000)} 秒
              </span>
            )}
        </div>
        <TeamHeader team={sides[1]} series={series} matchPoint={snapshot.scores[1]?.matchPoint} />
      </div>
      <section aria-label="公开作答" className="grid gap-3 sm:grid-cols-2">
        {sides.map((team) => {
          const own = rows.filter((row) => row.side === team.side);
          return (
            <section
              key={team.side}
              aria-label={`${team.label}作答`}
              className="min-w-0 rounded-md border"
            >
              <h3 className="border-b bg-muted/30 px-3 py-2 font-serif font-semibold">
                {team.label} · 作答
              </h3>
              {own.length ? (
                <ol className="divide-y">
                  {own.map((row, i) => (
                    <li key={i} className="space-y-1.5 px-3 py-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        {row.entrantLabel}
                      </p>
                      {row.kind === "complete" ? (
                        <CEEPrivateCorrectMark />
                      ) : (
                        <>
                          <strong className="block text-sm">{row.characterLabel}</strong>
                          <CEEPrivateGuessClues row={row} />
                        </>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="px-3 py-4 text-sm text-muted-foreground">暂无作答</p>
              )}
            </section>
          );
        })}
      </section>
    </section>
  );
}
