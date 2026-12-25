import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { LobbyPage } from "@/components/common/lobby/LobbyPage";
import { initSnowfall } from "@/lib/Snowfall";
import LandingPage from "@/pages/LandingPage";
import WhoIsFakerRoomPage from "@/pages/WhoIsFakerRoomPage";
import { stubSiteFeatures } from "@/stories/fixtures/SiteFeatures";
import {
  presetWifRoom,
  WIF_ROOM_ROUTER,
  wifPrivate,
  wifSnapshot,
} from "@/stories/fixtures/WhoIsFaker";
import { SnowBackdrop } from "./SnowSlots";

/**
 * 圣诞落雪放在真实页面上看：时钟固定在节日里，与今天几号无关。
 * 雪花与积雪轮廓每次都不同，不进批量截图；用工具栏切主题与明暗查看。
 */
const meta = {
  title: "公共组件/圣诞落雪",
  component: SnowBackdrop,
  tags: ["no-shot"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => initSnowfall({ now: () => new Date(2026, 11, 25) }),
} satisfies Meta<typeof SnowBackdrop>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 首页：海报、顶栏分隔线与页脚都积雪，几片近雪从海报前飘过；鼠标划过积雪就扫掉，慢慢横推滚成雪球，抓起一个放到另一个头顶就是雪人；雪花跟着鼠标飘。 */
export const Home: Story = {
  name: "首页",
  beforeEach: () => stubSiteFeatures(),
  render: () => (
    <>
      <SnowBackdrop />
      <LandingPage />
    </>
  ),
};

/** 大厅：雪只落在卡片背后，房间卡片的上沿积雪。 */
export const Lobby: Story = {
  name: "大厅",
  parameters: { router: { route: "/whoisfaker" } },
  render: () => (
    <>
      <SnowBackdrop />
      <LobbyPage
        path="/whoisfaker"
        title="Who is"
        logo={{ src: "/assets/Faker.png", alt: "Faker" }}
        titleLabel="Who is Faker"
        rooms={["周五晚上的卧底局", "深夜卧底局", "新手随便玩"].map((name, index) => ({
          roomId: String(4821 + index),
          name,
          hasPassword: index === 1,
          inGame: index === 1,
          allowSpectators: true,
          playerCount: 6 - index,
          spectatorCount: index,
        }))}
        loading={false}
        userName="小明"
        onUserNameChange={fn()}
        onCreate={fn()}
        onSelectRoom={fn()}
      />
    </>
  ),
};

/** 对局房间：只剩稀疏几片，从面板之间的空隙里落过，面板与顶栏都不积雪。 */
export const Room: Story = {
  name: "对局房间",
  parameters: { router: WIF_ROOM_ROUTER },
  beforeEach: () => presetWifRoom(wifSnapshot("day2"), wifPrivate("me", "day2")),
  render: () => (
    <>
      <SnowBackdrop />
      <WhoIsFakerRoomPage />
    </>
  ),
};
