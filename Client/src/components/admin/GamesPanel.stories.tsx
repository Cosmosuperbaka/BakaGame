import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { ADMIN_GAMES, adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import { GamesPanel } from "./GamesPanel";

/** 对局：按游戏与房号筛选、翻页，点开一行看笔录。笔录自己的各种状态在 `GameRecordDialog` 的故事里。 */
const meta = {
  title: "Admin/GamesPanel",
  component: GamesPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof GamesPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const ready = () => screen.findByText(ADMIN_GAMES[0].roomId);

export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await ready();
  },
};

/** 房号已填、没有匹配。 */
export const NoMatch: Story = {
  name: "房号无结果",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.type(screen.getByLabelText("房号"), "R00000");
    await screen.findByText("没有符合条件的对局");
    dropFocus();
  },
};

export const Empty: Story = {
  name: "一局都没有",
  beforeEach: () => installAdmin({ "admin/games/list": { items: [], total: 0 } }),
  play: async () => {
    await screen.findByText("还没有打完的对局");
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/games/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/games/list": "error" }),
  play: async () => {
    await screen.findByText("对局记录没有读出来");
  },
};

export const Detail: Story = {
  name: "点开一局",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await userEvent.click(await ready());
    await (await findDialog()).findByRole("button", { name: /第 1 回合/ });
    dropFocus();
  },
};
