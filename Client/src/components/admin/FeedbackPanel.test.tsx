import { admin, openDetail, renderPanel } from "@/test/AdminKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdminFeedback, AdminFeedbackDetail } from "@bakagame/shared";
import { deferred } from "@/test/Deferred";
import { FeedbackPanel } from "./FeedbackPanel";

/** 一条登录用户提交的反馈；详情比列表多正文、UA 与回复。 */
const feedback: AdminFeedback = {
  id: "fb-1",
  kind: "bug",
  title: "歌词不同步",
  status: "open",
  createdAt: "2026-10-13T00:00:00.000Z",
  lastReplyAt: null,
  user: { id: "u-1", name: "Alice", qqNumber: "10001", image: null },
  page: "/songuessr/room/R48213",
  sentryEventId: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
};
const detail: AdminFeedbackDetail = {
  ...feedback,
  content: "副歌提前了半拍",
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  replies: [],
};

/** 从列表点开这一条，等正文读完。 */
const openFeedback = async (shown: AdminFeedbackDetail = detail) => {
  admin.feedback.list.mockResolvedValue({ items: [shown], total: 1 });
  admin.feedback.get.mockResolvedValue(shown);
  const events = renderPanel(<FeedbackPanel />);
  const dialog = within(await openDetail(events, shown.title));
  await dialog.findByText(shown.content);
  return { events, dialog };
};

describe("反馈列表", () => {
  it("默认只看待处理；一行写清是什么、谁提的、在哪个板块", async () => {
    admin.feedback.list.mockResolvedValue({ items: [feedback], total: 1 });
    renderPanel(<FeedbackPanel />);
    const row = within(await screen.findByRole("list", { name: "反馈" })).getByRole("listitem");
    expect(within(row).getByRole("img", { name: "问题" })).toBeInTheDocument();
    expect(row).toHaveTextContent("Alice");
    expect(row).toHaveTextContent("猜歌房间");
    // 分段已经写着「待处理」，行里不再重复。
    expect(row).not.toHaveTextContent("待处理");
    expect(admin.feedback.list).toHaveBeenCalledExactlyOnceWith({
      status: "open",
      limit: 20,
      offset: 0,
    });
  });

  it("看全部时每行标出状态，空着时说清是哪一种没有", async () => {
    admin.feedback.list.mockImplementation(async ({ status }: { status?: string }) =>
      status ? { items: [], total: 0 } : { items: [feedback], total: 1 }
    );
    const events = renderPanel(<FeedbackPanel />);
    expect(await screen.findByText("没有待处理的反馈")).toBeInTheDocument();
    await events.click(screen.getByRole("radio", { name: "已解决" }));
    expect(await screen.findByText("没有已解决的反馈")).toBeInTheDocument();
    await events.click(screen.getByRole("radio", { name: "全部" }));
    expect(await screen.findByRole("list", { name: "反馈" })).toHaveTextContent("待处理");
  });

  it("从用户那边跳过来只看这个人提的，可以取消", async () => {
    admin.feedback.list.mockResolvedValue({ items: [feedback], total: 1 });
    const events = renderPanel(<FeedbackPanel />, "/admin?tab=feedback&status=all&user=u-1");
    await screen.findByRole("list", { name: "反馈" });
    expect(admin.feedback.list).toHaveBeenLastCalledWith({ userId: "u-1", limit: 20, offset: 0 });

    await events.click(screen.getByRole("button", { name: "取消只看Alice" }));
    await waitFor(() =>
      expect(admin.feedback.list).toHaveBeenLastCalledWith({ limit: 20, offset: 0 })
    );
    expect(screen.getByLabelText("地址")).toHaveTextContent("?tab=feedback&status=all");
    expect(screen.queryByRole("button", { name: /^取消只看/ })).toBeNull();
  });
});

