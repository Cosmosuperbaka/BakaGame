import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CEETournamentDrawView, CEETournamentView } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS, ceeTournamentDrawOrder } from "@bakagame/shared/values";
import {
  tournamentScene,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { tournamentPageScene } from "@/stories/CEETournamentPageScene";
import { presetCEETournament, watched } from "@/stories/StorePresets";
import { serverNow } from "@/stores/UseServerClock";
import CEETournamentPage from "./CEETournamentPage";

const meta = {
  title: "页面/CEE 锦标赛/定对阵",
  component: CEETournamentPage,
  tags: ["page"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof CEETournamentPage>;
export default meta;
type Story = StoryObj<typeof meta>;

/** 换掉某个阶段的抽签。 */
const withDraw = (
  view: CEETournamentView,
  stageId: string,
  draw: CEETournamentDrawView
): CEETournamentView => ({
  ...view,
  stages: view.stages.map((stage) =>
    stage.id === stageId ? { ...stage, draws: [draw], drawable: [], groups: [] } : stage
  ),
});
/** 一轮签揭晓到第几签时大家看到的样子。 */
function revealedTo(
  draw: CEETournamentDrawView,
  kind: "split" | "swiss",
  revealed: number
): CEETournamentDrawView {
  const shown = new Set(ceeTournamentDrawOrder(kind, draw.groups).slice(0, revealed).map(String));
  return {
    ...draw,
    revealed,
    status: revealed < draw.total ? "drawing" : "done",
    groups: draw.groups.map((group, index) =>
      group.map((id, slot) => (shown.has(String([index, slot])) ? id : null))
    ),
  };
}
const drawn = () => tournamentScene("drawn").view.stages.find(({ id }) => id === "d")!.draws[0]!;
const page = (
  moment: TournamentMoment,
  stage: string,
  role: TournamentRole,
  alter?: (view: CEETournamentView) => CEETournamentView
) =>
  tournamentPageScene(moment, {
    role,
    tab: "bracket",
    query: `?stage=${stage}`,
    alter: ({ view, self }) => ({ view: alter ? alter(view) : view, self }),
  });

export const 约好了: Story = page("drawPlanned", "d", "guest");
export const 主办方等开始: Story = page("drawPlanned", "d", "manager");
export const 主办方还没安排: Story = page("drawPlanned", "d", "manager", (view) => ({
  ...view,
  stages: view.stages.map((stage) => ({ ...stage, draws: [] })),
}));
export const 正在抽: Story = page("drawing", "d", "guest");
export const 主办方揭晓: Story = page("drawing", "d", "manager");

/** 从第几签看起，每隔几秒自己往下走。 */
const running = (from: number): Story => {
  const at = (revealed: number) => (view: CEETournamentView) =>
    withDraw(view, "d", {
      ...revealedTo(drawn(), "split", revealed),
      reveal: "auto",
      nextAt: revealed < 12 ? serverNow() + CEE_TOURNAMENT_LIMITS.drawStepMs : null,
    });
  const scene = page("drawing", "d", "guest", at(from));
  return {
    ...scene,
    beforeEach: () => {
      scene.beforeEach();
      const { view, self } = tournamentScene("drawing", "guest");
      let revealed = from;
      const timer = setInterval(() => {
        revealed = Math.min(12, revealed + 1);
        presetCEETournament({ tournament: watched(at(revealed)(view)), self });
      }, CEE_TOURNAMENT_LIMITS.drawStepMs);
      return () => clearInterval(timer);
    },
  };
};
export const 无人值守: Story = running(4);
export const 最后一签: Story = running(11);

export const 瑞士轮抽签: Story = page("major", "m", "guest", (view) => {
  const stage = view.stages.find(({ id }) => id === "m")!;
  const pool = stage.seats.map(({ entrantId }) => entrantId!);
  const groups = pool.slice(0, 8).map((id, index) => [id, pool[15 - index]!]);
  const draw: CEETournamentDrawView = {
    round: "r1",
    reveal: "manual",
    at: Date.now() - 60_000,
    status: "drawing",
    pool,
    groups,
    revealed: 0,
    total: 16,
    nextAt: null,
  };
  const next = withDraw(view, "m", revealedTo(draw, "swiss", 7));
  return {
    ...next,
    // 第 1 轮还在抽，谁都还没打过。
    stages: next.stages.map((entry) =>
      entry.id === "m"
        ? {
            ...entry,
            nodes: [],
            pairing: "draw",
            table: entry.table.map((row) => ({
              ...row,
              played: 0,
              wins: 0,
              losses: 0,
              gameWins: 0,
              gameLosses: 0,
              strength: 0,
              outcome: null,
            })),
          }
        : entry
    ),
  };
});
// ---------- 主办方自己排 ----------

export const 等主办方排: Story = page("unplaced", "o", "guest");
export const 主办方排对阵: Story = page("unplaced", "o", "manager");
export const 主办方排下一阶段: Story = page("placed", "l", "manager");
export const 主办方改排好的: Story = page("placed", "l", "manager", (view) => ({
  ...view,
  stages: view.stages.map((stage) => ({
    ...stage,
    manual: stage.manual.map((round) => ({ ...round, placed: true })),
  })),
}));
/** 站点管理员连打过的一轮都能作废重来。 */
export const 站点管理员作废重来: Story = tournamentPageScene("placed", {
  role: "manager",
  tab: "bracket",
  query: "?stage=o",
  alter: ({ view, self }) => ({ view, self: { ...self, admin: true } }),
});
export const 赛制还没锁定: Story = page("unplaced", "o", "manager", (view) => ({
  ...view,
  locked: false,
}));
export const 开局带分的阶段: Story = page("placed", "f", "guest");

// ---------- 签位 ----------

export const 循环赛约好了: Story = page("placesPlanned", "g", "guest");
export const 循环赛抽签位: Story = page("placesDrawing", "g", "manager");
export const 主页预告: Story = tournamentPageScene("drawPlanned", { tab: "home" });
export const 主页正在抽: Story = tournamentPageScene("drawing", { tab: "home" });
