import type { ReactElement } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentStageView } from "@bakagame/shared";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { stubMatchMedia } from "@/test/MatchMedia";
import {
  CEETournamentScopeContext,
  useCEETournamentScopeValue,
  type TournamentMatchTarget,
} from "../CEETournamentScope";
import {
  CEETournamentElimination,
  CEETournamentLeagueRounds,
  CEETournamentSwiss,
} from "./CEETournamentRounds";

const openMatch = vi.fn<(target: TournamentMatchTarget) => void>();
afterEach(() => {
  openMatch.mockReset();
  vi.unstubAllGlobals();
});

/** 摆出某一刻的一个阶段；`alter` 改这个阶段本身。 */
function show(
  moment: TournamentMoment,
  stageId: string,
  draw: (stage: CEETournamentStageView) => ReactElement,
  alter: (stage: CEETournamentStageView) => CEETournamentStageView = (stage) => stage
) {
  const { view: base, self } = tournamentScene(moment);
  const view = {
    ...base,
    stages: base.stages.map((stage) => (stage.id === stageId ? alter(stage) : stage)),
  };
  const stage = view.stages.find(({ id }) => id === stageId)!;
  function Scope() {
    return (
      <CEETournamentScopeContext.Provider
        value={useCEETournamentScopeValue(view, self, (target) => openMatch(target))}
      >
        {draw(stage)}
      </CEETournamentScopeContext.Provider>
    );
  }
  render(
    <MemoryRouter>
      <Scope />
    </MemoryRouter>
  );
  return { view, stage };
}
/** 一列里的内容，按列名找。 */
const column = (title: string) =>
  within(screen.getByRole("heading", { level: 4, name: title }).closest("section")!);

describe("瑞士轮", () => {
  const swiss = (stage: CEETournamentStageView) => <CEETournamentSwiss stage={stage} />;

  it("同一轮里按战绩分格，写明这一场打完会怎样；打满的写在下一列", () => {
    const { view, stage } = show("major", "m", swiss);
    const last = column("第 4 轮");
    expect(last.getAllByRole("heading", { level: 5 }).map((entry) => entry.textContent)).toEqual([
      expect.stringMatching(/^3.*0.*晋级$/),
      expect.stringMatching(/^2.*1.*胜者晋级$/),
      expect.stringMatching(/^1.*2.*败者淘汰$/),
      expect.stringMatching(/^0.*3.*淘汰$/),
    ]);
    // 三胜的两位在第 4 轮那一列里，标着晋级。
    const through = stage.nodes
      .filter(({ round }) => round === 3)
      .map((node) => view.matches.find(({ id }) => id === node.matchId)!.result!.ranking[0]![0]!);
    const names = last
      .getAllByRole("heading", { level: 5 })[0]!
      .closest("section")!
      .querySelectorAll("li");
    expect(names).toHaveLength(2);
    for (const row of names) expect(through).toContain(row.dataset.entrant);
  });

  it("还没排出来的一轮只占位置，写明有几场、在等什么", () => {
    show("major", "m", swiss);
    expect(column("第 5 轮").getByText("3 场，等上一轮打完")).toBeInTheDocument();
    expect(column("第 5 轮").getByText("一战定去留")).toBeInTheDocument();
  });

  it("人齐了只差抽签的写等抽签；第 1 轮缺人的写等人到齐", () => {
    const unplanned = (stage: CEETournamentStageView): CEETournamentStageView => ({
      ...stage,
      nodes: [],
      drawable: [],
    });
    show("signup", "a", swiss, unplanned);
    expect(screen.getByText("2 场，等人到齐")).toBeInTheDocument();
    show("signup", "b", swiss, (stage) => ({ ...unplanned(stage), drawable: ["r1"] }));
    expect(screen.getByText("2 场，等抽签")).toBeInTheDocument();
  });

  it("点一场就打开它", async () => {
    const { stage } = show("major", "m", swiss);
    const node = stage.nodes.find(({ status }) => status === "scheduled")!;
    await userEvent.click(screen.getByRole("button", { name: /，第 \d+ 题|第 1 局/ }));
    expect(openMatch).toHaveBeenCalledWith({ nodeId: node.id, matchId: node.matchId });
  });
});

describe("循环赛与混战淘汰赛", () => {
  it("循环赛一轮一列，写明一共几轮；单数时轮空的另写一行", () => {
    const { view } = show(
      "league",
      "a",
      (stage) => <CEETournamentLeagueRounds stage={stage} />,
      (stage) => {
        // 拿掉第 1 轮的一场，它的两队当作这一轮轮空。
        const [gone] = stage.nodes.filter(({ round }) => round === 1);
        return {
          ...stage,
          nodes: stage.nodes.map((node) =>
            node.id === gone!.id
              ? { ...node, slots: node.slots.slice(0, 1), status: "bye", matchId: null }
              : node
          ),
        };
      }
    );
    expect(
      within(screen.getByRole("region", { name: "小组赛 A赛程" }))
        .getAllByRole("heading", { level: 4 })
        .map((entry) => entry.textContent)
    ).toEqual(["第 1 / 3 轮", "第 2 / 3 轮", "第 3 / 3 轮"]);
    const resting = column("第 1 / 3 轮").getByText("本轮轮空").closest("li")!;
    expect(view.teams.map(({ name }) => name)).toContain(resting.firstElementChild!.textContent);
  });

  it("混战双败分成胜者组与败者组，列名里不再重复组名", () => {
    show("brawls", "x", (stage) => <CEETournamentElimination stage={stage} />);
    expect(screen.getByRole("region", { name: "混战双败胜者组对阵图" })).toBeInTheDocument();
    const losers = within(screen.getByRole("region", { name: "混战双败败者组对阵图" }));
    for (const { textContent } of losers.getAllByRole("heading", { level: 4 }))
      expect(textContent).not.toMatch(/^败者组/);
  });

  it("手机上先收起打完的几轮，点一下从第 1 轮看起，再点收回去", async () => {
    stubMatchMedia(false);
    show("brawls", "x", (stage) => <CEETournamentElimination stage={stage} />);
    const losers = () =>
      within(screen.getByRole("region", { name: "混战双败败者组对阵图" })).getAllByRole("heading", {
        level: 4,
      }).length;
    const shown = losers();
    const [more] = screen.getAllByRole("button", { name: /^看前面 \d+ 轮$/ }).slice(-1);
    const hidden = Number(/\d+/.exec(more!.textContent!)![0]);
    await userEvent.click(more!);
    expect(losers()).toBe(shown + hidden);
    await userEvent.click(screen.getByRole("button", { name: `收起前面 ${hidden} 轮` }));
    expect(losers()).toBe(shown);
  });
});
