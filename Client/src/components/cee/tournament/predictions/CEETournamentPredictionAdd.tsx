import { useState } from "react";
import { SettingSelect } from "@/components/common/room/settings/ChoiceFields";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import type { OriginPoint } from "@/lib/motion/Origin";
import {
  PREDICTION_KIND_TEXT,
  PREDICTION_KINDS,
  predictionChoices,
  predictionDraft,
  predictionSpec,
} from "@/lib/tournament/PredictionDraft";
import type { PredictionKind } from "@/lib/tournament/Predictions";
import { nextStart } from "@/lib/tournament/Schedule";
import { useCEEStore } from "@/stores/UseCEEStore";
import { serverNow } from "@/stores/UseServerClock";
import { CEETournamentPredictionFields } from "./CEETournamentPredictionFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

function AddForm({ onClose }: { onClose: () => void }) {
  const { view, entrants } = useCEETournamentScope();
  const form = useCEETournamentForm(onClose);
  const [now] = useState(serverNow);
  const [draft, setDraft] = useState(() => predictionDraft(nextStart(now, view.info.startAt)));
  const choices = predictionChoices(draft, { view, entrants });
  const { spec, problem } = predictionSpec(draft, choices, now);
  const submit = async () => {
    if (!spec) return;
    const done = await form.submit("cee.tournament.predictionCreate", {
      tournamentId: view.id,
      specs: [spec],
    });
    if (done) useCEEStore.getState().showToast("预测已经开了", "success");
  };
  const notice =
    draft.kind !== "custom"
      ? "开打时自动截止，打完自动结算。"
      : draft.selection === "multiple"
        ? "整组押注，全部选对且不多选才算中；到点截止，结果由你公布。"
        : draft.selection === "boolean"
          ? "两项互斥，到点截止，只能公布一个正确答案。"
          : "到点自动截止，结果由你来公布。";
  return (
    <CEETournamentStepFrame
      title="加一项预测"
      problem={problem}
      notice={notice}
      error={form.error}
      busy={form.busy}
      submitLabel="开这一项"
      onBack={null}
      onSubmit={submit}
    >
      <SettingSelect
        label="猜什么"
        value={draft.kind}
        options={PREDICTION_KINDS.map((value) => ({ value, label: PREDICTION_KIND_TEXT[value] }))}
        onChange={(kind) =>
          setDraft({ ...draft, kind: kind as PredictionKind, memberIds: null, line: "" })
        }
      />
      <CEETournamentPredictionFields
        draft={draft}
        choices={choices}
        onChange={(patch) => setDraft({ ...draft, ...patch })}
      />
    </CEETournamentStepFrame>
  );
}

/** 自己加一项预测。 */
export function CEETournamentPredictionAdd({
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
        <AddForm onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
