import { admin, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdminFeedbackDetail } from "@bakagame/shared";
import { FeedbackPanel } from "./FeedbackPanel";

/** 一条登录用户提交的反馈；详情比列表多正文、UA 与回复线程。 */
const feedback: Omit<AdminFeedbackDetail, "content" | "userAgent" | "replies"> = {
  id: "fb-1",
  kind: "bug",
  title: "歌词不同步",
  status: "open",
  createdAt: "2026-10-13T00:00:00.000Z",
  lastReplyAt: null,
  user: { id: "u-1", name: "Alice", qqNumber: "10001", image: null },
  page: "/songuessr",
  sentryEventId: null,
};

describe("反馈", () => {
  it("反馈列表点开后可回复：失败留在弹窗，成功后展示回复并清空输入", async () => {
    const detail: AdminFeedbackDetail = {
      ...feedback,
      content: "副歌提前了半拍",
      userAgent: "测试浏览器",
      replies: [],
    };
    const replied: AdminFeedbackDetail = {
      ...detail,
      status: "processing",
      lastReplyAt: "2026-10-13T01:00:00.000Z",
      replies: [
        {
          id: 1,
          content: "已修复，请刷新",
          createdAt: "2026-10-13T01:00:00.000Z",
          author: { id: "u-admin", name: "管理员", qqNumber: "90001", image: null },
        },
      ],
    };
    admin.feedback.list.mockResolvedValue({ items: [feedback], total: 1 });
    admin.feedback.get.mockResolvedValue(detail);
    admin.feedback.reply.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(replied);

    const events = renderPanel(<FeedbackPanel />);
    const table = await screen.findByRole("table", { name: "反馈列表" });
    await events.click(within(table).getByRole("button", { name: /歌词不同步/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("副歌提前了半拍")).toBeInTheDocument();
    expect(admin.feedback.get).toHaveBeenCalledWith({ id: "fb-1" });

    const reply = within(dialog).getByLabelText("回复");
    await events.type(reply, "已修复，请刷新");
    await events.click(within(dialog).getByRole("button", { name: "发送回复" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("回复失败，请稍后重试");
    expect(admin.feedback.reply).toHaveBeenCalledTimes(1);

    await events.click(within(dialog).getByRole("button", { name: "发送回复" }));
    expect(admin.feedback.reply).toHaveBeenLastCalledWith({
      id: "fb-1",
      content: "已修复，请刷新",
    });
    expect(await within(dialog).findByRole("region", { name: "回复记录" })).toHaveTextContent(
      "已修复，请刷新"
    );
    expect(reply).toHaveValue("");
    expect(admin.feedback.list).toHaveBeenCalledTimes(2);
  });

  it("反馈详情可直接改状态：调用状态接口并就地显示新状态", async () => {
    const detail: AdminFeedbackDetail = {
      ...feedback,
      content: "副歌提前了半拍",
      userAgent: "测试浏览器",
      replies: [],
    };
    admin.feedback.list.mockResolvedValue({ items: [feedback], total: 1 });
    admin.feedback.get.mockResolvedValue(detail);
    admin.feedback.setStatus.mockResolvedValue({
      ...feedback,
      status: "resolved",
      lastReplyAt: null,
    });

    const events = renderPanel(<FeedbackPanel />);
    const table = await screen.findByRole("table", { name: "反馈列表" });
    await events.click(within(table).getByRole("button", { name: /歌词不同步/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("副歌提前了半拍")).toBeInTheDocument();

    await events.click(within(dialog).getByRole("combobox", { name: "状态" }));
    await events.click(await screen.findByRole("option", { name: "已解决" }));
    expect(admin.feedback.setStatus).toHaveBeenCalledTimes(1);
    expect(admin.feedback.setStatus).toHaveBeenCalledWith({ id: "fb-1", status: "resolved" });
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox", { name: "状态" })).toHaveTextContent("已解决")
    );
    expect(admin.feedback.list).toHaveBeenCalledTimes(2);
  });
});
