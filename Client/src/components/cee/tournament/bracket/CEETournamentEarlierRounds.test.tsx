import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentStageBoard } from "./CEETournamentStageBoard";

function Board({ moment, stageId }: { moment: TournamentMoment; stageId: string }) {
  const { view, self } = tournamentScene(moment);
  return (
    <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(view, self, () => {})}>
      <CEETournamentStageBoard stage={view.stages.find(({ id }) => id === stageId)!} />
    </CEETournamentScopeContext.Provider>
  );
}
const phone = () =>
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
const cards = (region: HTMLElement) => within(region).getAllByRole("listitem").length;

afterEach(() => vi.unstubAllGlobals());

it("手机上的淘汰树从正在打的那一轮画起，前面打完的几轮点开才看", () => {
  const { unmount } = render(<Board moment="playoffs" stageId="p" />);
  const whole = cards(screen.getByRole("region", { name: "淘汰赛对阵图" }));
  expect(screen.queryByRole("button", { name: /前面 \d+ 轮/ })).toBeNull();
  unmount();

  phone();
  render(<Board moment="playoffs" stageId="p" />);
  const region = () => screen.getByRole("region", { name: "淘汰赛对阵图" });
  const late = cards(region());
  expect(late).toBeLessThan(whole);
  expect(within(region()).queryByText("第 1 轮")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "看前面 2 轮", expanded: false }));
  expect(cards(region())).toBe(whole);
  fireEvent.click(screen.getByRole("button", { name: "收起前面 2 轮", expanded: true }));
  expect(cards(region())).toBe(late);
});

it("混战的胜者组与败者组各自从正在打的那一轮画起", () => {
  phone();
  render(<Board moment="brawls" stageId="x" />);
  const upper = () => screen.getByRole("region", { name: /胜者组对阵图$/ });
  expect(within(upper()).queryByText("第 1 轮")).toBeNull();
  const [first] = screen.getAllByRole("button", { name: /^看前面 \d+ 轮$/ });
  fireEvent.click(first!);
  expect(within(upper()).getByText("第 1 轮")).toBeInTheDocument();
});
