import type { Meta, StoryObj } from "@storybook/react-vite";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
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
function scene(moment: "drawPlanned" | "drawing" | "drawn", intermission = false): Story {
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
