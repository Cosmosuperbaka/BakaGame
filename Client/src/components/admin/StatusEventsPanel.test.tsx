import { admin, renderPanel } from "@/test/AdminKit";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicStatusEvent } from "@bakagame/shared";
import { StatusEventsPanel } from "./StatusEventsPanel";

const { statusEvents } = admin;
const at = (beijing: string) => Date.parse(`${beijing}:00+08:00`);

/** 正在处理的故障。 */
const incident: PublicStatusEvent = {
  id: 9,
  kind: "incident",
  title: "网易云的歌放不出来",
  body: "正在换线路。",
  status: "investigating",
  components: ["netease"],
  startedAt: at("2027-01-01T10:00"),
  plannedEndAt: null,
  resolvedAt: null,
  updatedAt: at("2027-01-01T10:00"),
};

/** 还没到时间的维护。 */
const maintenance: PublicStatusEvent = {
  id: 7,
  kind: "maintenance",
  title: "数据库例行维护",
  body: "凌晨停机升级。",
  status: "scheduled",
  components: ["search"],
  startedAt: at("2027-01-02T02:00"),
  plannedEndAt: at("2027-01-02T04:00"),
  resolvedAt: null,
  updatedAt: at("2027-01-01T00:00"),
};

/** 已经恢复的故障。 */
const resolved: PublicStatusEvent = {
  ...incident,
  id: 5,
  title: "搜索结果更新得慢",
  status: "resolved",
  components: [],
  startedAt: at("2026-12-20T22:40"),
  resolvedAt: at("2026-12-20T23:25"),
};

const cardOf = (title: string) => {
  const card = screen.getByRole("heading", { level: 4, name: title }).closest("li");
  if (!card) throw new Error(`没有「${title}」这张卡`);
  return card;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: at("2027-01-01T12:00") });
  statusEvents.list.mockResolvedValue({ items: [maintenance, incident, resolved], total: 3 });
  statusEvents.update.mockResolvedValue(incident);
  statusEvents.create.mockResolvedValue(incident);
  statusEvents.remove.mockResolvedValue({ ok: true });
});

describe("公告的排列", () => {
  it("正在出的事排最前，还没开始的维护在它后面，其余进历史", async () => {
    renderPanel(<StatusEventsPanel />);
    const active = await screen.findByRole("region", { name: "进行中" });
    expect(
      within(active)
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent)
    ).toEqual([incident.title, maintenance.title]);

    expect(cardOf(incident.title)).toHaveTextContent(
      "今天 10:00 开始，已经 2 小时，影响网易云音乐 API"
    );
    expect(within(cardOf(incident.title)).getByText("调查中")).toBeInTheDocument();
    expect(cardOf(maintenance.title)).toHaveTextContent(
      "1 月 2 日 02:00 开始，还有 14 小时，预计 04:00 结束，影响搜索索引"
    );

    const past = within(screen.getByRole("list", { name: "已结束的公告" }));
    expect(past.getAllByRole("listitem")).toHaveLength(1);
    expect(past.getByRole("listitem")).toHaveTextContent(
      "事件：搜索结果更新得慢12 月 20 日 22:40 – 23:25持续 45 分钟"
    );
    // 一页就装得下时，进行中的就在这一页里，不另发一次。
    expect(statusEvents.list).toHaveBeenCalledTimes(1);
    expect(statusEvents.list).toHaveBeenCalledWith({ limit: 20, offset: 0 });
  });

  it("过了预计时间还没结束、到了时间还没开始的维护，都会提醒", async () => {
    const late = { ...maintenance, id: 21, title: "重建搜索", status: "in_progress" as const };
    late.startedAt = at("2027-01-01T08:00");
    late.plannedEndAt = at("2027-01-01T10:30");
    const due = { ...maintenance, id: 22, title: "升级网关", startedAt: at("2027-01-01T11:50") };
    statusEvents.list.mockResolvedValue({ items: [late, due], total: 2 });
    renderPanel(<StatusEventsPanel />);
    await screen.findByRole("region", { name: "进行中" });
    expect(cardOf("重建搜索")).toHaveTextContent("比预计晚了 1 小时 30 分，还没有结束");
    expect(cardOf("升级网关")).toHaveTextContent("已经到了开始时间");
    expect(screen.queryByRole("region", { name: "已结束" })).toBeNull();
  });

  it("不止一页时另问一次进行中的：落在后面几页的也排到最前", async () => {
    statusEvents.list.mockImplementation(async (input: { active?: boolean }) =>
      input.active ? { items: [incident], total: 1 } : { items: [resolved], total: 26 }
    );
    renderPanel(<StatusEventsPanel />);
    expect(await screen.findByRole("heading", { level: 4, name: incident.title })).toBeVisible();
    expect(statusEvents.list).toHaveBeenCalledWith({ active: true, limit: 20, offset: 0 });
  });

  it("按类型筛选，没有结果时可以一键看回全部", async () => {
    const events = renderPanel(<StatusEventsPanel />);
    await screen.findByRole("region", { name: "进行中" });
    statusEvents.list.mockResolvedValue({ items: [], total: 0 });
    await events.click(screen.getByRole("radio", { name: "维护" }));
    await vi.waitFor(() =>
      expect(statusEvents.list).toHaveBeenCalledWith({ kind: "maintenance", limit: 20, offset: 0 })
    );
    expect(await screen.findByText("没有发过维护公告")).toBeInTheDocument();
    await events.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(await screen.findByRole("region", { name: "进行中" })).toBeInTheDocument();
  });

  it("读不出来时说清楚", async () => {
    statusEvents.list.mockRejectedValue(new Error("断网"));
    renderPanel(<StatusEventsPanel />);
    expect(await screen.findByText("公告没有读出来")).toBeInTheDocument();
  });
});

