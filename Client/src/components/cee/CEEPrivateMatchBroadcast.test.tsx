import { render, screen } from "@testing-library/react";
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
        entrantLabel: "蓝队 · 1号",
        kind: "wrong",
        characterLabel: "时崎狂三",
        feedback: { rating: "=" },
      },
      {
        ...{
          characterLabel: "隐蔽正确角色",
          characterId: "private-id",
          imageUrl: "/private-answer.png",
          feedback: { year: "-" },
        },
        entrantLabel: "红队 · 2号",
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
  expect(screen.getByText("红队 · 2号")).toBeInTheDocument();
  expect(screen.getByText("已完成作答")).toBeInTheDocument();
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
