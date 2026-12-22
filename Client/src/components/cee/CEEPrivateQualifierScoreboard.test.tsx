import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { CEEPrivateQualifierScoreboard } from "./CEEPrivateQualifierScoreboard";

test("only official finals and finished stages display entitlement and winner", () => {
  const standings = [
    { label: "参赛方 1", score: 3, eligible: true },
    { label: "参赛方 2", score: 2, eligible: false },
  ];
  const { rerender } = render(
    <CEEPrivateQualifierScoreboard qualifier={{ phase: "tiebreak", standings }} />
  );
  const panel = screen.getByRole("region", { name: "晋级赛积分榜" });
  expect(panel).toHaveAccessibleDescription("只有争夺晋级名额的同分参赛方作答。");
  expect(within(panel).getByRole("status")).toHaveTextContent("晋级加赛");
  expect(within(panel).queryByText("可争冠")).toBeNull();

  rerender(
    <CEEPrivateQualifierScoreboard qualifier={{ phase: "finals", standings, winner: "参赛方 1" }} />
  );
  expect(panel).toHaveAccessibleDescription("达到赛点后，从下一题起可争冠。");
  expect(within(panel).getByText("可争冠")).toBeInTheDocument();
  expect(within(panel).queryByText("参赛方 1获胜")).toBeNull();

  rerender(
    <CEEPrivateQualifierScoreboard
      qualifier={{ phase: "finished", standings, winner: "参赛方 1" }}
    />
  );
  expect(within(panel).getByRole("status")).toHaveTextContent("比赛结束");
  expect(within(panel).getByText("参赛方 1获胜")).toBeInTheDocument();
  expect(within(panel).queryByText("可争冠")).toBeNull();
});
