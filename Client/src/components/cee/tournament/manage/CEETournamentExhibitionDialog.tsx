import { useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import type { OriginPoint } from "@/lib/motion/Origin";
import { arrangeProblem, exhibitionDraft, OPEN_CREW } from "@/lib/tournament/Arrange";
import { DEFAULT_LENGTH_MS, nextStart } from "@/lib/tournament/Schedule";
import { useCEEStore } from "@/stores/UseCEEStore";
import { serverNow } from "@/stores/UseServerClock";
import { CEETournamentCrewFields } from "./CEETournamentCrewFields";
import { CEETournamentMatchForm } from "./CEETournamentMatchForm";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

function ExhibitionForm({ onClose }: { onClose: () => void }) {
  const { view } = useCEETournamentScope();
  const form = useCEETournamentForm(onClose);
  const [now] = useState(serverNow);
  const [draft, setDraft] = useState(() => {
    const startAt = nextStart(now, view.info.startAt);
    return exhibitionDraft({ startAt, endAt: startAt + DEFAULT_LENGTH_MS });
  });
  const [crew, setCrew] = useState(OPEN_CREW);
  const size = draft.contest.mode === "exhibition" ? draft.contest.sides.length : 0;
  const submit = async () => {
    const done = await form.submit("cee.tournament.matchCreate", {
      tournamentId: view.id,
      matches: [{ match: { ...draft, title: draft.title.trim() }, crew }],
    });
    if (done) useCEEStore.getState().showToast("表演赛已加上", "success");
  };
  return (
    <CEETournamentStepFrame
      title="加一场表演赛"
      description="不影响晋级与名次。选手和工作人员都能上场，不同队伍的可以混编。"
      problem={arrangeProblem(draft, [], now)}
      error={form.error}
      busy={form.busy}
      submitLabel="加上这一场"
      onBack={null}
      onSubmit={submit}
    >
      <CEETournamentMatchForm
        draft={draft}
        sides={[]}
        usualBestOf={size === 2 ? 1 : null}
        onChange={(patch) => setDraft({ ...draft, ...patch })}
      >
        <CEETournamentCrewFields staff={view.staff} crew={crew} onChange={setCrew} />
      </CEETournamentMatchForm>
    </CEETournamentStepFrame>
  );
}

/** 赛程以外临时加的一场。 */
export function CEETournamentExhibitionDialog({
  open,
  origin,
  onClose,
}: {
  open: boolean;
  origin: OriginPoint | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent framed>
        <ExhibitionForm onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
