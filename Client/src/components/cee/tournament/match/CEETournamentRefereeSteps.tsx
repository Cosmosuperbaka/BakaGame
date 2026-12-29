import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type {
  CEECharacterSummary,
  CEETournamentCrew,
  CEETournamentMatchView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { CEESearch } from "@/components/cee/CEESearch";
import { SettingTextArea } from "@/components/common/room/settings/TextFields";
import { Button } from "@/components/ui/Button";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { readoutSwap } from "@/lib/motion/NamedMoves";
import { absenceText } from "@/lib/tournament/Live";
import { awardDraft, awardProblem, rankingOf } from "@/lib/tournament/Schedule";
import { liveSubstituteSides } from "@/lib/tournament/Substitutions";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { CEETournamentAwardFields } from "../manage/CEETournamentAwardFields";
import { CEETournamentCrewFields } from "../manage/CEETournamentCrewFields";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";
import { CEETournamentSubstituteEditor } from "../CEETournamentSubstituteEditor";
import { CEETournamentPickedCharacter } from "./CEETournamentPickedCharacter";

// 裁判台上要先填点什么的几步，各是弹窗里的一页。裁判不止一位时，提交的是一项等人表态的裁决。

/**
 * 裁判出题：选好角色再开题。题号在点开时定下；有人不在场时先说明是谁，确认不等了再开。
 * 选好的角色留在搜索框下面，搜别的不会把它冲掉。
 */
export function CEETournamentPickStep({
  match,
  number,
  onDone,
}: {
  match: CEETournamentMatchView;
  number: number;
  onDone: () => void;
}) {
  const [waiting, setWaiting] = useState(false);
  const form = useCEETournamentForm(onDone, (code) => setWaiting(code === "MATCH_WAITING"));
  const [pick, setPick] = useState<CEECharacterSummary | null>(null);
  const start = async (force: boolean) => {
    if (!pick) return;
    setWaiting(false);
    await form.submit("cee.tournament.ruling", {
      ruling: { kind: "start", number, force, characterId: pick.id },
    });
  };
  const absence = waiting ? absenceText(match) : null;
  return (
    <CEETournamentStepFrame
      title={`出第 ${number} 题`}
      description="选好的角色就是这一题的答案。"
      problem={pick ? null : "先选一个角色"}
      error={absence ? `${form.error}。${absence}` : form.error}
      remedy={
        waiting ? (
          <Button variant="outline" size="sm" disabled={form.busy} onClick={() => void start(true)}>
            不等了，直接出题
          </Button>
        ) : null
      }
      busy={form.busy}
      submitLabel={`出第 ${number} 题`}
      onBack={null}
      onSubmit={() => start(false)}
    >
      <CEESearch
        allowSubjects
        disabled={form.busy}
        onSelect={(character) => {
          form.reset();
          setWaiting(false);
          setPick(character);
        }}
      />
      <AnimatePresence initial={false} mode="popLayout">
        {pick ? (
          <motion.div
            key={pick.id}
            variants={readoutSwap}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <CEETournamentPickedCharacter character={pick} />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </CEETournamentStepFrame>
  );
}

/** 题号在点开时定下：写原因的工夫比赛可能已经到了下一题，那时由服务端拒绝，不会作废到别的题上。 */
export function CEETournamentVoidStep({ number, onDone }: { number: number; onDone: () => void }) {
  const form = useCEETournamentForm(onDone);
  const [note, setNote] = useState("");
  return (
    <CEETournamentStepFrame
      title={`作废第 ${number} 题`}
      description="这一题不计分，也不锁系列，接着开下一题就行。"
      problem={note.trim() ? null : "写一下原因"}
      error={form.error}
      busy={form.busy}
      submitLabel="作废"
      onBack={null}
      onSubmit={async () =>
        void (await form.submit("cee.tournament.ruling", {
          ruling: { kind: "void", number, note: note.trim() },
        }))
      }
    >
      <SettingTextArea
        label="原因"
        description="选手与观众都看得到。"
        placeholder="例如：题目资料有误"
        value={note}
        maxLength={LIMITS.noteLength}
        onChange={setNote}
      />
    </CEETournamentStepFrame>
  );
}

export function CEETournamentRulingAwardStep({
  match,
  onDone,
}: {
  match: CEETournamentMatchView;
  onDone: () => void;
}) {
  const form = useCEETournamentForm(onDone);
  const { entrants, seats, board } = match;
  const [draft, setDraft] = useState(() =>
    awardDraft(
      entrants.map(({ id }) => id),
      null
    )
  );
  const submit = async () => {
    if (!draft.order) return;
    await form.submit("cee.tournament.ruling", {
      ruling: {
        kind: "award",
        ranking: rankingOf(draft.order, draft.tied, board.cuts),
        note: draft.note.trim(),
      },
    });
  };
  return (
    <CEETournamentStepFrame
      title="裁定赛果"
      description={
        match.practice
          ? "仅结束本间练习房，不计入正式赛事。"
          : "这场马上按这个结果结束，正在打的也停下。"
      }
      problem={awardProblem(draft)}
      error={form.error}
      busy={form.busy}
      submitLabel="裁定"
      onBack={null}
      onSubmit={submit}
    >
      <CEETournamentAwardFields
        sides={entrants.map(({ id, name }) => ({
          id,
          name,
          members: seats
            .filter(({ entrantId, label }) => entrantId === id && label !== name)
            .map(({ label }) => label),
        }))}
        cuts={board.cuts}
        draft={draft}
        onChange={setDraft}
      />
    </CEETournamentStepFrame>
  );
}

/** 临时换裁判或导播。 */
export function CEETournamentSwapCrewStep({
  match: { id, tournamentId, staff },
  crew: saved,
  onDone,
}: {
  match: CEETournamentMatchView;
  crew: CEETournamentCrew;
  onDone: () => void;
}) {
  const form = useCEETournamentForm(onDone);
  const [crew, setCrew] = useState(saved);
  return (
    <CEETournamentStepFrame
      title="裁判与导播"
      description="打到一半也能换，保存后马上生效。"
      error={form.error}
      busy={form.busy}
      submitLabel="保存"
      onBack={null}
      onSubmit={async () =>
        void (await form.submit("cee.tournament.matchCrew", { tournamentId, matchId: id, crew }))
      }
    >
      <CEETournamentCrewFields staff={staff} crew={crew} onChange={setCrew} />
    </CEETournamentStepFrame>
  );
}

/** 对局页准备阶段的替补弹窗：打开期间若尚未同步赛事完整名单，临时订阅以支持从名单挑选。 */
export function CEETournamentMatchSubstituteStep({
  match,
  onDone,
}: {
  match: CEETournamentMatchView;
  onDone: () => void;
}) {
  const tournament = useCEETournamentStore((state) =>
    state.tournament.view?.id === match.tournamentId ? state.tournament.view : null
  );
  const watchTournament = useCEETournamentStore((state) => state.watchTournament);
  useEffect(() => {
    if (tournament) return;
    return watchTournament(match.tournamentId);
  }, [match.tournamentId, tournament, watchTournament]);
  const locked = !match.actions.substitute;
  return (
    <CEETournamentSubstituteEditor
      tournamentId={match.tournamentId}
      matchId={match.id}
      title={match.title}
      sides={liveSubstituteSides(match)}
      members={tournament?.members ?? []}
      teams={tournament?.teams ?? []}
      loadingRoster={!tournament}
      locked={locked}
      backLabel="关闭"
      onBack={onDone}
    />
  );
}
