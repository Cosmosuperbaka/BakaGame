import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus } from "@/stories/PlayHelpers";
import { adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import { AuditPanel } from "./AuditPanel";

/** 操作记录：按天分组，一条一句话；按操作筛选，每页 30 条。 */
const meta = {
  title: "Admin/AuditPanel",
  component: AuditPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof AuditPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await screen.findByText("第 1–30 条，共 95 条");
  },
};

export const LastPage: Story = {
  name: "末页",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    for (const range of [
      "第 31–60 条，共 95 条",
      "第 61–90 条，共 95 条",
      "第 91–95 条，共 95 条",
    ]) {
      await userEvent.click(await screen.findByRole("button", { name: "下一页" }));
      await screen.findByText(range);
    }
    dropFocus();
  },
};

export const Filtered: Story = {
  name: "只看封禁",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await screen.findByText("第 1–30 条，共 95 条");
    await userEvent.click(screen.getByRole("combobox", { name: "操作" }));
    await userEvent.click(await screen.findByRole("option", { name: "封禁" }));
    dropFocus();
  },
};

export const Empty: Story = {
  name: "没有记录",
  beforeEach: () => installAdmin({ "admin/audit/list": { items: [], total: 0 } }),
  play: async () => {
    await screen.findByText("还没有操作记录");
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/audit/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/audit/list": "error" }),
  play: async () => {
    await screen.findByText("操作记录没有读出来");
  },
};
