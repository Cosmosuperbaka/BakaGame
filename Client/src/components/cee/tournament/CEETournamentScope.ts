import { createContext, useContext, useMemo } from "react";
import type { CEETournamentSelfView, CEETournamentView } from "@bakagame/shared";
import { useMinuteClock } from "@/hooks/UseMinuteClock";
import {
  ownEntrantIds,
  tournamentEntrants,
  type TournamentEntrants,
} from "@/lib/tournament/Entrants";

/** 点开的是哪一场：赛程里的场次可能还没排对局，表演赛没有场次。 */
export interface TournamentMatchTarget {
  nodeId: string | null;
  matchId: string | null;
}
type OpenMatch = (
  target: TournamentMatchTarget,
  event: { currentTarget: EventTarget | null }
) => void;

/** 赛事页各处都要用的几样：整份赛况、名字、哪几方是本人、现在几点、点开一场对局。 */
export interface TournamentScope {
  view: CEETournamentView;
  self: CEETournamentSelfView | null;
  entrants: TournamentEntrants;
  own: ReadonlySet<string>;
  /** 走到了哪一分钟，用来说清谁过了预定的时间还没开始。 */
  now: number;
  openMatch: OpenMatch;
}
export const CEETournamentScopeContext = createContext<TournamentScope | null>(null);

export function useCEETournamentScope(): TournamentScope {
  const scope = useContext(CEETournamentScopeContext);
  if (!scope) throw new Error("赛事页的组件要放在 CEETournamentScopeContext 里");
  return scope;
}

/** `openMatch` 要传稳定的引用，否则整张对阵图跟着重画。 */
export function useCEETournamentScopeValue(
  view: CEETournamentView,
  self: CEETournamentSelfView | null,
  openMatch: OpenMatch
): TournamentScope {
  const now = useMinuteClock();
  const entrants = useMemo(() => tournamentEntrants(view), [view]);
  const own = useMemo(() => ownEntrantIds(self), [self]);
  return useMemo(
    () => ({ view, self, entrants, own, now, openMatch }),
    [view, self, entrants, own, now, openMatch]
  );
}
