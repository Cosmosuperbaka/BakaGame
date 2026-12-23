import { admin, renderPanel, review } from "@/test/AdminKit";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdminAntiCheatReview } from "@bakagame/shared";
import { AntiCheatPanel } from "./AntiCheatPanel";

const listIs = (items: AdminAntiCheatReview[]) =>
  admin.antiCheat.list.mockResolvedValue({ items, total: items.length });

describe("反作弊", () => {
  it("默认列出待复核的，理由写成人话，不露出术语", async () => {
    listIs([review]);
    renderPanel(<AntiCheatPanel />);
    const list = await screen.findByRole("list", { name: "可疑记录" });
    const row = within(list).getByRole("listitem");
    expect(admin.antiCheat.list).toHaveBeenCalledExactlyOnceWith({
      status: "open",
      limit: 20,
      offset: 0,
    });
    expect(row).toHaveTextContent("ABCD 房第 3 回合");
    expect(row).toHaveTextContent("每次间隔几乎一样，没搜索就猜");
    expect(row).toHaveTextContent("可疑度 4");
    expect(row).not.toHaveTextContent(/变异系数|未检索/);
  });

  it("用客户端进的是常态不标，只标从网页进的", async () => {
    listIs([review, { ...review, id: "rev-2", clientType: "web" }]);
    renderPanel(<AntiCheatPanel />);
    const list = await screen.findByRole("list", { name: "可疑记录" });
    const [mobile, web] = within(list).getAllByRole("listitem");
    expect(mobile).not.toHaveTextContent("移动端");
    expect(web).toHaveTextContent("网页");
  });

  it("换一种状态看，空着时说清是哪一种没有", async () => {
    listIs([]);
    const events = renderPanel(<AntiCheatPanel />);
    expect(await screen.findByText("没有待复核的记录")).toBeInTheDocument();
    await events.click(screen.getByRole("radio", { name: "已放行" }));
    expect(await screen.findByText("没有已放行的记录")).toBeInTheDocument();
    expect(admin.antiCheat.list).toHaveBeenLastCalledWith({
      status: "cleared",
      limit: 20,
      offset: 0,
    });
  });
});
