import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SONG_REPLAY } from "@/stories/fixtures/GameReplay";
import { GameReplayPlayer } from "./GameReplayPlayer";

afterEach(() => vi.useRealTimers());

it("按事件推进，到回合结算才展示得分，随后跨过未参与的回合", async () => {
  vi.useFakeTimers();
  render(<GameReplayPlayer replay={SONG_REPLAY} />);
  const showNext = () =>
    act(async () => {
      vi.advanceTimersByTime(3000);
    });
  expect(screen.getByRole("heading", { name: "提交猜测" })).toBeInTheDocument();
  expect(screen.queryByText("2 分")).toBeNull();
  await showNext();
  expect(screen.getByRole("heading", { name: "猜中歌曲" })).toBeInTheDocument();
  await showNext();
  expect(screen.getByText("2 分")).toBeInTheDocument();
  await showNext();
  expect(screen.getByText("本回合无人猜中")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下一条" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "从头重播" }));
  expect(screen.getByRole("heading", { name: "提交猜测" })).toBeInTheDocument();
});

it("选择回合和使用事件列表都会暂停，并更新播放游标", async () => {
  const user = userEvent.setup();
  render(<GameReplayPlayer replay={SONG_REPLAY} />);
  await user.click(screen.getByRole("button", { name: /猜中歌曲/ }));
  expect(screen.getByRole("button", { name: "播放回放" })).toBeInTheDocument();
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "1");
  await user.click(screen.getByRole("combobox", { name: "选择回合" }));
  await user.click(screen.getByRole("option", { name: "第 3 回合" }));
  expect(screen.getByText("本回合无人猜中")).toBeInTheDocument();
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "3");
});

it("没有事件的历史回合仍能看结算，空记录有独立提示", () => {
  const { rerender } = render(
    <GameReplayPlayer replay={{ ...SONG_REPLAY, rounds: SONG_REPLAY.rounds.slice(1) }} />
  );
  expect(screen.getByText("本回合无人猜中")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "播放回放" })).toBeDisabled();
  rerender(<GameReplayPlayer replay={{ ...SONG_REPLAY, rounds: [] }} />);
  expect(screen.getByRole("status")).toHaveTextContent("这场对局没有可回放的回合");
});