describe("反馈详情", () => {
  it("助手按署名显示，已注销的管理员仍显示管理员", async () => {
    const base = { createdAt: detail.createdAt, author: null };
    const { dialog } = await openFeedback({
      ...detail,
      replies: [
        { ...base, id: 1, assistantName: null, content: "已收到" },
        { ...base, id: 2, assistantName: "GPT 6.3 Astra", content: "已修复" },
      ],
    });
    const talk = within(dialog.getByRole("list", { name: "对话" }));
    expect(talk.getByText("GPT 6.3 Astra")).toBeInTheDocument();
    expect(talk.getByText("管理员")).toBeInTheDocument();
  });

  it("写清在哪一局、用什么设备，错误编号可以复制", async () => {
    const { dialog } = await openFeedback();
    expect(dialog.getByText("猜歌房间 R48213")).toBeInTheDocument();
    expect(dialog.getByText("Android 14，Chrome 131")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "复制错误编号" })).toBeInTheDocument();
  });

  it("回复失败时留着写好的话；成功后接在对话后面，状态跟着变，弹窗不关", async () => {
    const createdAt = "2026-10-13T01:00:00.000Z";
    const author = { id: "u-admin", name: "管理员", qqNumber: "90001", image: null };
    admin.feedback.reply.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      ...detail,
      status: "processing",
      lastReplyAt: createdAt,
      replies: [{ id: 1, content: "已修复，请刷新", createdAt, author, assistantName: null }],
    });
    const { events, dialog } = await openFeedback();

    const reply = dialog.getByLabelText("回复");
    await events.type(reply, "已修复，请刷新");
    await events.click(dialog.getByRole("button", { name: "发送回复" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("回复失败，请稍后重试");
    expect(reply).toHaveValue("已修复，请刷新");

    await events.click(dialog.getByRole("button", { name: "发送回复" }));
    expect(admin.feedback.reply).toHaveBeenLastCalledWith({
      id: "fb-1",
      content: "已修复，请刷新",
    });
    const talk = within(dialog.getByRole("list", { name: "对话" }));
    await waitFor(() => expect(talk.getAllByRole("listitem")).toHaveLength(2));
    expect(reply).toHaveValue("");
    expect(dialog.getByRole("radio", { name: "处理中" })).toBeChecked();
    expect(admin.feedback.list).toHaveBeenCalledTimes(2);
  });

  it("回复还在路上时不让关：没发出去的话，写好的内容和原因都还在", async () => {
    const sending = deferred<AdminFeedbackDetail>();
    admin.feedback.reply.mockReturnValue(sending.promise);
    const { events, dialog } = await openFeedback();
    await events.type(dialog.getByLabelText("回复"), "已修复");
    await events.click(dialog.getByRole("button", { name: "发送回复" }));
    await events.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "open");
    await act(async () => sending.reject(new Error("断网")));
    expect(dialog.getByRole("alert")).toHaveTextContent("回复失败，请稍后重试");
    expect(dialog.getByLabelText("回复")).toHaveValue("已修复");

    // 上一次的失败不留到下一次打开。
    await events.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const again = within(await openDetail(events, detail.title));
    await again.findByText(detail.content);
    expect(again.queryByRole("alert")).toBeNull();
  });

  it("改状态当场就变；没改成就退回去并说明", async () => {
    let fail: (cause: Error) => void = () => {};
    admin.feedback.setStatus
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          fail = reject;
        })
      )
      .mockResolvedValue({ ...feedback, status: "resolved" });
    const { events, dialog } = await openFeedback();

    await events.click(dialog.getByRole("radio", { name: "已解决" }));
    expect(dialog.getByRole("radio", { name: "已解决" })).toBeChecked();
    await act(async () => fail(new Error("boom")));
    expect(dialog.getByRole("alert")).toHaveTextContent("状态没有改成");
    expect(dialog.getByRole("radio", { name: "待处理" })).toBeChecked();

    await events.click(dialog.getByRole("radio", { name: "已解决" }));
    expect(admin.feedback.setStatus).toHaveBeenLastCalledWith({ id: "fb-1", status: "resolved" });
    await waitFor(() => expect(admin.feedback.list).toHaveBeenCalledTimes(2));
    expect(dialog.getByRole("radio", { name: "已解决" })).toBeChecked();
  });

  it("匿名反馈没有回复框，写明为什么，状态照样能改", async () => {
    const { dialog } = await openFeedback({ ...detail, user: null });
    expect(dialog.queryByLabelText("回复")).toBeNull();
    expect(dialog.queryByRole("button", { name: "发送回复" })).toBeNull();
    expect(dialog.getByText("匿名提的，没有账号能收到回复。")).toBeInTheDocument();
    expect(dialog.getByRole("radio", { name: "已关闭" })).toBeEnabled();
  });
});
