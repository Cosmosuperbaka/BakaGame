import type { CEETournamentChronicle } from "@bakagame/shared";
import { RankMark } from "@/components/common/RankMark";
import { chroniclePodium, chronicleSide } from "@/lib/tournament/Podium";
import { cn } from "@/lib/Utils";
import { CEETournamentPodium } from "../CEETournamentPodium";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 往届赛事的最终排名：领奖台在上，下面是留下来的全部名次。 */
export function CEETournamentChronicleStandings({
  chronicle,
}: {
  chronicle: CEETournamentChronicle;
}) {
  const { view, entrants } = useCEETournamentScope();
  const { places } = chronicle;
  const pointed = places.some(({ points }) => points !== null);
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <CEETournamentPodium steps={chroniclePodium(chronicle, entrants)} />
      <div className="font-ui">
        <div
          aria-hidden="true"
          className="flex items-center gap-3 border-b px-2 pb-2 text-xs text-muted-foreground"
        >
          <span className="w-14 shrink-0 text-center">名次</span>
          <span className="flex-1">{view.teams.length ? "队伍" : "选手"}</span>
          {pointed ? <span className="cee-standing-cell shrink-0 text-right">决赛得分</span> : null}
        </div>
        <ol className="divide-y border-b">
          {places.map((place) => {
            const { name, members } = chronicleSide(place, entrants);
            const line = [members.join("、"), place.note].filter(Boolean).join(" · ");
            return (
              <li key={place.entrantId} className="flex min-h-12 items-center gap-3 px-2 py-2">
                <span className="flex w-14 shrink-0 justify-center">
                  <RankMark rank={place.rank} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-serif text-base font-semibold">{name}</span>
                  {line ? (
                    <span className="block text-xs text-muted-foreground tabular-nums">{line}</span>
                  ) : null}
                </span>
                {pointed ? (
                  <span
                    className={cn(
                      "cee-standing-cell shrink-0 text-right font-serif text-lg font-semibold tabular-nums",
                      place.points === null && "text-muted-foreground"
                    )}
                  >
                    {place.points ?? "–"}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
