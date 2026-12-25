import type { Meta, StoryObj } from "@storybook/react-vite";
import { chronicleStages, type ChronicleHeat } from "@/lib/tournament/Chronicle";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { chronicleView, type ChronicleStory } from "@/stories/fixtures/CEETournamentChronicles";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { CEETournamentChronicleDialog } from "./CEETournamentChronicleDialog";

const noop = () => {};
/** 点开这一届里第一场符合的。 */
function Detail({
  story,
  pick,
}: {
  story: ChronicleStory;
  pick: (entry: ChronicleHeat) => boolean;
}) {
  const view = chronicleView(story);
  const stages = chronicleStages(view.chronicle!);
  const entry = stages.flatMap(({ heats }) => heats).find(pick)!;
  return (
    <CEETournamentStoryScope scene={{ view, self: tournamentScene("finished").self }}>
      <CEETournamentChronicleDialog
        open
        stages={stages}
        heatId={entry.id}
        origin={null}
        onClose={noop}
      />
    </CEETournamentStoryScope>
  );
}

const meta = {
  title: "锦标赛/往届场次",
  component: Detail,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Detail>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 三局两胜带赛评: Story = {
  args: { story: "trios", pick: ({ heat }) => heat.review !== null },
};
export const 有加时的一局: Story = {
  args: { story: "trios", pick: ({ heat }) => heat.games.some(({ extra }) => extra) },
};
export const 弃赛: Story = {
  args: { story: "league", pick: ({ heat }) => heat.sides.some(({ status }) => status) },
};
export const 累计积分的混战: Story = {
  args: { story: "swiss", pick: ({ heat }) => heat.sides.some(({ carry }) => carry > 0) },
};
export const 开局带分的决赛: Story = {
  args: {
    story: "year",
    pick: ({ heat }) => heat.up === 1 && heat.sides.some(({ adjust }) => adjust > 0),
  },
};
export const 只留下名单: Story = { args: { story: "rooms", pick: () => true } };
