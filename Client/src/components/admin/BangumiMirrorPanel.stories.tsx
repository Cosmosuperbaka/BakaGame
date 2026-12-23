import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus } from "@/stories/PlayHelpers";
import { adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import {
  MIRROR_DEGRADED,
  MIRROR_HEALTHY,
  MIRROR_READER,
  MIRROR_STALE,
} from "@/stories/fixtures/BangumiMirror";
import { BangumiMirrorPanel } from "./BangumiMirrorPanel";

const STATUS = "admin/bangumiMirror/status";

/** 番剧数据：先说正不正常，再给几项数字，细节收在「更多」里。 */
const meta = {
  title: "Admin/BangumiMirrorPanel",
  component: BangumiMirrorPanel,
  decorators: [adminPanelFrame],
} satisfies Meta<typeof BangumiMirrorPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMore: Story["play"] = async ({ userEvent }) => {
  await userEvent.click(await screen.findByRole("button", { name: "更多" }));
  dropFocus();
};

export const Healthy: Story = {
  name: "正常",
  beforeEach: () => installAdmin({ [STATUS]: MIRROR_HEALTHY }),
};

export const HealthyDetails: Story = {
  name: "正常 · 展开更多",
  beforeEach: () => installAdmin({ [STATUS]: MIRROR_HEALTHY }),
  play: openMore,
};

export const Stale: Story = {
  name: "更新停滞",
  beforeEach: () => installAdmin({ [STATUS]: MIRROR_STALE }),
};

export const Degraded: Story = {
  name: "资料库用不了",
  beforeEach: () => installAdmin({ [STATUS]: MIRROR_DEGRADED }),
  play: openMore,
};

export const ReadOnlyShard: Story = {
  name: "由另一个进程更新",
  beforeEach: () => installAdmin({ [STATUS]: MIRROR_READER }),
  play: openMore,
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ [STATUS]: "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ [STATUS]: "error" }),
  play: async () => {
    await screen.findByText("番剧数据的状态没有读出来");
  },
};
