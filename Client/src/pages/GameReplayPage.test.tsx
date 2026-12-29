import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ORPCError } from "@orpc/client";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GameReplay } from "@bakagame/shared";
import { matchReplay, songReplayAudio } from "@/stories/fixtures/Replay";
import { useAccountStore, resetAccountStoreForTest } from "@/stores/UseAccountStore";
import { deferred } from "@/test/Deferred";
import { stubMatchMedia } from "@/test/MatchMedia";
import { stubMediaPlayback } from "@/test/Media";
import GameReplayPage from "./GameReplayPage";

const { replay, rounds } = matchReplay("song");
const get = vi.hoisted(() => vi.fn());
const round = vi.hoisted(() => vi.fn());
vi.mock("@/lib/Api", async (actual) => ({
  ...(await actual<typeof import("@/lib/Api")>()),
  api: { replays: { get, round, songAudio: vi.fn(async () => songReplayAudio()) } },
}));

function openPage(entries = ["/", "/replay/first"]) {
  return render(
    <MemoryRouter initialEntries={entries}>
      <Link to="/replay/next">切换记录</Link>
      <Routes>
        <Route path="/" element={<p>首页</p>} />
        <Route path="/replay/:id" element={<GameReplayPage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  stubMatchMedia(true);
  stubMediaPlayback();
  get.mockReset();
  round.mockReset();
  round.mockImplementation(async ({ number }: { number: number }) => rounds[number - 1]);
  useAccountStore.setState({ status: "signedIn" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetAccountStoreForTest();
});

const room = (id: string) => screen.findByText(new RegExp(id));

it("游客看到登录按钮，登录后进到当时的房间，退出登录立即收起", async () => {
  get.mockResolvedValue(replay);
  useAccountStore.setState({ status: "guest" });
  openPage();
  expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument();
  expect(get).not.toHaveBeenCalled();
  act(() => useAccountStore.setState({ status: "signedIn" }));
  expect(await screen.findByRole("region", { name: "放映控制" })).toBeInTheDocument();
  expect(await room("1234")).toBeInTheDocument();
  act(() => useAccountStore.setState({ status: "guest" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "放映控制" })).toBeNull());
});

it("切换记录立即取消旧读取，旧响应晚到不会覆盖新对局", async () => {
  const pending = deferred<GameReplay>();
  get.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ ...replay, roomId: "5678" });
  openPage();
  const signal = get.mock.calls[0]?.[1].signal as AbortSignal;
  fireEvent.click(screen.getByRole("link", { name: "切换记录" }));
  expect(signal.aborted).toBe(true);
  expect(await room("5678")).toBeInTheDocument();
  await act(async () => pending.resolve(replay));
  expect(screen.queryByText(/1234/)).toBeNull();
});

it("临时失败可以重试；看不到的记录给同一句说明，不给重试", async () => {
  get
    .mockRejectedValueOnce(new Error("network"))
    .mockRejectedValueOnce(new ORPCError("NOT_FOUND", { status: 404 }));
  openPage();
  fireEvent.click(await screen.findByRole("button", { name: "再试一次" }));
  expect(await screen.findByRole("heading", { name: "没有找到这场对局" })).toBeInTheDocument();
  expect(screen.getByText(/房间还没关闭/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "再试一次" })).toBeNull();
});

it("房间尚未关闭时提示等待，点重新查看在关房后进入放映", async () => {
  get
    .mockRejectedValueOnce(
      new ORPCError("ROOM_NOT_CLOSED", { status: 409, message: "房间关闭后才能查看回放" })
    )
    .mockResolvedValueOnce(replay);
  openPage();
  expect(await screen.findByRole("heading", { name: "房间还没有关闭" })).toBeInTheDocument();
  expect(screen.getByText("房间关闭后才能查看回放")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "回放没有读出来" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重新查看" }));
  expect(await screen.findByRole("region", { name: "放映控制" })).toBeInTheDocument();
});

it("登录已过期时改为请他重新登录", async () => {
  get.mockRejectedValue(new ORPCError("UNAUTHORIZED", { status: 401 }));
  openPage();
  expect(await screen.findByRole("button", { name: "登录" })).toBeInTheDocument();
});

it("退出回放：站内进来的退回原处，直接打开链接的去首页", async () => {
  get.mockResolvedValue(replay);
  const direct = openPage(["/replay/first"]);
  fireEvent.click(await screen.findByRole("button", { name: "退出回放" }));
  expect(await screen.findByText("首页")).toBeInTheDocument();
  direct.unmount();

  openPage();
  fireEvent.click(screen.getByRole("link", { name: "切换记录" }));
  fireEvent.click(await screen.findByRole("button", { name: "退出回放" }));
  await waitFor(() => expect(get).toHaveBeenLastCalledWith({ id: "first" }, expect.anything()));
});
