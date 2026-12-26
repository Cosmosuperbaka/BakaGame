import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { matchScene, timeUp } from "@/stories/fixtures/CEETournament";
import { CEETournamentScoreboard } from "./CEETournamentScoreboard";

const show = (match: CEETournamentMatchView, replay = false) => {
  render(
    <MemoryRouter>
      <CEETournamentScoreboard match={match} replay={replay} />
    </MemoryRouter>
  );
  return screen.getByRole("region", { name: "比分" });
};
const waiting = (match: CEETournamentMatchView): CEETournamentMatchView => ({
  ...match,
  entrants: match.entrants.map((side) => ({ ...side, status: "waiting", attempts: null })),
});

it("总时间走完、这一题还在答：不摆一个停在 0:00 的表，说清打完这一题才结束", () => {
  const board = show(timeUp(matchScene("clock")));
  expect(board).toHaveTextContent("时间到，打完这一题就结束");
  expect(board).not.toHaveTextContent("0:00");
});

it("这一题已经结束的只写时间到", () => {
  const match = timeUp(matchScene("clock"));
  const board = show({ ...match, question: { ...match.question!, phase: "settled" } });
  expect(board).toHaveTextContent("时间到");
  expect(board).not.toHaveTextContent("打完这一题就结束");
});

it("打完以后，最后一题没上场的不再写「等待中」", () => {
  expect(show(waiting(matchScene("brawl")))).toHaveTextContent("等待中");
  document.body.replaceChildren();
  expect(show(waiting(matchScene("brawlFinished")))).not.toHaveTextContent("等待中");
});

it("混战写还有几方在猜；回放放到都答完、还没揭晓的那一步，不写「0 方」", () => {
  const match = matchScene("brawl");
  const playing = match.entrants.filter(({ status }) => status === "playing").length;
  expect(show(match)).toHaveTextContent(`${playing} 方还在猜`);
  document.body.replaceChildren();
  const entrants = match.entrants.map((side) => ({ ...side, status: "missed" as const }));
  const board = show({ ...match, entrants }, true);
  expect(board).toHaveTextContent("都答完了");
  expect(board).not.toHaveTextContent("0 方");
});

it("混战还没开打时不显示假名次、猜中 0 题、并列第一和无意义 0 分，保留成员与到场状态", () => {
  const base = matchScene("brawl");
  const unstarted = (scores: number[]): CEETournamentMatchView => ({
    ...base,
    phase: "before",
    question: null,
    result: null,
    seats: base.seats.map((seat) => ({ ...seat, online: false })),
    board: {
      ...base.board,
      cuts: [1],
      questions: 0,
      rows: base.board.rows.map((row, index) => ({
        ...row,
        score: scores[index] ?? 0,
        hits: 0,
        rank: 1,
        matchPoint: false,
      })),
    },
  });

  const board = show(unstarted([0, 0, 0, 0]));
  expect(board).not.toHaveTextContent("并列第 1");
  expect(board).not.toHaveTextContent("第一名获胜");
  expect(board).not.toHaveTextContent("猜中 0 题");
  expect(board.querySelector(".cee-rank-score")).toBeNull();
  expect(board.querySelector(".cee-ranks")).toHaveAttribute("data-opening");
  expect(board).toHaveTextContent("还没到场");
  for (const { name } of base.entrants) expect(board).toHaveTextContent(name);

  document.body.replaceChildren();
  const withHeadStart = show(unstarted([10, 0, 0, 0]));
  expect(withHeadStart).not.toHaveTextContent("并列第 1");
  expect(withHeadStart).not.toHaveTextContent("第一名获胜");
  expect(withHeadStart).toHaveTextContent("10");
});
