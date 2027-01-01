import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { matchScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { drawTitle, tournamentPath, tournamentStudioPath } from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import CEETournamentStudioPage from "./CEETournamentStudioPage";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
});

/** 页面此刻的查询参数。 */
const Address = () => <output aria-label="查询参数">{useLocation().search}</output>;
const query = () =>
  new URLSearchParams(screen.getByRole("status", { name: "查询参数" }).textContent);

const open = (tournamentId: string, search = "") =>
  render(
    <MemoryRouter initialEntries={[tournamentStudioPath(tournamentId) + search]}>
      <Routes>
        <Route path={tournamentStudioPath(":tournamentId")} element={<CEETournamentStudioPage />} />
        <Route path={tournamentPath(":tournamentId", "watch")} element={<p>观战页</p>} />
      </Routes>
      <Address />
    </MemoryRouter>
  );

it("导播页直达抽签台与切回场间都不进场，不挂主办方揭签按钮", async () => {
  const { view, self } = tournamentScene("drawing");
  const stage = view.stages.find((s) => s.draws.some((d) => d.status === "drawing"))!;
  const draw = stage.draws.find((d) => d.status === "drawing")!;
  const source = "draw/" + stage.id + "/" + draw.round;
  presetCEE({ connected: true });
  presetCEETournament({ tournament: watched(view), self });
  const watch = vi.spyOn(useCEETournamentStore.getState(), "watchMatch");
  const { container } = open(view.id, "?view=player&source=" + source);
  const select = screen.getByRole("combobox", { name: "播出画面" });
  expect(select).toHaveTextContent(drawTitle(draw.round, stage));
  expect(container.querySelector(".cee-drawcast")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /抽第一签|揭晓下一签/ })).toBeNull();
  await userEvent.click(select);
  await userEvent.click(await screen.findByRole("option", { name: "场间画面" }));
  expect(container.querySelector(".cee-drawcast")).toBeNull();
  expect(screen.getByRole("region", { name: "转播预告" })).toBeInTheDocument();
  expect(Object.fromEntries(query())).toEqual({ view: "player", source: "interval" });
  expect(watch).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  watch.mockRestore();
});

it("自动跟随写明此刻在播哪一路，猜测视角缺省按队伍，都不改地址", () => {
  const { view, self } = tournamentScene("playoffs");
  const entry = { ...view.matches[0]!, status: "live" as const };
  const match = { ...matchScene("live"), id: entry.id, tournamentId: view.id };
  presetCEE({ connected: true });
  presetCEETournament({
    tournament: watched({ ...view, matches: [entry] }),
    self,
    match: watched<CEETournamentMatchView>(match),
  });
  open(view.id);
  const title = locateMatch(view, { nodeId: entry.nodeId, matchId: entry.id })!.full;
  expect(screen.getByRole("combobox", { name: "播出画面" }).textContent).toBe(
    `自动跟随 · ${title}`
  );
  const views = within(screen.getByRole("radiogroup", { name: "猜测视角" }));
  expect(views.getByRole("radio", { name: "按队伍" })).toBeChecked();
  expect(query().toString()).toBe("");
});

it("导播台停下就收起，动一下就回来，正挑着画面时不收", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const rest = () => act(() => vi.advanceTimersByTime(2500));
  const { view, self } = tournamentScene("drawing");
  presetCEE({ connected: true });
  presetCEETournament({ tournament: watched(view), self });
  open(view.id, "?source=interval");
  const dock = screen.getByRole("navigation", { name: "导播切换" });
  const select = screen.getByRole("combobox", { name: "播出画面" });
  expect(dock).toHaveAttribute("data-idle");
  fireEvent.pointerDown(document.body, { pointerType: "touch", pointerId: 1 });
  expect(dock).not.toHaveAttribute("data-idle");
  await rest();
  expect(dock).toHaveAttribute("data-idle");

  fireEvent.keyDown(select, { key: "Enter" });
  const list = screen.getByRole("listbox");
  await rest();
  expect(dock).not.toHaveAttribute("data-idle");
  fireEvent.keyDown(list, { key: "Escape" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(dock).toHaveAttribute("data-idle");
});

it("待命的导播点了才接手这一场，失联时接不了但能退出", async () => {
  const { view, self } = tournamentScene("playoffs", "director");
  const { id } = view.matches[0]!;
  const match: CEETournamentMatchView = {
    ...matchScene("live"),
    id,
    tournamentId: view.id,
    staffRole: "standby",
  };
  const roles = () =>
    send.mock.calls
      .filter(([type]) => type === "cee.tournament.matchRole")
      .map(([, payload]) => payload as unknown);
  const received = watched(match);
  const lose = () =>
    act(() =>
      useCEETournamentStore.setState({ match: { ...received, live: false, lostAt: Date.now() } })
    );
  presetCEE({ connected: true });
  presetCEETournament({ tournament: watched(view), self, match: received });
  open(view.id, "?source=match/" + id);
  const dock = within(screen.getByRole("navigation", { name: "导播切换" }));
  const take = () => dock.getByRole("button", { name: "以导播身份转播" });
  expect(take()).toBeEnabled();
  expect(roles()).toEqual([]);

  lose();
  expect(take()).toBeDisabled();
  await userEvent.click(take());
  expect(roles()).toEqual([]);

  act(() => useCEETournamentStore.setState({ match: received }));
  await userEvent.click(take());
  expect(roles()).toEqual([{ matchId: id, role: "director" }]);

  lose();
  await userEvent.click(dock.getByRole("button", { name: "退出" }));
  expect(await screen.findByText("观战页")).toBeInTheDocument();
});
