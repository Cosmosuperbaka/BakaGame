import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { stageCards } from "@/lib/tournament/StageCards";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentStageChart } from "./CEETournamentStageChart";

type Scene = ReturnType<typeof tournamentScene>;
const show = (scene: Scene, compact = false) =>
  render(
    <CEETournamentStoryScope scene={scene}>
      <CEETournamentStageChart
        cards={stageCards(scene.view, tournamentEntrants(scene.view))}
        compact={compact}
        onSelect={() => {}}
      />
    </CEETournamentStoryScope>
  );
afterEach(() => {
  vi.unstubAllGlobals();
});

it("手机上的紧凑版：相邻两列加上留边，360 宽的正文放得下", () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  show(tournamentScene("playoffs"), true);
  const canvas = screen.getByRole("region", { name: "赛制图" }).firstElementChild as HTMLElement;
  // 360 去掉两边留白是 322 像素，根字号 19.2 像素。
  expect(parseFloat(canvas.style.width)).toBeLessThanOrEqual(322 / 19.2);
});

it("规则另有规定的阶段，键盘走到那张卡就说明哪里不同", async () => {
  show(tournamentScene("playoffs"), true);
  const card = screen.getByRole("button", { name: /淘汰赛.*另有规定/ });
  const events = userEvent.setup();
  while (document.activeElement !== card) await events.tab();
  expect(await screen.findByRole("tooltip")).toHaveTextContent(/^另有规定。得分与胜负：先到 12 分/);
});

it("表演赛过了点还没开始：先省名字，时间与状态单独一段、不省略", () => {
  const scene = tournamentScene("playoffs");
  const matches = scene.view.matches.map((match) =>
    match.status === "waiting" ? { ...match, startAt: Date.now() - 20 * 60_000 } : match
  );
  show({ ...scene, view: { ...scene.view, matches } });
  const status = screen.getByText(/原定 .+，还没开始$/);
  expect(status).not.toHaveTextContent("裁判席");
  expect(status).toHaveClass("shrink-0");
  expect(screen.getByText("裁判席 对 解说席")).toHaveClass("truncate");
});
