import type { Meta, StoryObj } from "@storybook/react-vite";
import { SONG_REPLAY } from "@/stories/fixtures/GameReplay";
import { GameReplayPlayer } from "./GameReplayPlayer";

const meta = {
  title: "公共组件/对局回放",
  component: GameReplayPlayer,
  args: { replay: SONG_REPLAY },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-3xl p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof GameReplayPlayer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const MultipleRounds: Story = { name: "跨回合回放" };
export const SummaryOnly: Story = {
  name: "仅有结算记录",
  args: { replay: { ...SONG_REPLAY, rounds: SONG_REPLAY.rounds.slice(1) } },
};
export const Empty: Story = {
  name: "无可见回合",
  args: { replay: { ...SONG_REPLAY, rounds: [] } },
};
