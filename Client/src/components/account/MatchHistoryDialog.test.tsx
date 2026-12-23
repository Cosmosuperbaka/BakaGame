import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { REPLAY_ITEMS } from "@/stories/fixtures/Replay";
import { MatchHistoryDialog } from "./MatchHistoryDialog";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/lib/Api", async (actual) => ({
  ...(await actual<typeof import("@/lib/Api")>()),
  api: { replays: { list } },
}));

const mount = () =>
  render(
    <MemoryRouter>
      <MatchHistoryDialog open onOpenChange={() => {}} />
    </MemoryRouter>
  );

beforeEach(() => list.mockReset());

it("每一场都能点进回放，自己的分排在最前", async () => {
  list.mockResolvedValue({ items: REPLAY_ITEMS, total: REPLAY_ITEMS.length });
  mount();
  const rows = await screen.findAllByRole("link");
  expect(rows.map((row) => row.getAttribute("href"))).toEqual(
    REPLAY_ITEMS.map(({ id }) => `/replay/${id}`)
  );
  expect(within(rows[0]).getByText("我").parentElement).toHaveTextContent("我6");
  expect(rows[0]).toHaveTextContent("3 局");
  expect(rows[1]).toHaveTextContent("8 轮");
});

it("按游戏筛选重新取第一页，再点一次取消筛选", async () => {
  list.mockResolvedValue({ items: [], total: 0 });
  mount();
  await screen.findByText("还没有对局，登录后打完的都会出现在这里");
  const chip = screen.getByRole("button", { name: "猜歌" });
  fireEvent.click(chip);
  expect(await screen.findByText("还没有猜歌的对局")).toBeInTheDocument();
  expect(list.mock.lastCall?.[0]).toEqual({ game: "song", limit: 20, offset: 0 });
  fireEvent.click(chip);
  await waitFor(() => expect(list.mock.lastCall?.[0]).toEqual({ limit: 20, offset: 0 }));
});

it("往前翻页接在后面，空当里多出来的一场不会列两遍", async () => {
  list
    .mockResolvedValueOnce({ items: REPLAY_ITEMS.slice(0, 3), total: 25 })
    .mockResolvedValueOnce({ items: REPLAY_ITEMS.slice(2), total: 25 });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "加载更早的对局" }));
  expect(await screen.findByText("共 5 场，已经到底了")).toBeInTheDocument();
  expect(screen.getAllByRole("link")).toHaveLength(5);
  expect(list.mock.lastCall?.[0]).toMatchObject({ offset: 20 });
});

it("第一页没读出来可以重试", async () => {
  list.mockRejectedValueOnce(new Error("network")).mockResolvedValue({ items: [], total: 0 });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "再试一次" }));
  expect(await screen.findByText("还没有对局，登录后打完的都会出现在这里")).toBeInTheDocument();
});
