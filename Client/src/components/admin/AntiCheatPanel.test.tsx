import { admin, renderPanel, review } from "@/test/AdminKit";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { AntiCheatPanel } from "./AntiCheatPanel";

beforeEach(() => {
  admin.antiCheat.list.mockResolvedValue({ items: [review], total: 1 });
  // 详情弹窗读一次跨局均值；缺省给「算不出 CV」，需要数字的用例各自覆盖。
  admin.antiCheat.history.mockResolvedValue({
    windowDays: 30,
    rounds: 1,
    avgGuesses: 4.6,
    firstGuessHits: 1,
    avgCv: null,
    maxScore: 5,
  });
});

describe("反作弊复核", () => {
  it("复核队列按状态列出，处置失败留在弹窗内、成功后重新拉取", async () => {
    admin.antiCheat.setStatus.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      ok: true,
    });
    const events = renderPanel(<AntiCheatPanel />);
    const table = await screen.findByRole("table", { name: "复核队列" });
    expect(admin.antiCheat.list).toHaveBeenCalledWith({ status: "open", limit: 20, offset: 0 });
    expect(within(table).getByText("移动端")).toBeInTheDocument();
    expect(
      within(table).getByText("节奏恒定（间隔变异系数 0.012）；未检索直接猜（4/4 次）")
    ).toBeInTheDocument();

    await events.click(within(table).getByRole("button", { name: "Bob" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("未检索直接猜（4/4 次）")).toBeInTheDocument();
    expect(within(dialog).getByText("0.012")).toBeInTheDocument();

    await events.click(within(dialog).getByRole("button", { name: "标记放行" }));
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(admin.antiCheat.list).toHaveBeenCalledTimes(1);

    await events.click(within(dialog).getByRole("button", { name: "标记放行" }));
    expect(admin.antiCheat.setStatus).toHaveBeenCalledWith({ id: "rev-1", status: "cleared" });
    expect(admin.antiCheat.list).toHaveBeenCalledTimes(2);
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("跨局均值给出同身份窗口数字，读失败只影响这一小块", async () => {
    admin.antiCheat.history.mockResolvedValue({
      windowDays: 30,
      rounds: 4,
      avgGuesses: 4.6,
      firstGuessHits: 2,
      avgCv: 0.087,
      maxScore: 5,
    });
    admin.antiCheat.setStatus.mockResolvedValue({ ok: true });
    const events = renderPanel(<AntiCheatPanel />);
    const table = await screen.findByRole("table", { name: "复核队列" });
    await events.click(within(table).getByRole("button", { name: "Bob" }));
    const dialog = await screen.findByRole("dialog");

    expect(admin.antiCheat.history).toHaveBeenCalledWith({ id: "rev-1" });
    const heading = await within(dialog).findByRole("heading", { name: "同身份近 30 天的记录" });
    const block = heading.closest("section") as HTMLElement;
    expect(within(block).getByText("4 个（含本条）")).toBeInTheDocument();
    expect(within(block).getByText("4.6")).toBeInTheDocument();
    expect(within(block).getByText("2 / 4 回合")).toBeInTheDocument();
    expect(within(block).getByText("0.087")).toBeInTheDocument();
    // 均值只是上下文：处置按钮照常可用。
    expect(within(block).getByText(/不参与打分/)).toBeInTheDocument();
    await events.click(within(dialog).getByRole("button", { name: "标记放行" }));
    expect(admin.antiCheat.setStatus).toHaveBeenCalledWith({ id: "rev-1", status: "cleared" });
  });

  it("跨局均值读失败时留一行说明，条目本身照常处置", async () => {
    admin.antiCheat.history.mockRejectedValue(new Error("boom"));
    admin.antiCheat.setStatus.mockResolvedValue({ ok: true });
    const events = renderPanel(<AntiCheatPanel />);
    const table = await screen.findByRole("table", { name: "复核队列" });
    await events.click(within(table).getByRole("button", { name: "Bob" }));
    const dialog = await screen.findByRole("dialog");

    expect(await within(dialog).findByText("跨局条目读取失败")).toBeInTheDocument();
    await events.click(within(dialog).getByRole("button", { name: "标记放行" }));
    expect(admin.antiCheat.setStatus).toHaveBeenCalledWith({ id: "rev-1", status: "cleared" });
  });

  it("窗口内没有可比条目时明说，算不出 CV 也不编一个 0", async () => {
    admin.antiCheat.history.mockResolvedValue({
      windowDays: 30,
      rounds: 0,
      avgGuesses: 0,
      firstGuessHits: 0,
      avgCv: null,
      maxScore: 0,
    });
    const events = renderPanel(<AntiCheatPanel />);
    const table = await screen.findByRole("table", { name: "复核队列" });
    await events.click(within(table).getByRole("button", { name: "Bob" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("窗口内没有其它可比条目。")).toBeInTheDocument();
  });

  it("每条 CV 都算不出的身份，均值仍写明样本不足", async () => {
    const events = renderPanel(<AntiCheatPanel />);
    const table = await screen.findByRole("table", { name: "复核队列" });
    await events.click(within(table).getByRole("button", { name: "Bob" }));
    const dialog = await screen.findByRole("dialog");
    const heading = await within(dialog).findByRole("heading", { name: "同身份近 30 天的记录" });
    expect(
      within(heading.closest("section") as HTMLElement).getByText("样本不足")
    ).toBeInTheDocument();
  });
});
