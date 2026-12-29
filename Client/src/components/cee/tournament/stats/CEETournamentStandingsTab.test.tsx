import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { CEETournamentView } from "@bakagame/shared";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { AddressBar } from "@/test/AddressBar";
import { CEETournamentStandingsTab } from "./CEETournamentStandingsTab";

/** 打开某一刻的成绩排名；`alter` 改赛事本身，`search` 是地址里带着的参数。 */
function show(
  moment: TournamentMoment,
  { alter = (view: CEETournamentView) => view, search = "" } = {}
) {
  const { view: base, self } = tournamentScene(moment, "player");
  const view = alter(base);
  render(
    <MemoryRouter initialEntries={[`/standings${search}`]}>
      <CEETournamentStoryScope scene={{ view, self }}>
        <CEETournamentStandingsTab />
      </CEETournamentStoryScope>
      <AddressBar />
    </MemoryRouter>
  );
  return { view, self };
}
/** 榜上的各行；领奖台是另一个列表，排在前面。 */
const rows = () => within(screen.getAllByRole("list").at(-1)!).getAllByRole("listitem");

describe("成绩排名", () => {
  it("打完了按名次列出战绩与局分，上面有领奖台，不再说名次没定", () => {
    const { view } = show("finished");
    const [board] = view.boards;
    const nameOf = (id: string) => view.teams.find((team) => team.id === id)!.name;
    expect(rows()).toHaveLength(board!.rows.length);
    for (const [index, row] of board!.rows.entries()) {
      expect(rows()[index]).toHaveTextContent(nameOf(row.entrantId));
      expect(rows()[index]).toHaveTextContent(`${row.wins} 胜 ${row.losses} 负`);
      expect(rows()[index]).toHaveTextContent(`${row.gameWins} – ${row.gameLosses}`);
    }
    expect(screen.getByText("冠军：").parentElement).toHaveTextContent(
      nameOf(board!.rows[0]!.entrantId)
    );
    expect(screen.queryByText(/最终可能落在第几名/)).toBeNull();
  });

  it("还在打时名次写成区间，也不摆领奖台", () => {
    const { view } = show("groups");
    expect(screen.getByText(/最终可能落在第几名/)).toBeInTheDocument();
    expect(screen.queryByText("冠军：")).toBeNull();
    const [first] = view.boards[0]!.rows;
    expect(first!.from).toBeLessThan(first!.to);
    expect(rows()[0]).toHaveTextContent(new RegExp(`^${first!.from}\\D+${first!.to}`));
  });

  it("互不相连的几条赛程各有一张榜，换了写进地址，带着地址进来就停在那张", async () => {
    const { view } = show("finished");
    const pick = within(screen.getByRole("radiogroup", { name: "哪一条赛程的排名" }));
    await userEvent.click(pick.getByRole("radio", { name: "个人赛" }));
    expect(screen.getByRole("status", { name: "地址" })).toHaveTextContent("?board=1");
    const solo = view.boards[1]!;
    expect(rows()).toHaveLength(solo.rows.length);
    expect(rows()[0]).toHaveTextContent(
      view.players.find(({ id }) => id === solo.rows[0]!.entrantId)!.label
    );
  });

  it("地址里的榜号超出范围时看最后一张", () => {
    show("finished", { search: "?board=9" });
    expect(screen.getByRole("radio", { name: "个人赛" })).toBeChecked();
  });

  it("名单里已经没有的参赛方写成已离开，不会整页报错", () => {
    const { view } = show("finished", {
      alter: (base) => ({ ...base, teams: base.teams.slice(1) }),
    });
    const { boards } = view;
    const gone = boards[0]!.rows.findIndex(
      ({ entrantId }) => !view.teams.some(({ id }) => id === entrantId)
    );
    expect(rows()[gone]).toHaveTextContent("已离开");
  });

  it("参赛名单还没定时说清楚", () => {
    show("signup", { alter: (view) => ({ ...view, boards: [] }) });
    expect(screen.getByText("参赛名单还没定下来。")).toBeInTheDocument();
  });

  it("整届结束后按 players[].successor 展示新归属，并列出替补小局与接替结果", () => {
    const { view } = show("finished", {
      search: "?board=1",
      alter: (base) => {
        const winnerId = base.boards[1]!.rows[0]!.entrantId;
        const winner = base.players.find((player) => player.id === winnerId)!;
        return {
          ...base,
          players: base.players.map((player) =>
            player.id === winnerId
              ? { ...player, successor: { id: "temp-sub", label: "外援小岚" } }
              : player
          ),
          substitutions: [
            {
              originalId: winner.id,
              originalLabel: winner.label,
              memberId: "temp-sub",
              label: "外援小岚",
              games: 2,
              totalGames: 3,
              tookOver: true,
            },
          ],
        };
      },
    });
    const winner = view.players.find((player) => player.successor)!;
    const standings = within(
      screen.getAllByRole("list").find((el) => el.classList.contains("divide-y"))!
    );
    const firstRow = standings.getAllByRole("listitem")[0]!;
    expect(firstRow).toHaveTextContent("外援小岚");
    expect(firstRow).toHaveTextContent(`接替 ${winner.label} 席位`);
    const subSection = within(screen.getByRole("region", { name: "替补与席位归属" }));
    expect(subSection.getByText(`外援小岚 代 ${winner.label}`)).toBeInTheDocument();
    expect(subSection.getByText("已打 2 / 3 局")).toBeInTheDocument();
    expect(subSection.getByText("已接替席位")).toBeInTheDocument();
  });
});
