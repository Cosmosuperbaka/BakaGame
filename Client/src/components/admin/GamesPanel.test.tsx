import { admin, openDetail, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IDLE_SEARCH_MS } from "@/hooks/UseIdleSearch";
import { ADMIN_GAME_RECORDS } from "@/stories/fixtures/AdminGameRecords";
import { GamesPanel } from "./GamesPanel";

describe("对局", () => {
  it("一局一行，写清是谁、打了几回合；点开按编号取这一局的笔录", async () => {
    const { song } = ADMIN_GAME_RECORDS;
    admin.games.list.mockResolvedValue({ items: [song], total: 1 });
    admin.games.get.mockResolvedValue(song);
    const events = renderPanel(<GamesPanel />);

    const [row] = within(await screen.findByRole("list", { name: "对局" })).getAllByRole(
      "listitem"
    );
    expect(row).toHaveTextContent("猜歌R48213");
    expect(row).toHaveTextContent("等 7 人");
    expect(row).toHaveTextContent("3 回合");

    const dialog = await openDetail(events, /R48213/);
    expect(await within(dialog).findByRole("heading", { name: "名次" })).toBeInTheDocument();
    expect(admin.games.get).toHaveBeenCalledExactlyOnceWith({ id: song.id });
  });

  it("按游戏筛选立即请求；筛完没有时可以一步清掉筛选", async () => {
    const events = renderPanel(<GamesPanel />);
    expect(await screen.findByText("还没有打完的对局")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "清除筛选" })).toBeNull();

    await events.click(screen.getByRole("radio", { name: "谁是卧底" }));
    expect(await screen.findByText("没有符合条件的对局")).toBeInTheDocument();
    expect(admin.games.list).toHaveBeenLastCalledWith({ game: "faker", limit: 20, offset: 0 });

    await events.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(await screen.findByText("还没有打完的对局")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "全部" })).toBeChecked();
  });

  it("连续输入房号只在停下后请求一次，且去掉首尾空白", async () => {
    const events = renderPanel(<GamesPanel />);
    await screen.findByText("还没有打完的对局");
    expect(admin.games.list).toHaveBeenCalledTimes(1);

    await events.type(screen.getByLabelText("房号"), " ABCD ");
    // 每个按键都立即请求的话，这里已经多出好几次。
    expect(admin.games.list).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(admin.games.list).toHaveBeenCalledTimes(2), {
      timeout: IDLE_SEARCH_MS + 1000,
    });
    expect(admin.games.list).toHaveBeenLastCalledWith({ roomId: "ABCD", limit: 20, offset: 0 });
  });
});
