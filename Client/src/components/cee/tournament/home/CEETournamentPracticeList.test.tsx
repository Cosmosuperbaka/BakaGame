import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it } from "vitest";
import { tournamentMatchPath } from "@/lib/tournament/Labels";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { practiceEntries, tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentPracticeList } from "./CEETournamentPracticeList";

function show(practices = practiceEntries(), canCreatePractice = true) {
  const scene = tournamentScene("playoffs", "referee");
  const patched = {
    view: scene.view,
    self: { ...scene.self, canCreatePractice, practices },
  };
  render(
    <MemoryRouter initialEntries={["/home"]}>
      <Routes>
        <Route
          path="/home"
          element={
            <CEETournamentStoryScope scene={patched}>
              <CEETournamentPracticeList />
            </CEETournamentStoryScope>
          }
        />
        <Route
          path={tournamentMatchPath(":tournamentId", ":matchId")}
          element={<p>进入练习房</p>}
        />
      </Routes>
    </MemoryRouter>
  );
  return patched;
}

it("没有练习房时不占地方，即使有开房资格也不显示空框", () => {
  const { container } = render(
    <MemoryRouter>
      <CEETournamentStoryScope
        scene={{
          ...tournamentScene("playoffs", "referee"),
          self: {
            ...tournamentScene("playoffs", "referee").self,
            canCreatePractice: true,
            practices: [],
          },
        }}
      >
        <CEETournamentPracticeList />
      </CEETournamentStoryScope>
    </MemoryRouter>
  );
  expect(container).toBeEmptyDOMElement();
});

it("列出正在开着的练习房，展示来源、开房人、席位与进度，点击直接进入", async () => {
  show();
  expect(screen.getByRole("heading", { name: "练习房" })).toBeInTheDocument();
  expect(screen.getByText("3 间 · 不计入赛事")).toBeInTheDocument();
  const pending = screen.getByRole("button", { name: /练习房，淘汰赛，总决赛，等待开题/ });
  expect(within(pending).getByText("总决赛")).toBeInTheDocument();
  expect(within(pending).getByText("淘汰赛")).toBeInTheDocument();
  expect(pending.textContent?.match(/淘汰赛/g)).toHaveLength(1);
  const playing = screen.getByRole("button", { name: /胜者组第 1 轮第 1 场/ });
  expect(playing).toHaveTextContent("第 2 局 · 第 4 题");
  expect(playing).toHaveTextContent("4 / 4 席");
  expect(playing).toHaveTextContent("由 周末 创建");
  const exhibition = screen.getByRole("button", { name: /全明星表演赛/ });
  expect(exhibition).toHaveTextContent("已打完");
  await userEvent.click(playing);
  await waitFor(() => expect(screen.getByText("进入练习房")).toBeInTheDocument());
});
