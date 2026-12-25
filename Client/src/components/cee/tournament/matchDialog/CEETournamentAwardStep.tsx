import { useState } from "react";
import type { CEETournamentMatchEntry, CEETournamentNode } from "@bakagame/shared";
import { ceeTournamentCutsOf } from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { matchEntrants } from "@/lib/tournament/Entrants";
import { awardDraft, awardProblem, rankingOf } from "@/lib/tournament/Schedule";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentAwardFields } from "../manage/CEETournamentAwardFields";
import { CEETournamentForceDialog } from "../CEETournamentForceDialog";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

/** 裁定赛果，也用来改判：谁赢或各方的名次，加上给大家看的原因。 */
export function CEETournamentAwardStep({
  match,
  node,
  title,
  onBack,
  onDone,
}: {
  match: CEETournamentMatchEntry;
  node: CEETournamentNode | undefined;
  title: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const { view, self, entrants, openMatch } = useCEETournamentScope();
  const form = useCEETournamentForm(onDone);
  const sides = matchEntrants(match, entrants);
  const cuts = ceeTournamentCutsOf(node ?? null, sides.length);
  const before = match.result;
  const { blocking } = form;
  const [draft, setDraft] = useState(() => awardDraft(match.entrantIds, before));
  const submit = async (force?: true) => {
    if (!draft.order) return;
    const done = await form.submit("cee.tournament.matchAward", {
      tournamentId: view.id,
      matchId: match.id,
      ranking: rankingOf(draft.order, draft.tied, cuts),
      note: draft.note.trim(),
      force,
    });
    if (done) useCEEStore.getState().showToast(before ? "已改判" : "已裁定", "success");
  };
  const settled = self?.admin
    ? "已经按原来的赛果定下的，会先列出来再问你一次。"
    : "已经按原来的赛果排好的，要先删掉。";
  return (
    <>
      <CEETournamentStepFrame
        title={before ? "改判" : "裁定赛果"}
        description={
          before
            ? `后面的对局跟着改过的赛果重新排。${settled}${before.completed ? "押了这一场的会跟着重算。" : ""}`
            : `${title}会按这个结果结束${match.status === "live" ? "，正在打的也马上停下" : ""}。押了这一场的会全部退回。`
        }
        problem={awardProblem(draft)}
        error={form.error}
        remedy={
          blocking ? (
            <Button
              variant="outline"
              size="sm"
              onClick={(event) => openMatch({ nodeId: null, matchId: blocking }, event)}
            >
              打开那一场
            </Button>
          ) : null
        }
        busy={form.busy}
        submitLabel={before ? "改判" : "裁定"}
        onBack={onBack}
        onSubmit={() => submit()}
      >
        <CEETournamentAwardFields sides={sides} cuts={cuts} draft={draft} onChange={setDraft} />
      </CEETournamentStepFrame>
      <CEETournamentForceDialog
        loss={form.loss}
        title={before ? "强行改判？" : "强行裁定？"}
        description="后面的赛程会按新的赛果重新来过。"
        confirmLabel={before ? "强行改判" : "强行裁定"}
        busy={form.busy}
        onCancel={form.reset}
        onConfirm={() => void submit(true)}
      />
    </>
  );
}
