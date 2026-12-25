import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  awardMatch,
  tournamentScene,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentStageBoard } from "./CEETournamentStageBoard";

const openMatch = () => {};
function Board({
  moment,
  stageId,
  role,
  awards = [],
}: {
  moment: TournamentMoment;
  stageId: string;
  role?: TournamentRole;
  /** 改成裁定的几个场次。 */
  awards?: readonly string[];
}) {
  const { view: played, self } = tournamentScene(moment, role);
  const view = awards.reduce(
    (current, nodeId) =>
      awardMatch(
        current,
        current.matches.find((match) => match.nodeId === nodeId)?.id ?? "",
        "对手中途退赛"
      ),
    played
  );
  const scope = useCEETournamentScopeValue(view, self, openMatch);
  const stage = view.stages.find(({ id }) => id === stageId);
  return (
    <CEETournamentScopeContext.Provider value={scope}>
      <div className="p-6">{stage ? <CEETournamentStageBoard stage={stage} /> : null}</div>
    </CEETournamentScopeContext.Provider>
  );
}

const meta = {
  title: "锦标赛/对阵图",
  component: Board,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Board>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 双败淘汰: Story = { args: { moment: "playoffs", stageId: "p", role: "player" } };
export const 单败与季军赛: Story = { args: { moment: "major", stageId: "f" } };
export const 瑞士轮: Story = { args: { moment: "major", stageId: "m" } };
export const 小组瑞士轮: Story = { args: { moment: "groups", stageId: "a", role: "player" } };
export const 循环赛: Story = { args: { moment: "league", stageId: "c" } };
/** 一场都没打完：没有名次，也没有去向。 */
export const 循环赛没开打: Story = { args: { moment: "drawn", stageId: "a" } };
export const 循环赛打完: Story = { args: { moment: "league", stageId: "a" } };
export const 有裁定的淘汰赛: Story = {
  args: { moment: "playoffs", stageId: "p", awards: ["p-u1-0"] },
};
export const 有裁定的混战: Story = {
  args: { moment: "playoffs", stageId: "s", awards: ["s-u1-0"] },
};
export const 混战双败: Story = { args: { moment: "brawls", stageId: "x" } };
export const 混战单败: Story = { args: { moment: "playoffs", stageId: "s" } };
export const 分组抽到一半: Story = { args: { moment: "drawing", stageId: "d" } };
export const 轮空: Story = { args: { moment: "league", stageId: "f" } };
