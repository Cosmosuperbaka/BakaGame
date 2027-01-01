import type { Meta, StoryObj } from "@storybook/react-vite";
import { matchScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { tournamentStudioPath } from "@/lib/tournament/Labels";
import CEETournamentStudioPage from "./CEETournamentStudioPage";
const meta = {
  title: "页面/CEE 锦标赛/全局导播",
  component: CEETournamentStudioPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => presetCEE({ connected: true }),
} satisfies Meta<typeof CEETournamentStudioPage>;
export default meta;
type Story = StoryObj<typeof meta>;
function scene(
  moment: "drawPlanned" | "drawing" | "drawn" | "finished" | "placed",
  intermission = false
): Story {
  const { view } = tournamentScene(moment);
  const stage = view.stages.find((s) => s.draws.some((d) => d.reveal !== "instant"));
  const draw = stage?.draws.find((d) => d.reveal !== "instant");
  const source =
    intermission || !stage || !draw ? "interval" : "draw/" + stage.id + "/" + draw.round;
  return {
    parameters: {
      router: {
        route: tournamentStudioPath(view.id) + "?source=" + source,
        path: tournamentStudioPath(":tournamentId"),
      },
    },
    beforeEach: () => {
      const fresh = tournamentScene(moment);
      return presetCEETournament({ tournament: watched(fresh.view), self: fresh.self });
    },
  };
}
export const 等待揭签 = scene("drawPlanned");
export const 正在抽签 = scene("drawing");
export const 抽签结果 = scene("drawn");
export const 场间 = scene("drawPlanned", true);

/** 场间的下一场和上一场并排。开赛时间相对于展示时钟固定。 */
export const 场间战报: Story = {
  ...scene("finished", true),
  beforeEach: () => {
    const { view, self } = tournamentScene("finished");
    const previous = view.matches.find(({ result }) => !!result)!;
    const next = view.matches.find(({ id }) => id !== previous.id)!;
    const now = Date.now();
    const preview = {
      ...next,
      title: "下一轮决赛",
      status: "waiting" as const,
      startAt: now + 382000,
      endAt: now + 7200000,
      result: null,
      begun: false,
      live: null,
    };
    return presetCEETournament({
      tournament: watched({ ...view, phase: "running", matches: [previous, preview] }),
      self,
    });
  },
};

/** 已经揭晓三场对阵，主办方还没安排开赛时间。 */
export const 对阵已定: Story = {
  ...scene("placed", true),
  beforeEach: () => {
    const { view, self } = tournamentScene("placed");
    const stage = view.stages.find(
      ({ nodes }) =>
        nodes.length === 3 && nodes.every((n) => n.status === "undrawn" && n.slots.length === 2)
    )!;
    const nodes = stage.nodes.map((node, i) => ({
      ...node,
      status: "ready" as const,
      slots: node.slots.map((slot, j) => ({
        ...slot,
        entrantId: stage.seats[i * 2 + j]!.entrantId,
      })),
    }));
    return presetCEETournament({
      tournament: watched({
        ...view,
        matches: view.matches.filter(({ result }) => !!result),
        stages: view.stages.map((s) => (s.id === stage.id ? { ...s, nodes } : s)),
      }),
      self,
    });
  },
};

export const 分组转播: Story = {
  parameters: {
    router: {
      route: tournamentStudioPath(tournamentScene("playoffs").view.id),
      path: tournamentStudioPath(":tournamentId"),
    },
  },
  beforeEach: () => {
    const { view, self } = tournamentScene("playoffs", "director");
    const match = matchScene("live");
    const entry = view.matches.find(({ id }) => id === match.id)!;
    return presetCEETournament({
      tournament: watched({ ...view, matches: [entry] }),
      self,
      match: watched(match),
    });
  },
};
