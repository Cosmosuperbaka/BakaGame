import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CEETournamentLoss, CEETournamentView } from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentForceDialog } from "./CEETournamentForceDialog";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "./CEETournamentScope";

const noop = () => {};
/** 站点管理员强行改动时问的那一句；会带掉哪些由服务端给，这里照赛况挑几处。 */
function Asked({
  title,
  description,
  confirmLabel,
  lossOf,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  lossOf: (view: CEETournamentView) => CEETournamentLoss;
}) {
  const { view, self } = tournamentScene("placed", "manager");
  return (
    <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(view, self, noop)}>
      <CEETournamentForceDialog
        loss={lossOf(view)}
        title={title}
        description={description}
        confirmLabel={confirmLabel}
        busy={false}
        onCancel={noop}
        onConfirm={noop}
      />
    </CEETournamentScopeContext.Provider>
  );
}

const meta = {
  title: "锦标赛/强行改动",
  component: Asked,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Asked>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 改赛制带掉几场: Story = {
  args: {
    title: "强行改动赛制？",
    description: "赛制已经锁定，保存后大家看到的赛程会立刻跟着变。",
    confirmLabel: "强行保存",
    lossOf: ({ matches }) => ({
      draws: [{ stageId: "o", round: "u1" }],
      matchIds: matches.map(({ id }) => id),
    }),
  },
};
export const 没有别的要作废: Story = {
  args: { ...改赛制带掉几场.args!, lossOf: () => ({ draws: [], matchIds: [] }) },
};
