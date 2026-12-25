import { useState } from "react";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import type { OriginPoint } from "@/lib/motion/Origin";
import { infoProblems, readyInfo } from "@/lib/tournament/Info";
import { tournamentManagePath } from "@/lib/tournament/Labels";
import { newTournamentInfo } from "@/lib/tournament/Lobby";
import { serverNow } from "@/stores/UseServerClock";
import { CEETournamentInfoFields } from "../manage/CEETournamentInfoFields";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

function CreateForm({ onClose }: { onClose: () => void }) {
  const navigate = usePageNavigate();
  const [info, setInfo] = useState(() => newTournamentInfo(serverNow()));
  const { submit, busy, error } = useCEETournamentForm(onClose);
  const [problem] = infoProblems(info);
  const create = async () => {
    const created = await submit("cee.tournament.create", { info: readyInfo(info) });
    if (created) void navigate(tournamentManagePath(created.tournamentId, "format"));
  };
  return (
    <CEETournamentStepFrame
      title="新建赛事"
      description="先定名字、时间和怎么报名；赛制、规则与公告建好以后再填，随时能改。"
      problem={problem?.message}
      error={error}
      busy={busy}
      submitLabel="新建并去排赛制"
      onBack={null}
      onSubmit={create}
    >
      <SettingTextField
        label="标题"
        value={info.title}
        onChange={(title) => setInfo({ ...info, title })}
        placeholder="例如：冬日猜角色大师赛"
        maxLength={LIMITS.titleLength}
      />
      <CEETournamentInfoFields section="time" info={info} onChange={setInfo} />
      <CEETournamentInfoFields headed section="registration" info={info} onChange={setInfo} />
    </CEETournamentStepFrame>
  );
}

/** 新建赛事：建好后直接去管理页排赛制。 */
export function CEETournamentCreateDialog({
  open,
  origin,
  onClose,
}: {
  open: boolean;
  origin: OriginPoint | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())} origin={origin}>
      <DialogContent framed>
        <CreateForm onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
