import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { useCEETournamentMatchStats } from "@/hooks/UseCEETournamentMatchStats";
import { matchEntrants } from "@/lib/tournament/Entrants";
import { matchStatTeams } from "@/lib/tournament/Stats";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentMatchStats } from "../stats/CEETournamentMatchStats";

/** 打完的一场里各人打得怎么样。赛程里不带这些，点开这一场才取。 */
export function CEETournamentFinishedStats({ match }: { match: CEETournamentMatchEntry }) {
  const { view, entrants } = useCEETournamentScope();
  const { reply, error, retry } = useCEETournamentMatchStats(view.id, match.id);
  const sides = matchEntrants(match, entrants);
  const teamMatch =
    match.exhibition !== null || view.teams.some(({ id }) => match.entrantIds.includes(id));
  const people = sides.reduce((total, { members }) => total + Math.max(members.length, 1), 0);
  return (
    <section aria-label="本场数据" className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold">本场数据</h3>
      {reply?.stats ? (
        <CEETournamentMatchStats
          stats={reply.stats}
          teams={teamMatch ? matchStatTeams(sides, match.result) : null}
          nameOf={(id) =>
            match.substitutions?.find((sub) => sub.memberId === id)?.label ?? entrants.get(id)?.name
          }
          subNoteOf={(id) => {
            const sub = match.substitutions?.find((entry) => entry.memberId === id);
            return sub ? `代 ${sub.originalLabel}` : undefined;
          }}
          finished
          exhibition={match.exhibition !== null}
        />
      ) : reply ? (
        <p className="text-sm text-muted-foreground">这一场没有选手数据。</p>
      ) : error ? (
        <p
          role="status"
          className="flex flex-wrap items-center gap-3 font-ui text-sm text-destructive"
        >
          没能取到数据：{error}
          <Button variant="outline" size="sm" onClick={retry}>
            重试
          </Button>
        </p>
      ) : (
        <div role="status" aria-label="正在取这一场的数据" className="space-y-2">
          {Array.from({ length: people + 1 }, (_, row) => (
            <Skeleton key={row} className="h-10" />
          ))}
        </div>
      )}
    </section>
  );
}
