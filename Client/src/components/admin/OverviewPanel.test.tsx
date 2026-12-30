import { admin, overview, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ADMIN_SENTRY } from "@/stories/fixtures/Admin";
import { OverviewPanel } from "./OverviewPanel";

/** 三天的数据：前天、昨天、今天。 */
const THREE_DAYS = {
  ...overview,
  daily: ["2026-10-11", "2026-10-12", "2026-10-13"].map((day, index) => ({
    ...overview.daily[0],
    day,
    visitors: [100, 200, 40][index],
    newUsers: [1, 2, 3][index],
  })),
};

describe("等着处理", () => {
  it("有几条写几条，点过去落到对应的标签；不为计数单独读队列", async () => {
    const events = renderPanel(<OverviewPanel />);
    const waiting = await screen.findByRole("list", { name: "等着处理" });
    await events.click(within(waiting).getByRole("button", { name: /6\s*条可疑记录/ }));
    expect(screen.getByLabelText("地址")).toHaveTextContent("?tab=anticheat");
    await events.click(within(waiting).getByRole("button", { name: /4\s*条反馈/ }));
    expect(screen.getByLabelText("地址")).toHaveTextContent("?tab=feedback");
    expect(admin.antiCheat.list).not.toHaveBeenCalled();
    expect(admin.feedback.list).not.toHaveBeenCalled();
  });

  it("没有的那一项不列出来；两项都没有就只说一句", async () => {
    admin.stats.overview.mockResolvedValue({ ...overview, antiCheatOpen: 0 });
    const events = renderPanel(<OverviewPanel />);
    const waiting = await screen.findByRole("list", { name: "等着处理" });
    expect(within(waiting).getAllByRole("listitem")).toHaveLength(1);

    admin.stats.overview.mockResolvedValue({
      ...overview,
      antiCheatOpen: 0,
      feedback: { open: 0, processing: 2, resolved: 0, closed: 0 },
    });
    await events.click(screen.getByRole("button", { name: "刷新" }));
    expect(await screen.findByText("都处理完了")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "等着处理" })).toBeNull();
  });
});

describe("现在谁在玩", () => {
  it("一句总数，各游戏按人数排；点一款去看它的房间", async () => {
    const events = renderPanel(<OverviewPanel />);
    expect(
      await screen.findByRole("heading", { name: "现在 8 人在线，开着 3 个房间" })
    ).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "各游戏在线" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "谁是卧底5 人1 间",
      "猜歌3 人2 间",
      "那个游戏0 人0 间",
    ]);
    await events.click(within(rows[1]).getByRole("button", { name: "猜歌" }));
    expect(screen.getByLabelText("地址")).toHaveTextContent("?tab=rooms&game=song");
  });
});

