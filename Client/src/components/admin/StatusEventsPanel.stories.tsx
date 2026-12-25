import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { ADMIN_STATUS_EVENTS, adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import { StatusEventsPanel } from "./StatusEventsPanel";

/** 状态公告：进行中的成卡、可以直接推进，历史成列表；发布与修改表单，删除确认。 */
const meta = {
  title: "Admin/StatusEventsPanel",
  component: StatusEventsPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof StatusEventsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const LONGEST = ADMIN_STATUS_EVENTS[1].title;
const ready = () => screen.findByText(LONGEST);

export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await ready();
  },
};

/** 末页：历史翻到第 21–26 条，进行中的仍在最前。 */
export const LastPage: Story = {
  name: "末页",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "下一页" }));
    await screen.findByText(ADMIN_STATUS_EVENTS[21].title);
    dropFocus();
  },
};

export const Empty: Story = {
  name: "一条都没有",
  beforeEach: () => installAdmin({ "admin/statusEvents/list": { items: [], total: 0 } }),
  play: async () => {
    await screen.findByText("还没有发过公告");
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/statusEvents/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/statusEvents/list": "error" }),
  play: async () => {
    await screen.findByText("公告没有读出来");
  },
};

export const AdvanceFailed: Story = {
  name: "推进 · 没成功",
  beforeEach: () => installAdmin({ "admin/statusEvents/update": "error" }),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: `把「${LONGEST}」改为已定位` }));
    await screen.findByRole("alert");
    dropFocus();
  },
};

/** 发布维护：结束早于开始，发布按钮禁用、结束框标红。 */
export const CreateInvalid: Story = {
  name: "发布 · 校验错误",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "发布公告" }));
    const dialog = await findDialog();
    await userEvent.click(dialog.getByRole("radio", { name: "维护" }));
    await userEvent.type(dialog.getByLabelText("公告标题"), "数据库升级");
    await userEvent.type(dialog.getByLabelText("想告诉玩家什么"), "大概停半小时。");
    await userEvent.click(dialog.getByRole("button", { name: "搜索索引" }));
    await userEvent.type(dialog.getByLabelText("预计什么时候结束"), "2026-12-01T10:00");
    dropFocus();
  },
};

/** 保存失败：失败说明与改到一半的内容都留在弹窗里。 */
export const EditFailed: Story = {
  name: "修改 · 保存失败",
  beforeEach: () => installAdmin({ "admin/statusEvents/update": "error" }),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: `修改「${LONGEST}」` }));
    const dialog = await findDialog();
    await userEvent.click(dialog.getByRole("combobox", { name: "进度" }));
    await userEvent.click(await screen.findByRole("option", { name: "观察中" }));
    await userEvent.click(dialog.getByRole("button", { name: "保存" }));
    await dialog.findByRole("alert");
    dropFocus();
  },
};

export const ConfirmDelete: Story = {
  name: "删除确认",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: `修改「${LONGEST}」` }));
    await userEvent.click(await screen.findByRole("button", { name: "删除这条公告" }));
    await screen.findByRole("dialog", { name: "删除这条公告？" });
    dropFocus();
  },
};
