import { fireEvent, render, screen, within } from "@testing-library/react";
import type { CEEPrivateMatchBroadcastView } from "@/hooks/UseCEEPrivateMatchBroadcast";
import { expect, it } from "vitest";

import { CEEPrivateMatchBroadcast } from "./CEEPrivateMatchBroadcast";

it("does not show a released answer after the round changes, even if old data arrives late", () => {
  const release: CEEPrivateMatchBroadcastView = {
    matchId: "match-1",
    revision: 8,
    phase: "open",
    scores: [{ label: "蓝队", score: 30, matchPoint: true }],
    releasedQuestion: { number: 7, answerLabel: "已公开角色" },
  };
  const next: CEEPrivateMatchBroadcastView = {
    matchId: release.matchId,
    revision: 9,
    phase: "open",
    scores: release.scores,
  };
  const { container, rerender } = render(
    <CEEPrivateMatchBroadcast cursor={release} snapshot={release} />
  );
  expect(screen.getByText("蓝队")).toBeInTheDocument();
  expect(screen.getByText("赛点")).toBeInTheDocument();
  expect(screen.getByText(/已公开角色/)).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();

  rerender(<CEEPrivateMatchBroadcast cursor={next} snapshot={null} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<CEEPrivateMatchBroadcast cursor={next} snapshot={release} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<CEEPrivateMatchBroadcast cursor={next} snapshot={next} />);
  expect(screen.getByText("蓝队")).toBeInTheDocument();
  expect(screen.queryByText(/已公开角色/)).not.toBeInTheDocument();
  rerender(<CEEPrivateMatchBroadcast cursor={null} snapshot={next} />);
  expect(container).toBeEmptyDOMElement();
});

it("puts accepted public guesses on air and shows only a completion label for hidden exact guesses", () => {
  const snapshot: CEEPrivateMatchBroadcastView = {
    matchId: "match-1",
    revision: 3,
    phase: "open",
    scores: [],
    liveGuesses: [
      {
        teamLabel: "蓝队",
        entrantLabel: "1号",
        kind: "wrong",
        characterLabel: "时崎狂三",
        feedback: {
          rating: "=",
          year: "+",
          latestYear: "=",
          appearancesCount: "-",
          franchise: "?",
        },
        values: { rating: 8.6, year: 2001, latestYear: 2002, appearancesCount: 2 },
      },
      {
        ...{
          characterLabel: "隐蔽正确角色",
          characterId: "private-id",
          imageUrl: "/private-answer.png",
          feedback: { year: "-" },
        },
        entrantLabel: "单人选手",
        kind: "complete",
      },
    ],
  };
  const { container, rerender } = render(
    <CEEPrivateMatchBroadcast cursor={snapshot} snapshot={snapshot} />
  );
  expect(screen.getByRole("region", { name: "公开作答" })).toBeInTheDocument();
  expect(screen.getByText("时崎狂三")).toBeInTheDocument();
  expect(screen.getByText(/^评分：/)).toBeInTheDocument();
  expect(screen.getByText("蓝队").tagName).toBe("STRONG");
  expect(screen.getByText("1号").tagName).toBe("SPAN");
  expect(screen.getByText("单人选手").tagName).toBe("STRONG");
  expect(screen.getByText("8.6")).toBeInTheDocument();
  expect(screen.getByText("2001")).toBeInTheDocument();
  expect(screen.getByText("2002")).toBeInTheDocument();
  expect(screen.getByText("出场作品数")).toBeInTheDocument();
  expect(screen.getByText("同系列")).toBeInTheDocument();
  expect(screen.getByText("已猜中")).toBeInTheDocument();
  expect(screen.queryByText(/^年份：/)).not.toBeInTheDocument();
  expect(container.innerHTML).not.toMatch(/隐蔽正确角色|private-id|private-answer/);
  const next = { ...snapshot, revision: 4, liveGuesses: undefined };
  rerender(<CEEPrivateMatchBroadcast cursor={next} snapshot={snapshot} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<CEEPrivateMatchBroadcast cursor={next} snapshot={next} />);
  expect(screen.queryByText("时崎狂三")).not.toBeInTheDocument();
});

it("renders the server-frozen clock without exposing control or answer fields during a pause", () => {
  const snapshot: CEEPrivateMatchBroadcastView = {
    matchId: "match-1",
    phase: "open",
    revision: 3,
    scores: [],
    pause: { state: "paused", missingCount: 1, remainingMs: 7920, missingLabels: ["蓝队"] },
    releasedQuestion: { number: 1, answerLabel: "不可显示" },
  };
  const { rerender } = render(<CEEPrivateMatchBroadcast cursor={snapshot} snapshot={snapshot} />);
  expect(screen.getByText("比赛暂停")).toBeInTheDocument();
  expect(screen.getByText(/蓝队掉线/)).toBeInTheDocument();
  expect(screen.getByText(/本题剩余 8 秒，计时已冻结/)).toBeInTheDocument();
  expect(screen.queryByText(/不可显示/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  const resuming: CEEPrivateMatchBroadcastView = {
    ...snapshot,
    revision: 4,
    pause: { state: "resuming", missingCount: 0, remainingMs: 7920 },
  };
  rerender(<CEEPrivateMatchBroadcast cursor={resuming} snapshot={resuming} />);
  expect(screen.getByText("即将恢复")).toBeInTheDocument();
  expect(screen.getByText(/本题剩余 8 秒，计时已冻结/)).toBeInTheDocument();
  expect(screen.queryByText(/蓝队掉线/)).not.toBeInTheDocument();
});

it("keeps scored duel lanes separate and lists only approved BP names inline", () => {
  const snap: CEEPrivateMatchBroadcastView = {
    matchId: "two",
    revision: 4,
    phase: "open",
    scores: [
      { label: "星海", score: 4, matchPoint: false },
      { label: "冬木", score: 3, matchPoint: false },
    ],
    duelBoard: {
      sides: [
        { side: 0, label: "星海", bpCount: 4, bpLabels: ["作品甲", "作品乙", "作品丙"] },
        { side: 1, label: "冬木", bpCount: 0, bpLabels: [] },
      ],
    },
    liveGuesses: [
      { side: 1, entrantLabel: "同名", kind: "complete" },
      {
        side: 0,
        entrantLabel: "同名",
        kind: "wrong",
        characterLabel: "惠惠",
        feedback: { gender: "yes" },
        values: { gender: "female" },
      },
    ],
  };
  const { rerender } = render(<CEEPrivateMatchBroadcast cursor={snap} snapshot={snap} />);
  const left = screen.getByRole("region", { name: "星海作答" }),
    right = screen.getByRole("region", { name: "冬木作答" });
  expect(within(left).getByText("惠惠")).toBeInTheDocument();
  expect(within(left).queryByText("已猜中")).toBeNull();
  expect(within(right).getByText("已猜中")).toBeInTheDocument();
  expect(within(right).queryByText("惠惠")).toBeNull();
  expect(screen.getByRole("group", { name: "本局比分" })).toHaveTextContent("4 : 3");
  fireEvent.click(screen.getByRole("button", { name: "星海作品封锁" }));
  expect(screen.getByRole("region", { name: "星海封锁列表" })).toHaveTextContent("作品甲");
  fireEvent.click(screen.getByRole("button", { name: "星海作品封锁" }));
  expect(screen.queryByRole("region", { name: "星海封锁列表" })).toBeNull();
  rerender(<CEEPrivateMatchBroadcast cursor={snap} snapshot={{ ...snap, duelBoard: undefined }} />);
  expect(screen.queryByRole("region", { name: "双队赛场" })).toBeNull();
});
