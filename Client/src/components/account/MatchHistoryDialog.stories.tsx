import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { GameId } from "@bakagame/shared";
import { stubApi } from "@/stories/fixtures/Account";
import { REPLAY_ITEMS } from "@/stories/fixtures/Replay";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { MatchHistoryDialog } from "./MatchHistoryDialog";

/** 我的对局：本人参加并已关闭的房间，点开就能看回放。接口由故事桩住。 */
function OpenHistory({ initialGame = null }: { initialGame?: GameId | null }) {
  const [open, setOpen] = useState(true);
  return <MatchHistoryDialog open={open} onOpenChange={setOpen} initialGame={initialGame} />;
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
export const FilteredByGame: Story = {
  name: "按游戏筛选 · 猜歌",
  args: { initialGame: "song" },
  beforeEach: () => {
    const items = REPLAY_ITEMS.filter((item) => item.game === "song");
    return stubApi({ "replays/list": { items, total: items.length } });
  },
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
