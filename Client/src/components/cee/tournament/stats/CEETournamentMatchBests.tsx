import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { matchEntrants } from "@/lib/tournament/Entrants";
import { locateMatch } from "@/lib/tournament/Locate";
import { bestLine, bestReasons, type StatMatch } from "@/lib/tournament/Stats";
import { useCEETournamentScope } from "../CEETournamentScope";
import "../CEETournament.css";

const SHOWN = 6;

/** 每场表现最好的人与他凭的是什么，最近打完的在前；点了去看那一场。 */
export function CEETournamentMatchBests({
  matches,
  onMatch,
}: {
  matches: readonly StatMatch[];
  onMatch: (matchId: string) => void;
}) {
  const { view, entrants } = useCEETournamentScope();
  const [all, setAll] = useState(false);
  const recent = matches
    .flatMap((entry) => {
      const best = bestLine(entry);
      return best ? [{ match: entry.match, best }] : [];
    })
    .sort((left, right) => right.match.startAt - left.match.startAt);
  const shown = all ? recent : recent.slice(0, SHOWN);
  return (
    <div className="space-y-3">
      <ul className="cee-bests font-ui">
        {shown.map(({ match, best }) => {
          const found = locateMatch(view, { nodeId: match.nodeId, matchId: match.id });
          const sides = matchEntrants(match, entrants).map(({ name }) => name);
          const versus = sides.length > 2 ? `${sides.length} 方混战` : sides.join(" 对 ");
          return (
            <li key={match.id} className="border-b">
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-3 px-2 py-2.5 text-left transition-colors hover:bg-primary/5"
                onClick={() => onMatch(match.id)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-muted-foreground">
                    {found?.title ?? match.title} · {versus}
                  </span>
                  <span className="flex items-baseline gap-3">
                    <span className="min-w-0 flex-1 truncate font-serif text-base font-semibold">
                      {entrants.get(best.memberId)?.name ?? "已离开"}
                    </span>
                    {bestReasons(best).map(({ name, value }) => (
                      <span
                        key={name}
                        className="shrink-0 text-xs text-muted-foreground tabular-nums"
                      >
                        {name}{" "}
                        <span className="text-sm font-semibold text-foreground">{value}</span>
                      </span>
                    ))}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </button>
            </li>
          );
        })}
      </ul>
      {recent.length > shown.length ? (
        <Button variant="outline" className="w-full" onClick={() => setAll(true)}>
          显示全部 {recent.length} 场
        </Button>
      ) : null}
    </div>
  );
}
