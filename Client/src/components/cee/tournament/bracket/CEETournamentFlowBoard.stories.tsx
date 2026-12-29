import { useMemo, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { flowTrack } from "@/lib/tournament/Flow";
import { stageCards } from "@/lib/tournament/StageCards";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentFlowBoard } from "./CEETournamentFlowBoard";

const openMatch = () => {};

function FlowStory({ moment, initialStage }: { moment: TournamentMoment; initialStage: string }) {
  const { view, self } = useMemo(() => tournamentScene(moment), [moment]);
  const scope = useCEETournamentScopeValue(view, self, openMatch);
  const cards = useMemo(() => stageCards(view, scope.entrants), [view, scope.entrants]);
  const track = useMemo(() => flowTrack(view.stages, initialStage), [view.stages, initialStage]);
  const [selected, setSelected] = useState(initialStage);
  return (
    <CEETournamentScopeContext.Provider value={scope}>
      <div className="p-6">
        <CEETournamentFlowBoard
          track={track}
          cards={cards}
          selectedId={selected}
          activeDrawStageId={null}
          onSelectStage={setSelected}
        />
      </div>
    </CEETournamentScopeContext.Provider>
  );
}

const meta = {
  title: "锦标赛/完整流程图",
  component: FlowStory,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof FlowStory>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 五阶段未开打: Story = { args: { moment: "unplaced", initialStage: "o" } };
export const 五阶段首轮打完: Story = { args: { moment: "placed", initialStage: "w" } };
export const 分组循环接淘汰赛: Story = { args: { moment: "league", initialStage: "d" } };
export const 小组赛接双败淘汰: Story = { args: { moment: "playoffs", initialStage: "p" } };
export const 瑞士轮接八强: Story = { args: { moment: "major", initialStage: "m" } };
