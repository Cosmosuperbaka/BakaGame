import type { ReactNode } from "react";
import type { CEETournamentSelfView, CEETournamentView } from "@bakagame/shared";
import {
  CEETournamentScopeContext,
  useCEETournamentScopeValue,
} from "@/components/cee/tournament/CEETournamentScope";
import "@/components/cee/tournament/CEETournament.css";

const noop = () => {};

/** 单独摆一个赛事页里的组件时，给它一份赛况。 */
export function CEETournamentStoryScope({
  scene: { view, self },
  children,
}: {
  scene: { view: CEETournamentView; self: CEETournamentSelfView };
  children: ReactNode;
}) {
  const scope = useCEETournamentScopeValue(view, self, noop);
  return (
    <CEETournamentScopeContext.Provider value={scope}>
      {children}
    </CEETournamentScopeContext.Provider>
  );
}
