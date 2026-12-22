import { admin, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IDLE_SEARCH_MS } from "@/hooks/UseIdleSearch";
import { GamesPanel } from "./GamesPanel";

describe("对局记录", () => {
  it("一房一行，详情按回合展开并合并时间线", async () => {
    const startedAt = "2026-10-13T00:00:00.000Z";
    const listed = {
      id: "rec-1",
      game: "song",
      roomId: "ABCD",
      roundCount: 2,
      startedAt,
      endedAt: "2026-10-13T00:20:00.000Z",
      players: [{ playerId: "p-1", userId: null, name: "Bob", score: 3 }],
    };
    admin.games.list.mockResolvedValue({ items: [listed], total: 1 });
    admin.games.get.mockResolvedValue({
      ...listed,
      rounds: [
        {
          number: 1,
          startedAt,
          endedAt: "2026-10-13T00:05:00.000Z",
          players: [{ playerId: "p-1", userId: null, name: "Bob", score: 1 }],
          summary: { song: { title: "曲目一" } },
        },
        {
          number: 2,
          startedAt: "2026-10-13T00:06:00.000Z",
          endedAt: "2026-10-13T00:10:00.000Z",
          players: [{ playerId: "p-1", userId: null, name: "Bob", score: 2 }],
          summary: { song: { title: "曲目二" } },
        },
      ],
      timeline: [
        {
          at: Date.parse(startedAt) + 60_000,
          type: "guess",
          round: 1,
          name: "Bob",
          result: "wrong",
        },
      ],
    });

    const events = renderPanel(<GamesPanel />);
    const table = await screen.findByRole("table", { name: "对局列表" });
    await events.click(within(table).getByRole("button", { name: /2 回合/ }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("回合（2）")).toBeInTheDocument();
    expect(within(dialog).getAllByText(/第 1 回合/).length).toBeGreaterThan(0);
    expect(within(dialog).getByText("本局总分")).toBeInTheDocument();
    expect(admin.games.get).toHaveBeenCalledWith({ id: "rec-1" });

    // 合并时间线不渲染也算「详情加载成功」，这里逐列锁定：距离开局、回合、类型与其余字段。
    const timeline = within(dialog)
      .getByRole("heading", { name: "关键事件（1）" })
      .closest("section") as HTMLElement;
    expect(within(timeline).getByText("1:00")).toBeInTheDocument();
    expect(within(timeline).getByText("第 1 回合")).toBeInTheDocument();
    expect(within(timeline).getByText("guess")).toBeInTheDocument();
    expect(within(timeline).getByText('{"name":"Bob","result":"wrong"}')).toBeInTheDocument();
  });
});

describe("对局记录的房间号筛选", () => {
  it("连续输入只在停下后请求一次，且去掉首尾空白", async () => {
    const events = renderPanel(<GamesPanel />);
    await screen.findByText("没有符合条件的对局");
    expect(admin.games.list).toHaveBeenCalledTimes(1);

    await events.type(screen.getByLabelText("房间号"), " ABCD ");
    // 每个按键都立即请求的话，这里已经多出好几次。
    expect(admin.games.list).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(admin.games.list).toHaveBeenCalledTimes(2), {
      timeout: IDLE_SEARCH_MS + 1000,
    });
    expect(admin.games.list).toHaveBeenLastCalledWith({ roomId: "ABCD", limit: 20, offset: 0 });
  });
});