describe("往前推一步", () => {
  it("按钮写的就是下一档，只提交进度，成功后重读列表", async () => {
    const events = renderPanel(<StatusEventsPanel />);
    await screen.findByRole("region", { name: "进行中" });
    const before = statusEvents.list.mock.calls.length;
    await events.click(
      within(cardOf(incident.title)).getByRole("button", {
        name: `把「${incident.title}」改为已定位`,
      })
    );
    expect(statusEvents.update).toHaveBeenCalledTimes(1);
    expect(statusEvents.update).toHaveBeenCalledWith({ id: 9, status: "identified" });
    await vi.waitFor(() => expect(statusEvents.list.mock.calls.length).toBeGreaterThan(before));
  });

  it("没改成时原因写在那张卡上，进度不变", async () => {
    statusEvents.update.mockRejectedValue(new Error("断网"));
    const events = renderPanel(<StatusEventsPanel />);
    await screen.findByRole("region", { name: "进行中" });
    await events.click(
      within(cardOf(maintenance.title)).getByRole("button", {
        name: `把「${maintenance.title}」改为进行中`,
      })
    );
    expect(await within(cardOf(maintenance.title)).findByRole("alert")).toHaveTextContent(
      "没有改成功，请稍后重试"
    );
    expect(within(cardOf(maintenance.title)).getByText("计划中")).toBeInTheDocument();
  });
});