describe("走势", () => {
  it("今天、昨天与平时；平均不含今天，换指标不重新请求", async () => {
    admin.stats.overview.mockResolvedValue(THREE_DAYS);
    const events = renderPanel(<OverviewPanel />);
    expect(await screen.findByText("昨天 200，前 2 天平均每天 150")).toBeInTheDocument();
    expect(screen.getByText("今天到现在", { exact: false })).toHaveTextContent("今天到现在 40 人");

    await events.click(screen.getByRole("radio", { name: "注册" }));
    expect(screen.getByText("昨天 2，前 2 天平均每天 1.5，一共 12 个账号")).toBeInTheDocument();
    expect(admin.stats.overview).toHaveBeenCalledTimes(1);
    expect(admin.stats.overview).toHaveBeenCalledWith({ days: 14 });
  });

  it("换天数重新取，新的到手之前旧图还在", async () => {
    admin.stats.overview.mockResolvedValue(THREE_DAYS);
    const events = renderPanel(<OverviewPanel />);
    await screen.findByRole("img", { name: /近 3 天的访客/ });
    admin.stats.overview.mockReturnValue(new Promise(() => {}));
    await events.click(screen.getByRole("radio", { name: "30 天" }));
    await waitFor(() => expect(admin.stats.overview).toHaveBeenLastCalledWith({ days: 30 }));
    expect(screen.getByRole("img", { name: /近 3 天的访客/ })).toBeInTheDocument();
  });

  it("换的天数没读出来：说清楚，原来那段照看，还能换回去", async () => {
    admin.stats.overview.mockImplementation(async ({ days }: { days: number }) => {
      if (days === 30) throw new Error("断网");
      return THREE_DAYS;
    });
    const events = renderPanel(<OverviewPanel />);
    await screen.findByRole("img", { name: /近 3 天的访客/ });
    await events.click(screen.getByRole("radio", { name: "30 天" }));
    expect(await screen.findByText("这段时间的走势没有读出来")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /近 3 天的访客/ })).toBeInTheDocument();
    await events.click(screen.getByRole("radio", { name: "14 天" }));
    expect(screen.queryByText("这段时间的走势没有读出来")).toBeNull();
  });

  it("方向键逐日看数并播报；读屏另有整张表", async () => {
    admin.stats.overview.mockResolvedValue(THREE_DAYS);
    const events = renderPanel(<OverviewPanel />);
    const chart = await screen.findByRole("img", { name: /近 3 天的访客/ });
    chart.focus();
    await events.keyboard("{ArrowLeft}");
    expect(
      await screen.findByText("昨天 周一，200 人，其中登录了的 6 人", { selector: ".sr-only" })
    ).toBeInTheDocument();

    const table = screen.getByRole("table", { name: "每日数据" });
    const [, first] = within(table).getAllByRole("row");
    expect(
      within(first)
        .getAllByRole("cell")
        .map((cell) => cell.textContent)
    ).toEqual(["100", "90", "1", "8"]);
  });
});

describe("运行状况", () => {
  it("没接监控时只说没接，不提环境变量", async () => {
    renderPanel(<OverviewPanel />);
    expect(await screen.findByText("没有接入报错监控")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/SENTRY|TOKEN/);
  });

  it("先一句结论，再列问题；耗时不写百分位，服务端的说明原样给", async () => {
    admin.stats.sentry.mockResolvedValue(ADMIN_SENTRY);
    renderPanel(<OverviewPanel />);
    expect(
      await screen.findByText("近 24 小时报错 1,284 次，有 23 个问题仍未解决")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "数据库连接池耗尽" })).toHaveAttribute(
      "href",
      ADMIN_SENTRY.issues[2].permalink
    );
    expect(screen.getByText("通常 230 毫秒，慢的时候 1.9 秒")).toBeInTheDocument();
    expect(screen.getByText(ADMIN_SENTRY.warnings[0])).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/p75|p95/);
  });

  it("零结果只说明选定的时段，不替历史问题作判断", async () => {
    admin.stats.sentry.mockResolvedValue({
      ...ADMIN_SENTRY,
      errors24h: 0,
      unresolvedIssues: 0,
      issues: [],
      warnings: [],
    });
    renderPanel(<OverviewPanel />);
    expect(await screen.findByText("近 24 小时没有报错，也没有出现未解决的问题")).toBeVisible();
    expect(document.body).not.toHaveTextContent("没有遗留的问题");
  });

  it("缺总数时仍显示问题，不能用这一页的条数充当总数", async () => {
    admin.stats.sentry.mockResolvedValue({
      ...ADMIN_SENTRY,
      errors24h: null,
      unresolvedIssues: null,
      warnings: [],
    });
    renderPanel(<OverviewPanel />);
    expect(await screen.findByText("近 24 小时有未解决的问题，暂时无法统计总数")).toBeVisible();
    expect(screen.getByRole("list", { name: "没解决的问题" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("没有报错");
  });

  it("监控读不出来只影响自己这一块", async () => {
    admin.stats.sentry.mockRejectedValue(new Error("boom"));
    renderPanel(<OverviewPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent("报错监控没有读出来");
    expect(screen.getByRole("list", { name: "等着处理" })).toBeInTheDocument();
  });
});
