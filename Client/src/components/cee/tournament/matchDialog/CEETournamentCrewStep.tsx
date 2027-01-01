import { useState } from "react";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { OPEN_CREW } from "@/lib/tournament/Arrange";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentCrewFields } from "../manage/CEETournamentCrewFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

/** 换裁判与导播，打到一半也可以。 */
export function CEETournamentCrewStep({
  match,
  title,
  onBack,
  onDone,
}: {
  match: Pick<CEETournamentMatchEntry, "id" | "crew">;
  title: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const { view } = useCEETournamentScope();
  const form = useCEETournamentForm(onDone);
  const [crew, setCrew] = useState(match.crew ?? OPEN_CREW);
  const submit = async () => {
    const done = await form.submit("cee.tournament.matchCrew", {
      tournamentId: view.id,
      matchId: match.id,
      crew,
    });
    if (done) useCEEStore.getState().showToast("裁判与导播已更新", "success");
  };
  return (
    <CEETournamentStepFrame
      title="裁判与导播"
      description={`${title}，打到一半也能换。`}
      error={form.error}
      busy={form.busy}
      submitLabel="保存"
      onBack={onBack}
      onSubmit={submit}
    >
      <CEETournamentCrewFields staff={view.staff} crew={crew} onChange={setCrew} />
    </CEETournamentStepFrame>
  );
}
