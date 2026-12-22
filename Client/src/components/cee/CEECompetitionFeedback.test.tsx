import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CEECompetitionGuess } from "@bakagame/shared";
import { CEECompetitionFeedback } from "./CEECompetitionFeedback";

const guess: CEECompetitionGuess = {
  id: "guess-1",
  playerId: "seat-1",
  playerName: "选手甲",
  character: { id: 123, name: "Candidate", nameCn: "示例候选" },
  correct: true,
  syncRound: 2,
  createdAt: 100,
  feedback: {
    gender: { value: "female", comparison: "yes" },
    latestAppearance: { value: 2001, comparison: "-" },
    rating: { value: 8.73, comparison: "+" },
    popularity: { value: 985, comparison: "=" },
  },
};

describe("CEE 比赛猜测记录", () => {
  it("仅按当前比赛设置显示启用字段，不把关闭的比较值或角色图片补回", () => {
    const view = render(
      <CEECompetitionFeedback
        clues={{ gender: true, year: true, rating: true, popularity: true }}
        guesses={[guess]}
        showRound
      />
    );
    const table = screen.getByRole("table", { name: "比赛猜测记录" });
    expect(within(table).getAllByRole("columnheader")).toHaveLength(6);
    expect(within(table).getByText("2001")).toBeInTheDocument();

    view.rerender(
      <CEECompetitionFeedback
        clues={{ gender: false, year: false, rating: false, popularity: true }}
        guesses={[guess]}
        showRound={false}
      />
    );
    expect(within(table).getAllByRole("columnheader")).toHaveLength(2);
    expect(within(table).getByRole("columnheader", { name: "人气" })).toBeInTheDocument();
    expect(within(table).getByText("985")).toBeInTheDocument();
    expect(within(table).getByText("示例候选")).toBeInTheDocument();
    expect(within(table).getByText("猜中")).toBeInTheDocument();
    expect(within(table).queryByText("2001")).not.toBeInTheDocument();
    expect(within(table).queryByText("8.73")).not.toBeInTheDocument();
    expect(within(table).queryByText("女")).not.toBeInTheDocument();
    expect(table.querySelector("img")).toBeNull();
  });

  it("关闭全部线索仍可读到猜测结果，空记录与关闭线索不是同一个状态", () => {
    const clues = { gender: false, year: false, rating: false, popularity: false };
    const view = render(
      <CEECompetitionFeedback clues={clues} guesses={[guess]} showRound={false} />
    );
    expect(screen.getByText("本局已关闭全部比较线索。")).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: /示例候选/ })).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(1);

    view.rerender(
      <CEECompetitionFeedback
        clues={clues}
        guesses={[]}
        showRound={false}
        emptyText="揭晓后可回看"
      />
    );
    expect(screen.getByText("揭晓后可回看")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
