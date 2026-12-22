import type { CEEPrivateMatchBroadcastView } from "@/hooks/UseCEEPrivateMatchBroadcast";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { CEEPrivateMatchBroadcast } from "@/components/cee/CEEPrivateMatchBroadcast";

const score: CEEPrivateMatchBroadcastView = {
  matchId: "fixture-match",
  revision: 12,
  phase: "open",
  scores: [
    { label: "蓝队", score: 30, matchPoint: true },
    { label: "红队", score: 27, matchPoint: false },
  ],
  liveGuesses: [
    {
      entrantLabel: "蓝队 · 1号",
      kind: "wrong",
      characterLabel: "时崎狂三",
      feedback: { year: "-", rating: "=" },
    },
    { entrantLabel: "红队 · 1号", kind: "complete" },
  ],
};

const meta = {
  title: "CEE/PrivateMatchBroadcast",
  component: CEEPrivateMatchBroadcast,
  args: { cursor: score, snapshot: score },
} satisfies Meta<typeof CEEPrivateMatchBroadcast>;

export default meta;
type Story = StoryObj<typeof meta>;

export const LiveGuesses: Story = {};
export const Disconnected: Story = { args: { cursor: null } };
