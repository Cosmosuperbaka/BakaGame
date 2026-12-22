import { admin, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { AdminRoom } from "@bakagame/shared";
import { RoomsPanel } from "./RoomsPanel";

const room: AdminRoom = {
  game: "faker",
  roomId: "1234",
  name: "周末局",
  phase: "waiting",
  visibility: "public",
  hasPassword: false,
  hidden: false,
  roundNumber: 0,
  createdAt: "2026-10-13T00:00:00.000Z",
  lastActiveAt: "2026-10-13T00:05:00.000Z",
  players: [
    {
      id: "p-1",
      name: "Bob",
      online: true,
      membership: "active",
      host: true,
      bot: false,
      userId: null,
    },
  ],
};

beforeEach(() => {
  admin.rooms.list.mockResolvedValue([room]);
});

describe("房间", () => {
  it("关闭房间需要确认，失败文案留在确认框内", async () => {
    admin.rooms.close.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ ok: true });
    const events = renderPanel(<RoomsPanel />);
    await events.click(await screen.findByRole("button", { name: "关闭房间" }));
    const dialog = await screen.findByRole("dialog");
    await events.click(within(dialog).getByRole("button", { name: "关闭房间" }));
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    await events.click(within(dialog).getByRole("button", { name: "关闭房间" }));
    expect(admin.rooms.close).toHaveBeenLastCalledWith({ game: "faker", roomId: "1234" });
    expect(admin.rooms.list).toHaveBeenCalledTimes(2);
  });

  it("移出玩家要先确认：取消不发请求，确认后按房间与玩家调用并刷新列表", async () => {
    admin.rooms.kick.mockResolvedValue({ ok: true });
    const events = renderPanel(<RoomsPanel />);

    await events.click(await screen.findByRole("button", { name: "移出 Bob" }));
    const dialog = await screen.findByRole("dialog", { name: "移出玩家" });
    expect(dialog).toHaveTextContent("「Bob」");
    expect(dialog).toHaveTextContent("「周末局」");
    expect(admin.rooms.kick).not.toHaveBeenCalled();

    await events.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "移出玩家" })).toBeNull());
    expect(admin.rooms.kick).not.toHaveBeenCalled();

    await events.click(screen.getByRole("button", { name: "移出 Bob" }));
    const again = await screen.findByRole("dialog", { name: "移出玩家" });
    await events.click(within(again).getByRole("button", { name: "移出" }));
    expect(admin.rooms.kick).toHaveBeenCalledTimes(1);
    expect(admin.rooms.kick).toHaveBeenCalledWith({
      game: "faker",
      roomId: "1234",
      playerId: "p-1",
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "移出玩家" })).toBeNull());
    expect(admin.rooms.list).toHaveBeenCalledTimes(2);
  });

  it("房间卡的阶段显示中文名，不露出英文枚举", async () => {
    renderPanel(<RoomsPanel />);
    expect(await screen.findByText(/等待中/)).toBeInTheDocument();
    expect(screen.queryByText(/waiting/)).toBeNull();
  });
});
