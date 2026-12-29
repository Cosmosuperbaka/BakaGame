import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { matchup } from "@/lib/tournament/Matchup";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentMatchCard } from "./CEETournamentMatchCard";

const NOW = Date.now();
const { view } = tournamentScene("finished", undefined, NOW);
const entrants = tournamentEntrants(view);
const over = view.matches.find(
  ({ entrantIds, result }) => entrantIds.length === 2 && result?.reason === "played"
)!;
const show = (match: (typeof view.matches)[number]) => {
  const { container } = render(
    <CEETournamentMatchCard
      matchup={matchup(match, entrants, NOW)}
      title="决赛"
      own={new Set()}
      onOpen={() => undefined}
    />
  );
  return { button: screen.getByRole("button"), marks: container.querySelectorAll(".cee-win-mark") };
};

it("加时决出的一场，大数写总分，加时里的得分写在旁边；总分低的也可能赢，标记跟着赢家", () => {
  const [winner, loser] = over.result!.ranking.flat() as [string, string];
  const at = (id: string, scores: [number, number]) =>
    over.entrantIds.map((entrantId) => scores[entrantId === id ? 0 : 1]);
  const { button, marks } = show({
    ...over,
    bestOf: 1,
    result: {
      ...over.result!,
      games: [
        {
          ...over.result!.games[0]!,
          scores: at(winner, [4, 6]),
          extra: at(winner, [3, 2]),
        },
      ],
    },
  });
  expect(marks).toHaveLength(1);
  expect(button).toHaveAccessibleName(
    expect.stringContaining(`${entrants.get(winner)!.name} 7 加时 3 获胜`)
  );
  expect(button).toHaveAccessibleName(
    expect.stringContaining(`${entrants.get(loser)!.name} 8 加时 2`)
  );
  const row = (id: string) => button.querySelector(`[data-entrant="${id}"]`);
  expect(row(winner)).toHaveTextContent(`${entrants.get(winner)!.name}加时 37`);
  expect(row(loser)).toHaveTextContent(`${entrants.get(loser)!.name}加时 28`);
});

it("还没打完的没有赢家标记；多局制大数是这一局的得分，赢下几局画成圆点", () => {
  const live = tournamentScene("playoffs", undefined, NOW).view.matches.find(
    (match) => match.live && match.bestOf > 1
  )!;
  const { marks } = show(live);
  expect(marks).toHaveLength(0);
  for (const wins of live.live!.wins)
    expect(
      screen.getAllByRole("img", { name: new RegExp(`赢了 ${wins} 局`), hidden: true }).length
    ).toBeGreaterThan(0);
});

it("有替补的对局在卡片与读屏标签中标出替补信息", () => {
  const target = over.entrantIds[0]!;
  const { button } = show({
    ...over,
    substitutions: [
      {
        originalId: "orig-1",
        originalLabel: "原选手",
        memberId: "sub-1",
        label: "小岚",
        entrantId: target,
      },
    ],
  });
  expect(button).toHaveTextContent("替 小岚");
  expect(button).toHaveAccessibleName(expect.stringContaining("替补 小岚"));
});
