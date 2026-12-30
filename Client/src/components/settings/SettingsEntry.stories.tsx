import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { initSnowfall } from "@/lib/Snowfall";
import { configureNetworkRoutes, getNetworkRoutes } from "@/lib/NetworkRoutes";
import { setSoundEnabled } from "@/lib/SoundEffects";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { STORY_PROFILE, presetAccount } from "@/stories/fixtures/Account";
import { SettingsDialog } from "./SettingsDialog";
import { SettingsEntry } from "./SettingsEntry";

const meta = {
  title: "公共组件/SettingsEntry",
  component: SettingsEntry,
  decorators: [
    (Story) => (
      <div className="flex items-center justify-end rounded-md border bg-panel p-2">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SettingsEntry>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 入口只有一枚齿轮，打开后才是完整设置面板（见下一条故事）。 */
export const Entry: Story = { name: "入口", tags: ["no-shot"] };

function OpenSettings({ agentsBlocked }: { agentsBlocked?: boolean }) {
  const [open, setOpen] = useState(true);
  return <SettingsDialog open={open} onOpenChange={setOpen} agentsBlocked={agentsBlocked} />;
}

/** 已下发两条游戏线路，展示可用的选择器与测速入口。 */
export const DialogOpen: Story = {
  name: "设置面板",
  render: () => <OpenSettings />,
  tags: ["overlay"],
  beforeEach: () => {
    const previous = getNetworkRoutes().routes;
    configureNetworkRoutes({
      default: "https://local.example.com",
      international: "https://world.example.com",
      preferred: "default",
    });
    return () => configureNetworkRoutes(previous);
  },
};

/** 已登录：云同步节不再有「当前未登录」的补充说明。 */
export const SignedIn: Story = {
  name: "设置面板 · 已登录",
  render: () => <OpenSettings />,
  tags: ["overlay"],
  beforeEach: () => presetAccount({ status: "signedIn", profile: STORY_PROFILE }),
};

/** 「连接信息」折叠区展开：站点连接状态、端点地址与复制按钮。 */
export const ConnectionOpen: Story = {
  name: "设置面板 · 连接信息展开",
  render: () => <OpenSettings />,
  tags: ["overlay"],
  beforeEach: () => presetAccount({ status: "guest" }),
  play: async ({ userEvent }) => {
    const dialog = await findDialog();
    await userEvent.click(dialog.getByRole("button", { name: "连接信息" }));
    await dialog.findByText("复制地址");
    dropFocus();
  },
};

/** 节日期间：外观一节多出「圣诞落雪」。场景不加载，截图里没有随机的雪。 */
export const SnowSeason: Story = {
  name: "设置面板 · 节日期间",
  render: () => <OpenSettings />,
  tags: ["overlay"],
  beforeEach: () => {
    const restoreAccount = presetAccount({ status: "guest" });
    const stopSnowfall = initSnowfall({
      now: () => new Date(2026, 11, 25),
      loadScene: () => new Promise(() => {}),
    });
    return () => {
      stopSnowfall();
      restoreAccount();
    };
  },
};

/** 关掉提示音：音量滑块与读数一起置灰。 */
export const SoundOff: Story = {
  name: "设置面板 · 提示音关闭",
  render: () => <OpenSettings />,
  tags: ["overlay"],
  beforeEach: () => {
    const restoreAccount = presetAccount({ status: "guest" });
    setSoundEnabled(false);
    return () => {
      setSoundEnabled(true);
      restoreAccount();
    };
  },
};

/** 在房间里打开、房主没开 MCP：配对区给出限制说明。 */
export const RoomBlocked: Story = {
  name: "设置面板 · 房间未开 MCP",
  render: () => <OpenSettings agentsBlocked />,
  tags: ["overlay"],
  beforeEach: () => presetAccount({ status: "guest" }),
};
