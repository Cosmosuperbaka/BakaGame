import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus } from "@/stories/PlayHelpers";
import { ADMIN_USERS, adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import { UsersPanel } from "./UsersPanel";

/** 用户：搜 QQ 号或昵称，只看管理员或封禁中的；点名字打开详情（各态见 UserDetailDialog）。 */
const meta = {
  title: "Admin/UsersPanel",
  component: UsersPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof UsersPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const ready = () => screen.findByText(ADMIN_USERS[1].name);

export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await ready();
  },
};

export const LastPage: Story = {
  name: "末页",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "下一页" }));
    await screen.findByText("第 21–40 条，共 57 条");
    await userEvent.click(screen.getByRole("button", { name: "下一页" }));
    await screen.findByText("第 41–57 条，共 57 条");
    dropFocus();
  },
};

/** 搜索框已填、没有匹配：空态旁边可以一步清掉。 */
export const NoMatch: Story = {
  name: "搜索无结果",
  beforeEach: () => installAdmin({ "admin/users/list": { items: [], total: 0 } }),
  play: async ({ userEvent }) => {
    await userEvent.type(await screen.findByLabelText("QQ 号或昵称"), "不存在的昵称");
    await screen.findByText("没有找到这样的用户");
    dropFocus();
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/users/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/users/list": "error" }),
  play: async () => {
    await screen.findByText("用户列表没有读出来");
  },
};
