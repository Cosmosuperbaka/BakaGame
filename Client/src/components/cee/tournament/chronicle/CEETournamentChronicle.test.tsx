import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { TOURNAMENT_LOBBY_PATH, tournamentPath, type TournamentTab } from "@/lib/tournament/Labels";
import CEETournamentPage from "@/pages/CEETournamentPage";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { chronicleView, type ChronicleStory } from "@/stories/fixtures/CEETournamentChronicles";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";

function open(story: ChronicleStory, tab: TournamentTab, manage = false) {
  const view = chronicleView(story);
  presetCEE({ connected: true });
  presetAccount({ status: "signedIn", profile: STORY_PROFILE });
  presetCEETournament({
    tournament: watched(view),
    self: tournamentScene("finished", manage ? "manager" : undefined).self,
  });
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[tournamentPath(view.id, tab)]}>
        <Routes>
          <Route
            path={`${TOURNAMENT_LOBBY_PATH}/:tournamentId/:tab?/:part?`}
            element={<CEETournamentPage />}
          />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
  return userEvent.setup();
}
const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

it("只有主页、对阵图与成绩排名；只知道年份的不写日子，也不写时区", () => {
  open("year", "home");
  expect(tabs()).toEqual(["主页", "对阵图", "成绩排名"]);
  expect(screen.getByRole("heading", { name: "最终成绩" })).toBeInTheDocument();
  expect(screen.getByText("2026年")).toBeInTheDocument();
  expect(screen.queryByText(/UTC/)).toBeNull();
});

it("没决出名次的没有领奖台与排名页，名单不全的写明原因、不报人数", () => {
  open("swiss", "home");
  expect(tabs()).toEqual(["主页", "对阵图"]);
  expect(screen.queryByRole("heading", { name: "最终成绩" })).toBeNull();
  const rosterNote = chronicleView("swiss").chronicle!.rosterNote!;
  expect(screen.getByText(rosterNote)).toBeInTheDocument();
  expect(screen.queryByText("参赛")).toBeNull();
});

it("评过奖的写出 MVP 与 EVP；没有选手数据，不留去看数据的入口", () => {
  open("trios", "home");
  expect(screen.getByRole("heading", { name: "MVP 与 EVP" })).toBeInTheDocument();
  const listed = (title: string) =>
    within(screen.getByRole("list", { name: title })).getAllByRole("listitem");
  expect(listed("MVP")).toHaveLength(1);
  expect(listed("EVP")).toHaveLength(5);
  expect(screen.queryByText("Rating")).toBeNull();
  expect(screen.queryByText("看选手数据")).toBeNull();
});

it("点开一场，写出每个人的分是怎么来的", async () => {
  const events = open("year", "bracket");
  await events.click(screen.getByRole("button", { name: /^决赛：/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "决赛" }));
  expect(dialog.getByText("打出 95 分，开局 +10")).toBeInTheDocument();
});

it("管理页只能改赛事信息，不收报名，也不能在这里删除", async () => {
  open("year", "manage", true);
  expect(
    await screen.findByRole("heading", { name: "谁看得到" }, { timeout: 5000 })
  ).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "报名" })).toBeNull();
  expect(screen.queryByRole("button", { name: /删除/ })).toBeNull();
  expect(screen.queryByRole("tab", { name: "赛制" })).toBeNull();
});

it("弹窗标题只在间隔号后面折行", async () => {
  const events = open("trios", "bracket");
  await events.click(screen.getAllByRole("button", { name: /第一轮/ })[0]!);
  const title = await screen.findByRole("heading", { name: /^双败淘汰赛 · 胜者组第一轮$/ });
  expect(Array.from(title.children, (part) => part.textContent)).toEqual([
    "双败淘汰赛 ·",
    "胜者组第一轮",
  ]);
});

it("按天排开的几列放不下就换行，前后有承接的仍排成一行横滑", () => {
  open("league", "bracket");
  const days = screen.getByRole("region", { name: "小组赛对阵图" });
  expect(days.querySelector(".cee-rounds-wrapped")).toHaveTextContent("第 5 天");
  cleanup();
  open("swiss", "bracket");
  expect(document.querySelector(".cee-round")).not.toBeNull();
  expect(document.querySelector(".cee-rounds-wrapped")).toBeNull();
});

it("胜者组、败者组的名字写在横滑的图外面，滚到哪都看得到", () => {
  open("trios", "bracket");
  const tree = screen.getByRole("region", { name: "双败淘汰赛对阵图" });
  for (const name of ["胜者组", "败者组"])
    expect(tree).not.toContainElement(screen.getByText(name));
});
