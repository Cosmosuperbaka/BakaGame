import { useMemo, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { stageCards } from "@/lib/tournament/StageCards";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentStageChart } from "./CEETournamentStageChart";

const openMatch = () => {};
function Chart({ moment, compact }: { moment: TournamentMoment; compact?: boolean }) {
  const { view, self } = useMemo(() => tournamentScene(moment), [moment]);
  const scope = useCEETournamentScopeValue(view, self, openMatch);
  const cards = useMemo(() => stageCards(view, scope.entrants), [view, scope.entrants]);
  const [selected, setSelected] = useState(cards[0]?.id);
  return (
    <CEETournamentScopeContext.Provider value={scope}>
      <CEETournamentStageChart
        cards={cards}
        compact={compact}
        selected={compact ? selected : undefined}
        onSelect={setSelected}
      />
    </CEETournamentScopeContext.Provider>
  );
}

const meta = {
  title: "锦标赛/赛制图",
  component: Chart,
} satisfies Meta<typeof Chart>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 两组打完进淘汰赛: Story = { args: { moment: "playoffs" } };
export const 已决出冠军: Story = { args: { moment: "finished" } };
export const 还没开打: Story = { args: { moment: "signup" } };
export const 瑞士轮接淘汰赛: Story = { args: { moment: "major" } };
export const 抽签分组接循环赛: Story = { args: { moment: "league" } };
export const 混战双败: Story = { args: { moment: "brawls" } };
export const 对阵图页顶上的紧凑版: Story = { args: { moment: "league", compact: true } };
