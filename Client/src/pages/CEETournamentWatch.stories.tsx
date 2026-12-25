import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { tournamentPageScene } from "@/stories/CEETournamentPageScene";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import {
  crowded,
  inStep,
  matchScene,
  unsolved,
  type MatchMoment,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { dropped, presetCEE, watched } from "@/stories/StorePresets";
import CEETournamentPage from "./CEETournamentPage";

const meta = {
  title: "页面/CEE 锦标赛/观战",
  component: CEETournamentPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    presetCEE({ connected: true });
    return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  },
} satisfies Meta<typeof CEETournamentPage>;
export default meta;
type Story = StoryObj<typeof meta>;

/** 打开观战页看某一场的某个局面。 */
const watching = (
  match: MatchMoment,
  {
    moment = "playoffs",
    role,
    alter = (view) => view,
  }: {
    moment?: TournamentMoment;
    role?: TournamentRole;
    /** 改出故事数据里没有的样子。 */
    alter?: (match: CEETournamentMatchView) => CEETournamentMatchView;
  } = {}
): Story =>
  tournamentPageScene(moment, {
    role,
    tab: "watch",
    query: `?match=${matchScene(match).id}`,
    alter: ({ view, self }) => ({ self, view: inStep(view, alter(matchScene(match))) }),
    more: () => ({ match: watched(alter(matchScene(match))) }),
  });

export const 答题中: Story = watching("live");
export const 看得到作答: Story = watching("xray");
export const 一题结束: Story = watching("settled");
export const 没有人猜中: Story = watching("xray", {
  alter: (match) => unsolved(match, ["miss", "idle"]),
});
export const 加时又打平: Story = watching("overtime", {
  alter: (match) => unsolved(match, ["miss", "miss"]),
});
export const 裁判正在商量: Story = watching("settled", {
  alter: (match) => ({ ...match, deliberating: true }),
});
export const 断线: Story = {
  ...tournamentPageScene("playoffs", {
    tab: "watch",
    query: `?match=${matchScene("xray").id}`,
    alter: ({ view, self }) => ({ self, view: inStep(view, matchScene("xray")) }),
    more: () => ({ match: dropped((at) => matchScene("xray", at)) }),
  }),
};
export const 换局: Story = watching("betweenGames");
export const 加时: Story = watching("overtime");
export const 暂停: Story = watching("paused");
export const 打完: Story = watching("finished");
export const 还没开打: Story = watching("before", { moment: "groups" });
export const 混战: Story = watching("brawl");
export const 十二人混战: Story = watching("brawl", {
  alter: (match) => crowded(match, 12),
});
export const 混战打完: Story = watching("brawlFinished");
export const 总计时混战: Story = watching("clock", { moment: "brawls" });
export const 轮到自己: Story = watching("live", { role: "player" });
