import { admin, renderPanel } from "@/test/AdminKit";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminBangumiMirrorStatus } from "@bakagame/shared";
import {
  MIRROR_DEGRADED,
  MIRROR_HEALTHY,
  MIRROR_READER,
  MIRROR_STALE,
} from "@/stories/fixtures/BangumiMirror";
import { BangumiMirrorPanel } from "./BangumiMirrorPanel";

const { status } = admin.bangumiMirror;

/** 渲染面板并等到结论出来；要看细节时顺手展开「更多」。 */
const open = async (data: AdminBangumiMirrorStatus, more = false) => {
  status.mockResolvedValue(data);
  const events = renderPanel(<BangumiMirrorPanel />);
  await screen.findByRole("heading", { level: 3, name: "例行任务" });
  if (more) await events.click(screen.getByRole("button", { name: "更多" }));
  return events;
};

const taskOf = (name: string) => {
  const row = within(screen.getByRole("list", { name: "例行任务" }))
    .getByText(name)
    .closest("li");
  if (!row) throw new Error(`没有「${name}」这一行`);
  return row;
};

/** 「更多」里某一组的某一项。 */
const factOf = (group: string, label: string) => {
  const section = screen.getByRole("heading", { level: 4, name: group }).parentElement!;
  return within(section).queryByText(label)?.nextElementSibling?.textContent ?? null;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T12:00:00+08:00") });
});

describe("番剧数据", () => {
  it("正常时一句结论、几项数字，细节收着", async () => {
    await open(MIRROR_HEALTHY);
    const verdict = within(screen.getByRole("region", { name: "资料库一切正常" }));
    expect(verdict.getByText("今天 11:55 更新过")).toBeInTheDocument();
    expect(verdict.queryByRole("list")).toBeNull();
    expect(verdict.getByText("36,342")).toBeInTheDocument();
    expect(verdict.getByText("223,204")).toBeInTheDocument();
    expect(taskOf("收录新作品")).toHaveTextContent("新收录 42 部作品今天 04:00");
    expect(taskOf("更新角色标签")).toHaveTextContent("没有接入来源，不会自动更新");
    expect(screen.getByText("下次在 1 月 2 日 04:00")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更多" })).toHaveAttribute("aria-expanded", "false");
  });

  it("展开更多：细节都是中文短词，不露内部写法", async () => {
    await open(MIRROR_HEALTHY, true);
    expect(factOf("自动更新", "现在")).toBe("正在更新");
    expect(factOf("自动更新", "速度")).toBe("每秒 14.5 次");
    expect(factOf("搜索", "能搜到")).toBe("36,342 部作品，223,204 个角色");
    expect(factOf("查询", "现在")).toBe("用本站的资料库");
    expect(factOf("查询", "再试本站资料库")).toBeNull();
    expect(document.body).not.toHaveTextContent(/undefined|null|local|writer|镜像|回源|降级|—/);
  });

  it("出了事逐条列出服务端写好的话，提示不只靠颜色", async () => {
    await open(MIRROR_STALE);
    const verdict = within(screen.getByRole("region", { name: "资料库出了问题" }));
    const alerts = within(verdict.getByRole("list", { name: "要处理的事" }));
    for (const { message } of MIRROR_STALE.alerts)
      expect(alerts.getByText(message)).toBeInTheDocument();
    expect(alerts.getAllByText("故障：")).toHaveLength(2);
    expect(alerts.getAllByText("留意：")).toHaveLength(2);
    expect(taskOf("收录新作品")).toHaveTextContent("故障：收录失败");
  });

  it("只有要留意的事时，结论不说成出了问题", async () => {
    await open({
      ...MIRROR_STALE,
      alerts: MIRROR_STALE.alerts.filter((alert) => alert.level === "warning"),
    });
    expect(
      screen.getByRole("heading", { level: 3, name: "资料库能用，但有事要留意" })
    ).toBeInTheDocument();
  });

  it("资料库读不出来时不摆空数字，其余状态照样看得到", async () => {
    await open(MIRROR_DEGRADED, true);
    expect(screen.queryByText("作品")).toBeNull();
    expect(screen.queryByRole("heading", { level: 4, name: "资料库" })).toBeNull();
    expect(factOf("自动更新", "现在")).toBe("停了");
    expect(factOf("搜索", "现在")).toBe("连不上");
    expect(factOf("查询", "现在")).toBe("直接问 Bangumi");
    expect(factOf("查询", "再试本站资料库")).toBe("今天 12:04");
    expect(taskOf("收录新作品")).toHaveTextContent("还没有运行过");
    expect(document.body).not.toHaveTextContent("BANGUMI_DATA_UNAVAILABLE");
  });

  it("由别的进程更新时说明白，没更新过不假装有时间", async () => {
    await open(MIRROR_READER, true);
    expect(screen.getByText("收录以后还没有更新过")).toBeInTheDocument();
    expect(factOf("自动更新", "现在")).toBe("由另一个服务进程负责");
    expect(factOf("自动更新", "速度")).toBeNull();
    expect(factOf("资料库", "最近更新")).toBe("还没有更新过");
    expect(factOf("搜索", "现在")).toBe("没有接入");
    expect(screen.queryByText(/^下次在/)).toBeNull();
  });

  it("可以手动刷新；读不出来时说清楚，重试能恢复", async () => {
    status.mockRejectedValueOnce(new Error("网络错误"));
    status.mockResolvedValue(MIRROR_HEALTHY);
    const events = renderPanel(<BangumiMirrorPanel />);
    expect(await screen.findByText("番剧数据的状态没有读出来")).toBeInTheDocument();
    await events.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("资料库一切正常")).toBeInTheDocument();
    expect(status).toHaveBeenCalledTimes(2);

    await events.click(screen.getByRole("button", { name: "刷新" }));
    expect(status).toHaveBeenCalledTimes(3);
  });
});
