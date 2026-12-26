import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import {
  awardMatch,
  finishedStats,
  TOURNAMENT_ID,
  tournamentScene,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { dropFocus, findDialog } from "@/stories/PlayHelpers";
import { presetFinishedStats } from "@/stories/StorePresets";
import { CEETournamentMatchDialog } from "./CEETournamentMatchDialog";
import {
  CEETournamentScopeContext,
  useCEETournamentScopeValue,
  type TournamentMatchTarget,
} from "../CEETournamentScope";

const noop = () => {};
function Detail({
  moment,
  role,
  award,
  pick,
}: {
  moment: TournamentMoment;
  role?: TournamentRole;
  /** 把这一场改成裁定的，写上原因。 */
  award?: string;
  pick: (view: ReturnType<typeof tournamentScene>["view"]) => TournamentMatchTarget;
}) {
  const { view: played, self } = tournamentScene(moment, role);
  const view = award === undefined ? played : awardMatch(played, pick(played).matchId ?? "", award);
  const scope = useCEETournamentScopeValue(view, self, noop);
  return (
    <CEETournamentScopeContext.Provider value={scope}>
      <CEETournamentMatchDialog open target={pick(view)} origin={null} onClose={noop} />
    </CEETournamentScopeContext.Provider>
  );
}
const node = (nodeId: string) => () => ({ nodeId, matchId: null });
const played =
  (nodeId: string) =>
  ({ matches }: ReturnType<typeof tournamentScene>["view"]) => ({
    nodeId,
    matchId: matches.find((match) => match.nodeId === nodeId)?.id ?? null,
  });

const meta = {
  title: "锦标赛/对局详情",
  component: Detail,
  parameters: { layout: "fullscreen" },
  beforeEach: () => presetFinishedStats(TOURNAMENT_ID, finishedStats()),
} satisfies Meta<typeof Detail>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 三局两胜打完: Story = {
  args: { moment: "finished", role: "player", pick: played("p-u1-0") },
};
/** 滚到本场数据那一段；给了局数就再单看那一局。 */
const seeStats =
  (game?: number): NonNullable<Story["play"]> =>
  async () => {
    const dialog = await findDialog();
    const stats = within(await dialog.findByRole("region", { name: "本场数据" }));
    const note = await stats.findByText(/Rating 的 1.00 是/);
    if (game) await userEvent.click(stats.getByRole("radio", { name: `第 ${game} 局` }));
    note.scrollIntoView({ block: "end" });
    dropFocus();
  };
export const 三局打满: Story = {
  args: { moment: "finished", role: "player", pick: played("p-u3-0") },
};
/** 单看其中一局：题数、最佳与 Rating 都换成那一局的。 */
export const 只看第二局的数据: Story = { args: 三局打满.args, play: seeStats(2) };
/** 局数多到一行放不下：可以横滑，选中的那一局自己滚进来。 */
export const 看第六局的数据: Story = {
  args: 三局打满.args,
  beforeEach: () => {
    const { matchId } = 三局打满.args!.pick!(tournamentScene("finished").view);
    const { games, ...stats } = finishedStats()[matchId!]!;
    const seven = Array.from({ length: 7 }, (_, index) => ({
      ...games[index % games.length]!,
      game: index + 1,
    }));
    presetFinishedStats(TOURNAMENT_ID, { [matchId!]: { ...stats, games: seven } });
  },
  play: seeStats(6),
};
export const 混战打完: Story = {
  args: { moment: "finished", pick: played("s-f1-0") },
  play: seeStats(),
};
export const 正在进行: Story = {
  args: {
    moment: "playoffs",
    pick: ({ matches }) => ({
      nodeId: null,
      matchId: matches.find(({ status }) => status === "live")!.id,
    }),
  },
};
export const 选手可以进场: Story = {
  args: {
    moment: "playoffs",
    role: "player",
    pick: ({ matches }) => ({
      nodeId: null,
      matchId: matches.find(({ status }) => status === "live")!.id,
    }),
  },
};
export const 单独改过规则: Story = {
  args: {
    moment: "playoffs",
    pick: ({ matches }) => ({
      nodeId: null,
      matchId: matches.find(({ overrides }) => Object.keys(overrides).length > 0)!.id,
    }),
  },
};
export const 混战: Story = {
  args: {
    moment: "finished",
    pick: ({ matches }) => ({
      nodeId: null,
      matchId: matches.find(({ entrantIds }) => entrantIds.length > 2)!.id,
    }),
  },
};
export const 表演赛: Story = {
  args: {
    moment: "finished",
    pick: ({ matches }) => ({
      nodeId: null,
      matchId: matches.find(({ exhibition }) => exhibition)!.id,
    }),
  },
};
export const 裁定的赛果: Story = {
  args: { ...三局两胜打完.args, award: "对手中途退赛" },
};
export const 混战裁定: Story = {
  args: {
    moment: "playoffs",
    award: "一方全程没有到场",
    pick: ({ stages }) => {
      const { nodes } = stages.find(({ id }) => id === "s")!;
      return { nodeId: nodes[0]!.id, matchId: nodes[0]!.matchId };
    },
  },
};
export const 还没排期: Story = { args: { moment: "signup", pick: node("p-f1-0") } };

type View = ReturnType<typeof tournamentScene>["view"];
const first = (view: View, wanted: (match: View["matches"][number]) => boolean) => ({
  nodeId: null,
  matchId: view.matches.find(wanted)!.id,
});
const press =
  (name: string): NonNullable<Story["play"]> =>
  async () => {
    const dialog = await findDialog();
    await userEvent.click(await dialog.findByRole("button", { name }));
    dropFocus();
  };
const waiting = (view: View) =>
  first(view, ({ status, exhibition }) => status === "waiting" && !exhibition);
const live = (view: View) => first(view, ({ status }) => status === "live");
const managed = (moment: TournamentMoment, pick: (view: View) => TournamentMatchTarget) => ({
  moment,
  role: "manager" as const,
  pick,
});
export const 管理未开打: Story = { args: managed("league", waiting) };
export const 管理进行中: Story = { args: managed("playoffs", live) };
export const 安排待安排的: Story = {
  args: managed("playoffs", ({ stages }) => ({
    nodeId: stages.flatMap(({ nodes }) => nodes).find(({ status }) => status === "ready")!.id,
    matchId: null,
  })),
};
export const 修改安排: Story = { args: managed("league", waiting), play: press("修改安排") };
export const 换裁判与导播: Story = { args: managed("playoffs", live), play: press("裁判与导播") };
export const 延长时间: Story = { args: managed("playoffs", live), play: press("延长时间") };
export const 裁定一对一: Story = { args: managed("playoffs", live), play: press("裁定赛果") };
/** 决赛打完了，半决赛已经不能改判；决赛自己后面没有别的场次。 */
export const 后面已经开打: Story = {
  args: { moment: "finished", role: "manager", pick: played("p-u1-0") },
};
export const 混战改判: Story = {
  args: managed("finished", (view) => first(view, ({ entrantIds }) => entrantIds.length > 2)),
  play: press("改判"),
};
export const 裁判看未排期可开练习房: Story = {
  tags: ["overlay"],
  args: { moment: "signup", role: "referee", pick: node("p-f1-0") },
};
export const 裁判看进行中可开练习房: Story = {
  tags: ["overlay"],
  args: { moment: "playoffs", role: "referee", pick: live },
};
export const 裁判看表演赛可开练习房: Story = {
  tags: ["overlay"],
  args: {
    moment: "finished",
    role: "referee",
    pick: ({ matches }) => ({
      nodeId: null,
      matchId: matches.find(({ exhibition }) => exhibition)!.id,
    }),
  },
};
export const 管理待安排可开练习房: Story = {
  tags: ["overlay"],
  args: managed("playoffs", ({ stages }) => ({
    nodeId: stages.flatMap(({ nodes }) => nodes).find(({ status }) => status === "ready")!.id,
    matchId: null,
  })),
};
