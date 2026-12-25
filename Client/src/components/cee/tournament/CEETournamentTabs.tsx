import type { CEETournamentView } from "@bakagame/shared";
import { useCEETournamentChecklist } from "@/hooks/UseCEETournamentChecklist";
import { useCEETournamentPickUnsaved } from "@/hooks/UseCEETournamentPickDraft";
import { TOURNAMENT_TAB_TEXT, type TournamentTab } from "@/lib/tournament/Labels";
import { CEETournamentTabList, type TournamentTabEntry } from "./CEETournamentTabList";

/** 赛事页的页签。 */
export function CEETournamentTabs({
  view,
  tabs,
  active,
}: {
  view: CEETournamentView;
  tabs: readonly TournamentTab[];
  active: TournamentTab;
}) {
  const live = view.matches.filter(({ status }) => status === "live").length;
  const todo = useCEETournamentChecklist(view).length;
  const unsaved = useCEETournamentPickUnsaved(view.id);
  const drawing = view.stages
    .flatMap(({ draws }) => draws)
    .filter(({ status }) => status === "drawing").length;
  const counts: Partial<Record<TournamentTab, TournamentTabEntry["count"]>> = {
    bracket: { value: drawing, label: "轮正在抽签", live: true },
    watch: { value: live, label: "场正在打", live: true },
    predictions: { value: view.predictions, label: "项可以参加" },
    manage: { value: todo, label: "件事要处理" },
  };
  return (
    <CEETournamentTabList
      label="赛事内容"
      active={active}
      tabs={tabs.map((tab) => ({
        value: tab,
        text: TOURNAMENT_TAB_TEXT[tab],
        count: counts[tab],
        unsaved: tab === "predictions" && unsaved,
      }))}
    />
  );
}
