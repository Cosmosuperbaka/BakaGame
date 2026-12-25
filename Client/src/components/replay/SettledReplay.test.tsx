import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ORPCError } from "@orpc/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { matchReplay, songReplayAudio } from "@/stories/fixtures/Replay";
import { stubMatchMedia } from "@/test/MatchMedia";
import { stubMediaPlayback } from "@/test/Media";
import { SettledReplay } from "./SettledReplay";

const { replay, rounds } = matchReplay("song");
const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/Api", async (actual) => ({
  ...(await actual<typeof import("@/lib/Api")>()),
  api: {
    replays: {
      get,
      round: vi.fn(async ({ number }: { number: number }) => rounds[number - 1]),
      songAudio: vi.fn(async () => songReplayAudio()),
    },
  },
}));

const notify = vi.fn();
const record = { id: replay.id, round: 2 };
const missing = new ORPCError("NOT_FOUND", { status: 404 });
const mount = () => render(<SettledReplay game="song" record={record} notify={notify} />);
const button = () => screen.getByRole("button", { name: "看这轮回放" });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubMatchMedia(true);
  stubMediaPlayback();
  get.mockReset();
  notify.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("记录还没写好时按钮转着等，写好了从刚打完的那一轮开场", async () => {
  get
    .mockRejectedValueOnce(missing)
    // 前一轮早就在记录里了，刚打完的这一轮还没写进去。
    .mockResolvedValueOnce({ ...replay, rounds: replay.rounds.slice(0, 1) })
    .mockResolvedValue(replay);
  mount();
  fireEvent.click(button());
  await waitFor(() => expect(button()).toBeDisabled());
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(await screen.findByRole("dialog", { name: "猜歌回放" })).toBeVisible();
  expect(screen.getByRole("combobox", { name: "选择轮" })).toHaveTextContent("第 2 轮");
  expect(get).toHaveBeenCalledTimes(3);

  // 焦点不在「退出回放」上，空格是播放与暂停。
  fireEvent.keyDown(document.activeElement!, { key: " " });
  expect(screen.getByRole("button", { name: "播放" })).toBeInTheDocument();

  // 合上回到结算，再点不用重新取。
  fireEvent.click(screen.getByRole("button", { name: "退出回放" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(button()).toHaveFocus());
  fireEvent.click(button());
  expect(await screen.findByRole("dialog", { name: "猜歌回放" })).toBeVisible();
  expect(get).toHaveBeenCalledTimes(3);
});

it("一直等不到记录就说明原因，按钮恢复可点", async () => {
  get.mockRejectedValue(missing);
  mount();
  fireEvent.click(button());
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  await waitFor(() => expect(button()).toBeEnabled());
  expect(notify).toHaveBeenCalledWith("这一局的记录还没存好，过一会儿再点", "error");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("离开结算画面时不再等下去", async () => {
  get.mockRejectedValue(missing);
  const view = mount();
  fireEvent.click(button());
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(get).toHaveBeenCalledTimes(1);
  expect(notify).not.toHaveBeenCalled();
});
