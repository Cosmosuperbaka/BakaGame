import { act, fireEvent, render, screen } from "@testing-library/react";
import { ORPCError } from "@orpc/client";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GameReplay } from "@bakagame/shared";
import { SONG_REPLAY } from "@/stories/fixtures/GameReplay";
import { useAccountStore, resetAccountStoreForTest } from "@/stores/UseAccountStore";
import { deferred } from "@/test/Deferred";
import GameReplayPage from "./GameReplayPage";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/Api", async (actual) => ({
  ...(await actual<typeof import("@/lib/Api")>()),
  api: { account: { gameReplay: read } },
}));

function openPage() {
  return render(
    <MemoryRouter initialEntries={["/replay/first"]}>
      <Link to="/replay/next">切换记录</Link>
      <Routes>
        <Route path="/replay/:id" element={<GameReplayPage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  read.mockReset();
  useAccountStore.setState({ status: "signedIn" });
});
afterEach(resetAccountStoreForTest);

it("游客看到登录按钮，登录后加载回放，退出即隐藏", async () => {
  read.mockResolvedValue(SONG_REPLAY);
  useAccountStore.setState({ status: "guest" });
  openPage();
  expect(screen.getByRole("button", { name: "登录" })).toBeVisible();
  expect(read).not.toHaveBeenCalled();
  act(() => useAccountStore.setState({ status: "signedIn" }));
  expect(await screen.findByText("房间 1234")).toBeVisible();
  act(() => useAccountStore.setState({ status: "guest" }));
  expect(screen.queryByText("房间 1234")).toBeNull();
});

it("切换记录立即取消旧读取，旧响应晚到不会覆盖新对局", async () => {
  const pending = deferred<GameReplay>();
  read
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ ...SONG_REPLAY, roomId: "5678" });
  openPage();
  const signal = read.mock.calls[0]?.[1].signal as AbortSignal;
  fireEvent.click(screen.getByRole("link", { name: "切换记录" }));
  expect(signal.aborted).toBe(true);
  expect(await screen.findByText("房间 5678")).toBeVisible();
  await act(async () => pending.resolve(SONG_REPLAY));
  expect(screen.queryByText("房间 1234")).toBeNull();
});

it("临时请求失败允许重试，无可见记录给出统一结果", async () => {
  read
    .mockRejectedValueOnce(new Error("network"))
    .mockRejectedValueOnce(new ORPCError("NOT_FOUND", { status: 404 }));
  openPage();
  fireEvent.click(await screen.findByRole("button", { name: "重新加载" }));
  expect(await screen.findByText("找不到可供当前账号查看的对局回放。")).toBeVisible();
  expect(screen.queryByRole("button", { name: "重新加载" })).toBeNull();
});
