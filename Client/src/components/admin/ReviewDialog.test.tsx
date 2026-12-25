import { admin, openDetail, renderPanel, review } from "@/test/AdminKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { AdminAntiCheatReview } from "@bakagame/shared";
import { deferred } from "@/test/Deferred";
import { AntiCheatPanel } from "./AntiCheatPanel";

beforeEach(() => {
  admin.antiCheat.history.mockResolvedValue({
    windowDays: 30,
    rounds: 4,
    avgGuesses: 4.6,
    firstGuessHits: 2,
    avgCv: 0.087,
    maxScore: 5,
  });
});

/** 从列表点开这一条。 */
const openReview = async (patch: Partial<AdminAntiCheatReview> = {}) => {
  admin.antiCheat.list.mockResolvedValue({ items: [{ ...review, ...patch }], total: 1 });
  const events = renderPanel(<AntiCheatPanel />);
  return { events, dialog: within(await openDetail(events, "Bob")) };
};

describe("复核详情", () => {
  it("写明带次数的理由、每次隔了几秒和这个人最近的记录", async () => {
    const { dialog } = await openReview();
    expect(dialog.getByText("4 次猜测全都没搜索就直接提交")).toBeInTheDocument();
    expect(dialog.getByRole("img", { name: "依次隔了 0.8、0.8、0.8 秒" })).toBeInTheDocument();
    expect(admin.antiCheat.history).toHaveBeenCalledExactlyOnceWith({ id: "rev-1" });
    expect(await dialog.findByText(/^最近 30 天有 4 个回合被记下来/)).toBeInTheDocument();
  });

  it("只隔过一次的写成一句话，不画一根孤零零的柱子", async () => {
    const { dialog } = await openReview({
      features: { ...review.features, intervals: [3400], guesses: 2, cv: null },
    });
    expect(dialog.getByText("只猜了两次，中间隔了 3.4 秒")).toBeInTheDocument();
    expect(dialog.queryByRole("img", { name: /^依次隔了/ })).toBeNull();
  });

  it("没标成时留在弹窗里说明；标成了就关上并刷新列表", async () => {
    admin.antiCheat.setStatus.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      ok: true,
    });
    const { events, dialog } = await openReview();
    // 已经是待复核，不摆「退回待复核」。
    expect(dialog.queryByRole("button", { name: "退回待复核" })).toBeNull();

    await events.click(dialog.getByRole("button", { name: "放行" }));
    expect(await dialog.findByRole("alert")).toBeInTheDocument();
    expect(admin.antiCheat.list).toHaveBeenCalledTimes(1);

    await events.click(dialog.getByRole("button", { name: "放行" }));
    expect(admin.antiCheat.setStatus).toHaveBeenLastCalledWith({ id: "rev-1", status: "cleared" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(admin.antiCheat.list).toHaveBeenCalledTimes(2);
  });

  it("标记还在路上时不让关：关了再点开下一条，会被这一次的回执一起关掉", async () => {
    const saving = deferred<{ ok: true }>();
    admin.antiCheat.setStatus.mockReturnValue(saving.promise);
    const { events, dialog } = await openReview();
    await events.click(dialog.getByRole("button", { name: "放行" }));
    await events.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Bob" })).toHaveAttribute("data-state", "open");
    await act(async () => saving.resolve({ ok: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("标记还在路上时账号详情点不开：刚打开就会被这一次的回执一起关掉", async () => {
    const saving = deferred<{ ok: true }>();
    admin.antiCheat.setStatus.mockReturnValue(saving.promise);
    const { events, dialog } = await openReview();
    await events.click(dialog.getByRole("button", { name: "放行" }));
    await events.click(dialog.getByRole("button", { name: /Alice/ }));
    expect(screen.queryByRole("dialog", { name: "Alice" })).toBeNull();
    await act(async () => saving.resolve({ ok: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("近期记录读不出来只空那一块，照样能做决定", async () => {
    admin.antiCheat.history.mockRejectedValue(new Error("boom"));
    admin.antiCheat.setStatus.mockResolvedValue({ ok: true });
    const { events, dialog } = await openReview();
    expect(await dialog.findByText("近期记录没有读出来")).toBeInTheDocument();
    await events.click(dialog.getByRole("button", { name: "标为已处置" }));
    expect(admin.antiCheat.setStatus).toHaveBeenCalledWith({ id: "rev-1", status: "actioned" });
  });

  it("有账号的可以点开这个用户的详情", async () => {
    const { events, dialog } = await openReview();
    await events.click(dialog.getByRole("button", { name: /Alice/ }));
    expect(await screen.findByRole("dialog", { name: "Alice" })).toBeInTheDocument();
    expect(admin.users.get).toHaveBeenCalledWith({ userId: "u-1" });
  });

  it("没有账号的写明原因", async () => {
    const { dialog } = await openReview({ player: null });
    expect(dialog.getByText("当时没有登录，或者账号已经注销")).toBeInTheDocument();
  });

  it("从网页进的写进理由里：增强房本来只让客户端进", async () => {
    const { dialog } = await openReview({ clientType: "web" });
    expect(dialog.getByText("是从网页进的，增强房本来只让客户端进")).toBeInTheDocument();
  });
});
