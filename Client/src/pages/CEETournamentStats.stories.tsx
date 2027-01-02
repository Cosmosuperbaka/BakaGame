import type { Meta, StoryObj } from "@storybook/react-vite";
import { panelScene, rating11View } from "@/stories/fixtures/CEETournament";
import { tournamentPageScene } from "@/stories/CEETournamentPageScene";
import CEETournamentPage from "./CEETournamentPage";

const meta = {
  title: "页面/CEE 锦标赛/数据",
  component: CEETournamentPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof CEETournamentPage>;
export default meta;
type Story = StoryObj<typeof meta>;

const finished = (query = ""): Story =>
  tournamentPageScene("finished", {
    tab: "stats",
    role: "player",
    query,
    more: () => ({ stats: panelScene("finished").stats }),
  });

export const 选手榜: Story = finished();
export const 队伍榜: Story = finished("?board=team");
export const 新版评分: Story = tournamentPageScene("finished", {
  tab: "stats",
  more: () => ({ stats: rating11View(panelScene("finished").stats!) }),
});
export const 新版队伍榜: Story = tournamentPageScene("finished", {
  tab: "stats",
  query: "?board=team",
  more: () => ({ stats: rating11View(panelScene("finished").stats!) }),
});
/** 有两个人只打过最短的一场，平均数不作准。 */
export const 有人题数不够: Story = tournamentPageScene("finished", {
  tab: "stats",
  more: () => {
    const stats = panelScene("finished").stats!;
    const [shortest] = stats.matches.toSorted((a, b) => a.questions - b.questions);
    const few = new Set(shortest!.lines.slice(0, 2).map(([id]) => id));
    const matches = stats.matches.map((match) =>
      match === shortest ? match : { ...match, lines: match.lines.filter(([id]) => !few.has(id)) }
    );
    return { stats: { ...stats, matches } };
  },
});
export const 按猜中排: Story = finished("?sort=hits");
export const 只看一个阶段: Story = finished("?stage=s");
export const 赛事进行中: Story = tournamentPageScene("playoffs", {
  tab: "stats",
  more: () => ({ stats: panelScene("playoffs").stats }),
});
export const 还没有数据: Story = tournamentPageScene("signup", {
  tab: "stats",
  more: () => ({ stats: { ...panelScene("playoffs").stats!, matches: [] } }),
});
