import type { CEETournamentView } from "@bakagame/shared";
import { nextDrawAt, tournamentChecklist, type ChecklistItem } from "@/lib/tournament/Checklist";
import { useSecondsLeft } from "./UseSecondsLeft";

/** 管理的人眼下还差哪几件事；约好的抽签一到点就多出一件，不用等下一次推送。 */
export function useCEETournamentChecklist(view: CEETournamentView): ChecklistItem[] {
  const drawAt = nextDrawAt(view.stages) ?? 0;
  const seconds = useSecondsLeft(drawAt);
  return tournamentChecklist(view, seconds > 0 ? drawAt - 1 : drawAt);
}
