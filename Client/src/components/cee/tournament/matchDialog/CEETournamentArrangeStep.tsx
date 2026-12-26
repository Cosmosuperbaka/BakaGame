import { useState } from "react";
import { FlaskConical } from "lucide-react";
import type { CEETournamentMatchDraft } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { useCreatePractice } from "@/hooks/UseCEEPracticeCreate";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { practiceSourceOf } from "@/lib/tournament/Practice";
import {
  arrangeProblem,
  lineupSides,
  nodeDraft,
  OPEN_CREW,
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
  const { view, self, entrants } = useCEETournamentScope();
  const form = useCEETournamentForm(onDone);
  const practice = useCreatePractice(view.id, onDone);
  const [now] = useState(serverNow);
  const [draft, setDraft] = useState<CEETournamentMatchDraft | null>(() => {
    if (match) return match.draft;
    const startAt = nextStart(now, view.info.startAt);
    return node && stage
      ? nodeDraft(node, stage, { startAt, endAt: startAt + DEFAULT_LENGTH_MS })
      : null;
  });
  const [crew, setCrew] = useState(match?.crew ?? OPEN_CREW);
  if (!draft) return null;
  const sides = node ? lineupSides(node, view) : [];
  const names = node?.slots.map(({ entrantId }) => entrants.get(entrantId ?? "")?.name ?? "待定");
  const size = draft.contest.mode === "exhibition" ? draft.contest.sides.length : names?.length;
  const usualBestOf = node?.bestOf ?? 1;
  const submit = async () => {
    const done = match
      ? await form.submit("cee.tournament.matchUpdate", {
          tournamentId: view.id,
          matchId: match.id,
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
  const practiceSource =
    !match && self?.canCreatePractice ? practiceSourceOf({ nodeId: node?.id, title }) : null;
  return (
    <CEETournamentStepFrame
      title={match ? `修改「${title}」` : `安排「${title}」`}
      description={names?.join(names.length > 2 ? "、" : " 对 ")}
      problem={problem}
      notice={notice}
      error={form.error}
      extra={
        practiceSource ? (
          <Button
            variant="outline"
            loading={practice.busy}
            disabled={form.busy}
            className={!problem && !notice ? "cee-footer-start" : undefined}
            onClick={() => void practice.create(practiceSource)}
          >
            <FlaskConical aria-hidden="true" />
            开练习房
          </Button>
        ) : null
      }
      busy={form.busy}
      submitLabel={match ? "保存" : "安排这一场"}
      onBack={onBack}
      onSubmit={submit}
    >
      <CEETournamentMatchForm
        draft={draft}
        sides={sides}
        usualBestOf={size === 2 ? usualBestOf : null}
        onChange={(patch) => setDraft({ ...draft, ...patch })}
      >
        {match ? null : (
          <CEETournamentCrewFields staff={view.staff} crew={crew} onChange={setCrew} />
        )}
      </CEETournamentMatchForm>
    </CEETournamentStepFrame>
  );
}
