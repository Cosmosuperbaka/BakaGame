import { admin, overview, renderPanel } from "@/test/AdminKit";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OverviewPanel } from "./OverviewPanel";

describe("概览", () => {
  it("汇总、每日数据与未配置的 Sentry", async () => {
    renderPanel(<OverviewPanel />);
    expect(await screen.findByText("注册账号")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
    const daily = screen.getByRole("table", { name: "每日数据" });
    expect(within(daily).getByText("10-13")).toBeInTheDocument();
    expect(within(daily).getByText("8")).toBeInTheDocument();
    expect(await screen.findByText(/未配置 SENTRY_API_TOKEN/)).toBeInTheDocument();
    expect(admin.stats.overview).toHaveBeenCalledWith({ days: 14 });
  });

  it("待复核条数随概览一起回来，不为它单独读复核队列", async () => {
    renderPanel(<OverviewPanel />);
    const label = await screen.findByText("反作弊待复核");
    expect(
      within(label.parentElement as HTMLElement).getByText(String(overview.antiCheatOpen))
    ).toBeInTheDocument();
    expect(admin.antiCheat.list).not.toHaveBeenCalled();
  });
});
