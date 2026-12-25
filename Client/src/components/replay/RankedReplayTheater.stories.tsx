import type { Meta, StoryObj } from "@storybook/react-vite";
import { stubApi } from "@/stories/fixtures/Account";
import { rankedReplay } from "@/stories/fixtures/Replay";
import { RankedReplayTheater } from "./RankedReplayTheater";

/** 排位的放映：记分牌跟着步骤走，双方的猜测表并排长出来。 */
const meta = {
  title: "对局回放/排位",
  component: RankedReplayTheater,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  args: { replay: rankedReplay(), onLeave: () => {} },
  beforeEach: () => stubApi({ "replays/characterImage": { imageUrl: null } }),
  decorators: [
    (Story) => (
      <div className="h-screen">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RankedReplayTheater>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playing: Story = {
  name: "对局中",
  args: { start: { chapter: 0, step: 5, playing: false } },
};
export const Reveal: Story = {
  name: "一局揭晓",
  args: { start: { chapter: 0, step: 99, playing: false } },
};
export const Overtime: Story = {
  name: "加时",
  args: { start: { chapter: 2, step: 6, playing: false } },
};
