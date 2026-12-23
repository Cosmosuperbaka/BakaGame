import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import {
  ADMIN_OVERVIEW,
  ADMIN_SENTRY_OFF,
  adminPanelFrame,
  installAdmin,
} from "@/stories/fixtures/Admin";
import { OverviewPanel } from "./OverviewPanel";

/** 后台概览：等着处理的、此刻在线、每天的走势、大家在看与运行状况，接口由共享夹具桩住。 */
const meta = {
  title: "Admin/OverviewPanel",
  component: OverviewPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof OverviewPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await screen.findByRole("list", { name: "没解决的问题" });
  },
};

/** 30 天的对局：柱子变细，键盘停在最后一天时说明贴着右缘。 */
export const ThirtyDays: Story = {
  name: "30 天 · 看某一天",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await userEvent.click(await screen.findByRole("radio", { name: "30 天" }));
    await userEvent.click(screen.getByRole("radio", { name: "对局" }));
    const chart = await screen.findByRole("img", { name: /近 30 天的对局/ });
    chart.focus();
    await userEvent.keyboard("{End}");
  },
};

/** 没有事要处理、没有人在线、没有人来过、没接监控：每一块都只剩一句话。 */
export const Quiet: Story = {
  name: "一切都空着",
  beforeEach: () =>
    installAdmin({
      "admin/stats/overview": {
        ...ADMIN_OVERVIEW,
        feedback: { open: 0, processing: 0, resolved: 0, closed: 0 },
        antiCheatOpen: 0,
        live: {
          faker: { rooms: 0, onlinePlayers: 0 },
          song: { rooms: 0, onlinePlayers: 0 },
          cee: { rooms: 0, onlinePlayers: 0 },
        },
        daily: ADMIN_OVERVIEW.daily.slice(-7).map((day) => ({
          ...day,
          visitors: 0,
          signedInVisitors: 0,
          views: 0,
          newUsers: 0,
          games: { faker: 0, song: 0, cee: 0 },
          roundPlayers: 0,
        })),
        pages: [],
      },
      "admin/stats/sentry": ADMIN_SENTRY_OFF,
    }),
  play: async () => {
    await screen.findByText("都处理完了");
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () =>
    installAdmin({
      "admin/stats/overview": "pending",
      "admin/stats/sentry": "pending",
    }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () =>
    installAdmin({
      "admin/stats/overview": "error",
      "admin/stats/sentry": "error",
    }),
  play: async () => {
    await screen.findByText("概览没有读出来");
  },
};
