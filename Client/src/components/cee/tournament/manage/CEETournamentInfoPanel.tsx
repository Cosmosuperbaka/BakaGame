import { useRef, useState } from "react";
import type { CEETournamentChronicle, CEETournamentInfo } from "@bakagame/shared";
import { useNavigate } from "react-router";
import { FormAlert } from "@/components/account/FormAlert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { useCEETournamentConfirm } from "@/hooks/UseCEETournamentForm";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { CHRONICLE_TIME_HINT } from "@/lib/tournament/Chronicle";
import {
  INFO_SECTION_TEXT,
  INFO_SECTIONS,
  infoProblems,
  readyInfo,
  type InfoSection,
} from "@/lib/tournament/Info";
import { TOURNAMENT_LOBBY_PATH } from "@/lib/tournament/Labels";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { CEETournamentDraftBar } from "./CEETournamentDraftBar";
import { CEETournamentFieldSection } from "./CEETournamentFieldSection";
import { CEETournamentInfoFields } from "./CEETournamentInfoFields";
import { useCEETournamentScope } from "../CEETournamentScope";

const HINT: Record<InfoSection, string> = {
  basic: "写在主页最前面的内容。",
  time: "到了结束时间，没打的对局就不能再打了。",
  registration: "中途随时能改，已经在名单里的人不受影响。",
  visibility: "决定谁能看对阵、观战与数据。",
};
/** 往届赛事不收报名，时间只写到日子。 */
const chronicleHint = ({
  precision,
}: CEETournamentChronicle): Partial<Record<InfoSection, string>> => ({
  basic: HINT.basic,
  time: CHRONICLE_TIME_HINT[precision],
  visibility: "决定谁能看对阵图与成绩排名。",
});

/** 删除整个赛事：只有创建者能删，开打过的留作记录。 */
function RemoveTournament() {
  const { view } = useCEETournamentScope();
  const navigate = useNavigate();
  const confirm = useCEETournamentConfirm();
  const [open, setOpen] = useState(false);
  const { origin, capture } = useOriginTracker();
  const begun = view.matches.some((match) => match.begun);
  const remove = async () => {
    const failure = await confirm("cee.tournament.remove", { tournamentId: view.id });
    if (failure === null) {
      useCEETournamentDraftStore.getState().forget(view.id);
      useCEEStore.getState().showToast("赛事已删除", "success");
      void navigate(TOURNAMENT_LOBBY_PATH, { replace: true });
    }
    return failure;
  };
  return (
    <CEETournamentFieldSection
      title="删除赛事"
      hint={begun ? "已经有对局开打，不能再删除。" : "名单、赛制与安排都会一起删掉，找不回来。"}
    >
      <Button
        variant="outline"
        disabled={begun}
        className="text-destructive hover:text-destructive"
        onClick={(event) => {
          capture(event);
          setOpen(true);
        }}
      >
        删除这个赛事
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        origin={origin}
        title={`删除「${view.info.title}」？`}
        description="名单、赛制与已经排好的对局都会一起删掉，找不回来。"
        confirmLabel="删除赛事"
        onConfirm={remove}
      />
    </CEETournamentFieldSection>
  );
}

/** 标题、公告、时间、报名方式与谁看得到。 */
export function CEETournamentInfoPanel({
  draft,
}: {
  draft: CEETournamentDraft<CEETournamentInfo>;
}) {
  const { view, self } = useCEETournamentScope();
  const { value: info, change, form, revision } = draft;
  const problems = infoProblems(info);
  const hints = view.chronicle ? chronicleHint(view.chronicle) : HINT;
  const sections = useRef(new Map<InfoSection, HTMLElement>());
  const save = async () => {
    const done = await form.submit("cee.tournament.info", {
      tournamentId: view.id,
      revision,
      info: readyInfo(info),
    });
    if (done) useCEEStore.getState().showToast("赛事信息已保存", "success");
  };
  return (
    <div>
      <CEETournamentDraftBar
        draft={draft}
        subject="信息"
        problems={problems.length}
        onNextProblem={() =>
          sections.current.get(problems[0]!.section)?.scrollIntoView({ behavior: "smooth" })
        }
        onSave={() => void save()}
      />
      <div className="divide-y">
        {INFO_SECTIONS.filter((section) => hints[section]).map((section) => {
          const problem = problems.find((entry) => entry.section === section);
          return (
            <CEETournamentFieldSection
              key={section}
              ref={(element) => {
                if (element) sections.current.set(section, element);
              }}
              title={INFO_SECTION_TEXT[section]}
              hint={hints[section]}
            >
              <CEETournamentInfoFields section={section} info={info} onChange={change} />
              {problem ? <FormAlert>{problem.message}</FormAlert> : null}
            </CEETournamentFieldSection>
          );
        })}
        {self?.own && !view.chronicle ? <RemoveTournament /> : null}
      </div>
    </div>
  );
}
