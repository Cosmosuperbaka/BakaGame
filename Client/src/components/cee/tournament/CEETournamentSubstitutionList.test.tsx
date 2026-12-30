import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentSubstitutionList } from "./CEETournamentSubstitutionList";

function standings(tookOver: boolean | null, totalGames: number) {
  const { view, self } = tournamentScene("finished");
  const substitutions = [
    {
      originalId: "original",
      originalLabel: "小白",
      memberId: "reserve",
      label: "小蓝",
      games: 1,
      totalGames,
      tookOver,
    },
  ];
  return (
    <CEETournamentStoryScope scene={{ self, view: { ...view, substitutions } }}>
      <CEETournamentSubstitutionList />
    </CEETournamentStoryScope>
  );
}

it.each([
  [1, true, "已接替席位"],
  [2, false, "未过半 · 归属不变"],
] as const)(
  "赛事到期仍有最后一题时先等结算，收到 1/%i 的最终归属后再展示结果",
  async (totalGames, tookOver, result) => {
    const { rerender } = render(standings(null, 1));
    expect(screen.getByText("待终场结算")).toBeInTheDocument();
    expect(screen.queryByText("未过半 · 归属不变")).not.toBeInTheDocument();
    expect(screen.queryByText("已接替席位")).not.toBeInTheDocument();

    rerender(standings(tookOver, totalGames));
    expect(await screen.findByText(result)).toBeInTheDocument();
    expect(screen.queryByText("待终场结算")).not.toBeInTheDocument();
  }
);
