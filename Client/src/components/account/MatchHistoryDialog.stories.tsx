import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { stubApi } from "@/stories/fixtures/Account";
import { REPLAY_ITEMS } from "@/stories/fixtures/Replay";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { MatchHistoryDialog } from "./MatchHistoryDialog";

/** 我的对局：本人打过的每一场，点开就能看回放。接口由故事桩住。 */
function OpenHistory() {
  const [open, setOpen] = useState(true);
  return <MatchHistoryDialog open={open} onOpenChange={setOpen} />;
}

const meta = {
  title: "账号/我的对局",
  tags: ["overlay"],
  component: OpenHistory,
  play: async () => {
    await findDialog("我的对局");
    dropFocus();
  },
} satisfies Meta<typeof OpenHistory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "列表",
  beforeEach: () =>
    stubApi({ "replays/list": { items: REPLAY_ITEMS, total: REPLAY_ITEMS.length } }),
};
export const Empty: Story = {
  name: "还没有对局",
  beforeEach: () => stubApi({ "replays/list": { items: [], total: 0 } }),
};
export const Loading: Story = {
  name: "正在读取",
  beforeEach: () => stubApi({ "replays/list": "pending" }),
};
export const Failed: Story = {
  name: "没有读出来",
  beforeEach: () => stubApi({ "replays/list": "error" }),
};
