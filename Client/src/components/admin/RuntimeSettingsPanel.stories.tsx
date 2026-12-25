import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { adminPanelFrame, installAdmin } from "@/stories/fixtures/Admin";
import { RuntimeSettingsPanel } from "./RuntimeSettingsPanel";

/** 功能开关：按用途分组，拨开关先确认，版本门槛在弹窗里改；改完马上生效。 */
const meta = {
  title: "Admin/RuntimeSettingsPanel",
  component: RuntimeSettingsPanel,
  tags: ["overlay"],
  decorators: [adminPanelFrame],
} satisfies Meta<typeof RuntimeSettingsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

type Pointer = { click: (element: Element) => Promise<void> };
const toggle = async (userEvent: Pointer, name: string) => {
  await userEvent.click(await screen.findByRole("switch", { name }));
  return findDialog();
};
const editVersion = async (userEvent: Pointer, name: string) => {
  await userEvent.click(await screen.findByRole("button", { name: `修改${name}最低版本` }));
  return findDialog();
};

/** 含 24 个字的昵称：名字在自己那一行里折行，右边的开关与按钮不动。 */
export const WithData: Story = {
  name: "有数据",
  beforeEach: () => installAdmin(),
  play: async () => {
    await screen.findByRole("switch", { name: "谁是卧底" });
  },
};

export const TurnOff: Story = {
  name: "关掉前确认",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await toggle(userEvent, "猜歌单人模式");
    dropFocus();
  },
};

export const TurnOffFailed: Story = {
  name: "没关成",
  beforeEach: () => installAdmin({ "admin/settings/set": "error" }),
  play: async ({ userEvent }) => {
    const dialog = await toggle(userEvent, "猜歌单人模式");
    await userEvent.click(dialog.getByRole("button", { name: "关掉" }));
    await dialog.findByRole("alert");
    dropFocus();
  },
};

export const EditVersion: Story = {
  name: "修改最低版本",
  beforeEach: () => installAdmin(),
  play: async ({ userEvent }) => {
    await editVersion(userEvent, "桌面客户端");
    dropFocus();
  },
};

/** 保存中：保存钮转圈，弹窗不能关。 */
export const EditVersionSaving: Story = {
  name: "修改最低版本，保存中",
  beforeEach: () => installAdmin({ "admin/settings/set": "pending" }),
  play: async ({ userEvent }) => {
    const dialog = await editVersion(userEvent, "桌面客户端");
    await userEvent.click(dialog.getByRole("button", { name: "保存" }));
    dropFocus();
  },
};

export const Loading: Story = {
  name: "加载中",
  beforeEach: () => installAdmin({ "admin/settings/list": "pending" }),
};

export const Failed: Story = {
  name: "读取失败",
  beforeEach: () => installAdmin({ "admin/settings/list": "error" }),
  play: async () => {
    await screen.findByRole("alert");
  },
};