describe("发布公告", () => {
  const openForm = async () => {
    const events = renderPanel(<StatusEventsPanel />);
    await screen.findByRole("region", { name: "进行中" });
    await events.click(screen.getByRole("button", { name: "发布公告" }));
    return { events, dialog: within(await screen.findByRole("dialog", { name: "发布公告" })) };
  };

  it("必填的没填全不能发，填全后按北京时间换算成时刻，只提交一次", async () => {
    const { events, dialog } = await openForm();
    const submit = dialog.getByRole("button", { name: "发布" });
    expect(submit).toBeDisabled();
    expect(dialog.getByLabelText("从什么时候开始")).toHaveValue("2027-01-01T12:00");
    expect(dialog.queryByLabelText("预计什么时候结束")).toBeNull();
    // 刚打开时没有一个框是红的。
    expect(dialog.getByLabelText("想告诉玩家什么")).not.toHaveAttribute("aria-invalid");

    await events.type(dialog.getByLabelText("公告标题"), " 番剧搜不到 ");
    await events.type(dialog.getByLabelText("想告诉玩家什么"), "正在处理。");
    expect(dialog.getByRole("button", { name: "全站" })).toHaveAttribute("aria-pressed", "true");
    await events.click(dialog.getByRole("button", { name: "番剧数据" }));
    expect(dialog.getByRole("button", { name: "全站" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.change(dialog.getByLabelText("从什么时候开始"), {
      target: { value: "2027-01-01T09:30" },
    });
    await events.click(submit);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(statusEvents.create).toHaveBeenCalledTimes(1);
    expect(statusEvents.create).toHaveBeenCalledWith({
      kind: "incident",
      title: "番剧搜不到",
      body: "正在处理。",
      components: ["dataset"],
      startedAt: at("2027-01-01T09:30"),
      plannedEndAt: null,
    });
  });

  it("维护要写预计结束，早于开始时说明白并拦住", async () => {
    const { events, dialog } = await openForm();
    await events.click(dialog.getByRole("radio", { name: "维护" }));
    await events.type(dialog.getByLabelText("公告标题"), "升级");
    await events.type(dialog.getByLabelText("想告诉玩家什么"), "停半小时。");
    const submit = dialog.getByRole("button", { name: "发布" });
    expect(submit).toBeDisabled();
    const end = dialog.getByLabelText("预计什么时候结束");
    expect(end).not.toHaveAttribute("aria-invalid");

    fireEvent.change(end, { target: { value: "2027-01-01T11:00" } });
    expect(dialog.getByText("要晚于开始时间")).toBeInTheDocument();
    expect(end).toHaveAttribute("aria-invalid", "true");
    expect(submit).toBeDisabled();

    fireEvent.change(end, { target: { value: "2027-01-01T13:00" } });
    await events.click(submit);
    await vi.waitFor(() =>
      expect(statusEvents.create).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "maintenance", plannedEndAt: at("2027-01-01T13:00") })
      )
    );
  });

  it("没发成功时原因与填好的内容都留在弹窗里", async () => {
    statusEvents.create.mockRejectedValue(new Error("断网"));
    const { events, dialog } = await openForm();
    await events.type(dialog.getByLabelText("公告标题"), "升级");
    await events.type(dialog.getByLabelText("想告诉玩家什么"), "停半小时。");
    await events.click(dialog.getByRole("button", { name: "发布" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("没有发布成功，请稍后重试");
    expect(dialog.getByLabelText("公告标题")).toHaveValue("升级");
  });
});

describe("修改与删除", () => {
  const openEdit = async (title: string) => {
    const events = renderPanel(<StatusEventsPanel />);
    await screen.findByRole("region", { name: "进行中" });
    await events.click(screen.getByRole("button", { name: `修改「${title}」` }));
    return { events, dialog: within(await screen.findByRole("dialog", { name: "修改公告" })) };
  };

  it("类型定了不能换；什么都没动时不能保存，动过的才提交", async () => {
    const { events, dialog } = await openEdit(maintenance.title);
    expect(dialog.queryByRole("radiogroup", { name: "类型" })).toBeNull();
    expect(dialog.getByText("维护")).toBeInTheDocument();
    const save = dialog.getByRole("button", { name: "保存" });
    expect(save).toBeDisabled();

    expect(dialog.getByRole("combobox", { name: "进度" })).toHaveTextContent("计划中");
    await events.click(dialog.getByRole("combobox", { name: "进度" }));
    const steps = await screen.findAllByRole("option");
    expect(steps.map((step) => step.textContent)).toEqual(["计划中", "进行中", "已完成"]);
    await events.click(steps[2]!);
    fireEvent.change(dialog.getByLabelText("预计什么时候结束"), {
      target: { value: "2027-01-02T05:00" },
    });
    await events.click(save);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(statusEvents.update).toHaveBeenCalledTimes(1);
    expect(statusEvents.update).toHaveBeenCalledWith({
      id: 7,
      status: "done",
      plannedEndAt: at("2027-01-02T05:00"),
    });
  });

  it("历史里的一条点开也能改", async () => {
    const events = renderPanel(<StatusEventsPanel />);
    await screen.findByRole("region", { name: "已结束" });
    await events.click(screen.getByRole("button", { name: /搜索结果更新得慢/ }));
    const dialog = within(await screen.findByRole("dialog", { name: "修改公告" }));
    expect(dialog.getByRole("combobox", { name: "进度" })).toHaveTextContent("已恢复");
  });

  it("删除先问一遍并点名标题：取消不删，确认后按编号删一次并重读", async () => {
    const { events, dialog } = await openEdit(incident.title);
    await events.type(dialog.getByLabelText("公告标题"), "，已恢复一半");
    await events.click(dialog.getByRole("button", { name: "删除这条公告" }));
    let confirm = await screen.findByRole("dialog", { name: "删除这条公告？" });
    expect(confirm).toHaveTextContent(incident.title);
    await events.click(within(confirm).getByRole("button", { name: "取消" }));
    await vi.waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "删除这条公告？" })).toBeNull()
    );
    expect(statusEvents.remove).not.toHaveBeenCalled();
    // 只是不删了：改到一半的内容还在，焦点回到刚才那颗按钮上。
    expect(dialog.getByLabelText("公告标题")).toHaveValue(`${incident.title}，已恢复一半`);
    const remove = dialog.getByRole("button", { name: "删除这条公告" });
    await vi.waitFor(() => expect(remove).toHaveFocus());

    const before = statusEvents.list.mock.calls.length;
    await events.click(remove);
    confirm = await screen.findByRole("dialog", { name: "删除这条公告？" });
    await events.click(within(confirm).getByRole("button", { name: "删除" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(statusEvents.remove).toHaveBeenCalledTimes(1);
    expect(statusEvents.remove).toHaveBeenCalledWith({ id: 9 });
    expect(statusEvents.list.mock.calls.length).toBeGreaterThan(before);
  });

  it("没删成时原因留在确认框里", async () => {
    statusEvents.remove.mockRejectedValue(new Error("断网"));
    const { events, dialog } = await openEdit(incident.title);
    await events.click(dialog.getByRole("button", { name: "删除这条公告" }));
    const confirm = within(await screen.findByRole("dialog", { name: "删除这条公告？" }));
    await events.click(confirm.getByRole("button", { name: "删除" }));
    expect(await confirm.findByText("没有删除成功，请稍后重试")).toBeInTheDocument();
  });
});
