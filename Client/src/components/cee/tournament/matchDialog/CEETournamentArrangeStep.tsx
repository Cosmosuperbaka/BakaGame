import { useState } from "react";
import type { CEETournamentMatchDraft } from "@bakagame/shared";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import {
  arrangeProblem,
  lineupSides,
  nodeDraft,
  OPEN_CREW,
  PLAN_NOTICE,
  refundNotice,
} from "@/lib/tournament/Arrange";
import { formatTournamentTime } from "@/lib/tournament/Time";
import type { MatchPlace } from "@/lib/tournament/Locate";
import { DEFAULT_LENGTH_MS, nextStart } from "@/lib/tournament/Schedule";
import { useCEEStore } from "@/stores/UseCEEStore";
import { serverNow } from "@/stores/UseServerClock";
import { CEETournamentCrewFields } from "../manage/CEETournamentCrewFields";
import { CEETournamentMatchForm } from "../manage/CEETournamentMatchForm";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

/** 安排一场待安排的，或改一场还没开打的。 */
export function CEETournamentArrangeStep({
  match,
  node,
  stage,
  title,
  onBack,
  onDone,
}: Omit<MatchPlace, "place" | "name" | "full"> & {
  onBack: (() => void) | null;
  onDone: () => void;
}) {
  const { view, entrants } = useCEETournamentScope();
  const form = useCEETournamentForm(onDone);
  const [now] = useState(serverNow);
  const existing = match ?? node?.plan;
  const planning = !match && !!node && (!!node.plan || node.status !== "ready");
  const [editing, setDraft] = useState<CEETournamentMatchDraft | null>(() => {
    if (existing) return existing.draft;
    const startAt = nextStart(now, view.info.startAt);
    return node && stage
      ? nodeDraft(node, stage, { startAt, endAt: startAt + DEFAULT_LENGTH_MS })
      : null;
  });
  const [crew, setCrew] = useState(existing?.crew ?? OPEN_CREW);
  if (!editing) return null;
  // 打开后对阵也可能变化。预排不接受任何选手名单，包括此前选过的。
  const draft =
    planning && editing.contest.mode === "node"
      ? { ...editing, contest: { ...editing.contest, memberIds: null } }
      : editing;
  const sides = node && !planning ? lineupSides(node, view) : [];
  const names = node?.slots.map(({ entrantId }) => entrants.get(entrantId ?? "")?.name ?? "待定");
  const size = draft.contest.mode === "exhibition" ? draft.contest.sides.length : names?.length;
  const usualBestOf = node?.bestOf ?? 1;
  const submit = async () => {
    const done = existing
      ? await form.submit("cee.tournament.matchUpdate", {
          tournamentId: view.id,
          matchId: existing.id,
          match: draft,
        })
      : await form.submit("cee.tournament.matchCreate", {
          tournamentId: view.id,
          matches: [{ match: draft, crew }],
        });
    if (done)
      useCEEStore
        .getState()
        .showToast(`已排在 ${formatTournamentTime(draft.startAt, serverNow())}`, "success");
  };
  const problem = arrangeProblem(draft, sides, now);
  const notice = match?.draft ? refundNotice(match.draft, draft, usualBestOf) : null;
  return (
    <CEETournamentStepFrame
      title={`${existing ? "修改" : planning ? "预排" : "安排"}「${title}」`}
      description={names?.join(names.length > 2 ? "、" : " 对 ")}
      problem={problem}
      notice={planning ? PLAN_NOTICE : notice}
      error={form.error}
      busy={form.busy}
      submitLabel={existing ? "保存" : planning ? "预排这一场" : "安排这一场"}
      onBack={onBack}
      onSubmit={submit}
    >
      <CEETournamentMatchForm
        draft={draft}
        sides={sides}
        usualBestOf={size === 2 ? usualBestOf : null}
        excludeMatchId={existing?.id}
        onChange={(patch) => setDraft({ ...draft, ...patch })}
      >
        {existing ? null : (
          <CEETournamentCrewFields staff={view.staff} crew={crew} onChange={setCrew} />
        )}
      </CEETournamentMatchForm>
    </CEETournamentStepFrame>
  );
}
