import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { ADMIN_REVIEWS, adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import { AntiCheatPanel } from "./AntiCheatPanel";

/** 反作弊：等人看的可疑记录；点开看依据、每次隔了几秒和这个人最近的记录，再决定放行还是处置。 */
const meta = {
  title: "Admin/AntiCheatPanel",
  component: AntiCheatPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof AntiCheatPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const first = ADMIN_REVIEWS[0];
const ready = () => screen.findAllByText(first.playerName);

export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await ready();
  },
};

export const Empty: Story = {
  name: "没有待复核",
  beforeEach: () => installAdmin({ "admin/antiCheat/list": { items: [], total: 0 } }),
  play: async () => {
    await screen.findByText("没有待复核的记录");
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/antiCheat/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/antiCheat/list": "error" }),
  play: async () => {
    await screen.findByText("可疑记录没有读出来");
  },
};

const openFirst = async (userEvent: { click: (element: Element) => Promise<void> }) => {
  await userEvent.click((await ready())[0]);
  return await findDialog();
};

export const Detail: Story = {
  name: "详情",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    const dialog = await openFirst(userEvent);
    await dialog.findByText(/^最近 30 天有/);
    dropFocus();
  },
};

/** 近期记录读不出来：只空这一小块，照样能做决定。 */
export const DetailHistoryFailed: Story = {
  name: "详情 · 近期记录失败",
  beforeEach: () => installAdmin({ "admin/antiCheat/history": "error" }),
  play: async ({ userEvent }) => {
    const dialog = await openFirst(userEvent);
    await dialog.findByText("近期记录没有读出来");
    dropFocus();
  },
};

export const ActionFailed: Story = {
  name: "详情 · 处置失败",
  beforeEach: () => installAdmin({ "admin/antiCheat/setStatus": "error" }),
  play: async ({ userEvent }) => {
    const dialog = await openFirst(userEvent);
    await userEvent.click(await dialog.findByRole("button", { name: "放行" }));
    await dialog.findByRole("alert");
    dropFocus();
  },
};
