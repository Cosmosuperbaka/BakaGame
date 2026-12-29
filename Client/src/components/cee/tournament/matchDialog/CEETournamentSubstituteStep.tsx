import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { matchSubstituteSides } from "@/lib/tournament/Substitutions";
import { CEETournamentSubstituteEditor } from "../CEETournamentSubstituteEditor";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 详情弹窗里的提前替补管理步骤：第一题开出前可为每席指定、改派或撤销。 */
export function CEETournamentSubstituteStep({
  match,
  title,
  onBack,
}: {
  match: CEETournamentMatchEntry;
  title: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const { view, entrants } = useCEETournamentScope();
  const sides = matchSubstituteSides(view, match, entrants);
  const locked = match.begun || match.result !== null || match.status === "expired";
  return (
    <CEETournamentSubstituteEditor
      tournamentId={view.id}
      matchId={match.id}
      title={title}
      sides={sides}
      members={view.members}
      teams={view.teams}
      locked={locked}
      onBack={onBack}
    />
  );
}
