import { admin, alice, openDetail, renderPanel } from "@/test/AdminKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { UsersPanel } from "./UsersPanel";

describe("用户详情", () => {
  it("点开详情可以核对 QQ 号并封禁：没写原因不能提交", async () => {
    admin.users.ban.mockResolvedValue({ ...alice, banned: true });
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    expect(await within(dialog).findByText("还没有对局记录")).toBeInTheDocument();
    expect(within(dialog).getByText("10001")).toBeInTheDocument();
    await events.click(within(dialog).getByRole("button", { name: "封禁" }));
    const submit = within(dialog).getByRole("button", { name: "封禁并踢下线" });
    expect(submit).toBeDisabled();
    await events.type(within(dialog).getByLabelText("封禁原因"), "刷屏");
    await events.click(submit);
    expect(admin.users.ban).toHaveBeenCalledWith({
      userId: "u-1",
      reason: "刷屏",
      expiresInHours: 24,
    });
  });

  it("详情展示徽章与佩戴状态，授予贡献者要先确认", async () => {
    admin.users.grantBadge.mockResolvedValue({ ok: true });
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    expect(await within(dialog).findByText("先行者·№42")).toBeInTheDocument();
    expect(within(dialog).getByText("佩戴中")).toBeInTheDocument();

    await events.click(within(dialog).getByRole("button", { name: "授予贡献者" }));
    const confirm = await screen.findByRole("dialog", { name: "授予贡献者徽章" });
    expect(admin.users.grantBadge).not.toHaveBeenCalled();
    await events.click(within(confirm).getByRole("button", { name: "授予" }));
    expect(admin.users.grantBadge).toHaveBeenCalledTimes(1);
    expect(admin.users.grantBadge).toHaveBeenCalledWith({
      userId: "u-1",
      badge: "contributor",
    });
    expect(await within(dialog).findByText("已授予「Alice」贡献者徽章。")).toBeInTheDocument();
  });

  it.each([
    [
      "强制下线",
      "强制下线",
      "revokeSessions",
      { userId: "u-1" },
      "已让「Alice」的全部登录会话失效",
    ],
    [
      "设为管理员",
      "设为管理员",
      "setRole",
      { userId: "u-1", role: "admin" },
      "已把「Alice」设为管理员。",
    ],
  ] as const)(
    "%s要先确认：未确认不发请求，取消不发请求，确认后只发一次并给出结果",
    async (button, label, method, args, success) => {
      admin.users[method].mockResolvedValue({ ok: true });
      const events = renderPanel(<UsersPanel />);
      const dialog = await openDetail(events, /Alice/);
      await within(dialog).findByText("还没有对局记录");

      await events.click(within(dialog).getByRole("button", { name: button }));
      const confirm = await screen.findByRole("dialog", { name: label });
      // 确认框点名对象，写清后果。
      expect(confirm).toHaveTextContent("「Alice」");
      expect(admin.users[method]).not.toHaveBeenCalled();

      await events.click(within(confirm).getByRole("button", { name: "取消" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: label })).toBeNull());
      expect(admin.users[method]).not.toHaveBeenCalled();

      await events.click(within(dialog).getByRole("button", { name: button }));
      const again = await screen.findByRole("dialog", { name: label });
      await events.click(within(again).getByRole("button", { name: label }));
      expect(admin.users[method]).toHaveBeenCalledTimes(1);
      expect(admin.users[method]).toHaveBeenCalledWith(args);
      expect(await within(dialog).findByText(new RegExp(success))).toBeInTheDocument();
    }
  );

  it("确认后请求失败：原因留在确认框内，框不关闭，可以重试", async () => {
    admin.users.revokeSessions.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      ok: true,
    });
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    await within(dialog).findByText("还没有对局记录");

    await events.click(within(dialog).getByRole("button", { name: "强制下线" }));
    const confirm = await screen.findByRole("dialog", { name: "强制下线" });
    await events.click(within(confirm).getByRole("button", { name: "强制下线" }));
    expect(await within(confirm).findByRole("alert")).toBeInTheDocument();
    expect(confirm).toBeInTheDocument();

    await events.click(within(confirm).getByRole("button", { name: "强制下线" }));
    expect(admin.users.revokeSessions).toHaveBeenCalledTimes(2);
  });

  it("确认请求在途时确认框不可再点，不会重复发请求", async () => {
    let finish: (value: { ok: true }) => void = () => {};
    admin.users.revokeSessions.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    await within(dialog).findByText("还没有对局记录");

    await events.click(within(dialog).getByRole("button", { name: "强制下线" }));
    const confirm = await screen.findByRole("dialog", { name: "强制下线" });
    const submit = within(confirm).getByRole("button", { name: "强制下线" });
    await events.click(submit);
    expect(submit).toBeDisabled();
    expect(within(confirm).getByRole("button", { name: "取消" })).toBeDisabled();
    await events.click(submit);
    expect(admin.users.revokeSessions).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true }));
  });

  it("主理人账号：强制下线与取消管理员禁用并写明原因，服务端一定会拒绝它们", async () => {
    admin.users.get.mockResolvedValue({
      ...alice,
      role: "admin",
      badges: [{ kind: "owner", serial: null }],
      recentGames: [],
      feedbackCount: 0,
    });
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    await within(dialog).findByText("还没有对局记录");

    expect(within(dialog).getByRole("button", { name: "强制下线" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "取消管理员" })).toBeDisabled();
    expect(within(dialog).getByText(/主理人账号不能被强制下线或取消管理员/)).toBeInTheDocument();
  });

  it("其它管理员账号可以被取消管理员与强制下线（服务端只保护主理人）", async () => {
    admin.users.get.mockResolvedValue({
      ...alice,
      role: "admin",
      recentGames: [],
      feedbackCount: 0,
    });
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    await within(dialog).findByText("还没有对局记录");

    expect(within(dialog).getByRole("button", { name: "强制下线" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "取消管理员" })).toBeEnabled();
  });

  it("解封按详情里的账号调用一次，成功后给出结果", async () => {
    admin.users.get.mockResolvedValue({
      ...alice,
      banned: true,
      banReason: "刷屏",
      recentGames: [],
      feedbackCount: 0,
    });
    admin.users.unban.mockResolvedValue({ ...alice, banned: false });
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    await within(dialog).findByText("还没有对局记录");

    await events.click(within(dialog).getByRole("button", { name: "解封" }));
    expect(admin.users.unban).toHaveBeenCalledTimes(1);
    expect(admin.users.unban).toHaveBeenCalledWith({ userId: "u-1" });
    expect(await within(dialog).findByText("已解封「Alice」。")).toBeInTheDocument();
  });

  it("撤销贡献者徽章要先确认：取消不发请求，确认后只发一次并给出结果", async () => {
    admin.users.get.mockResolvedValue({
      ...alice,
      badges: [
        { kind: "pioneer", serial: 42 },
        { kind: "contributor", serial: null },
      ],
      equippedBadge: "contributor",
      recentGames: [],
      feedbackCount: 0,
    });
    admin.users.revokeBadge.mockResolvedValue({ ok: true });
    const events = renderPanel(<UsersPanel />);
    const dialog = await openDetail(events, /Alice/);
    await within(dialog).findByText("还没有对局记录");

    await events.click(within(dialog).getByRole("button", { name: "撤销贡献者" }));
    const confirm = await screen.findByRole("dialog", { name: "撤销贡献者徽章" });
    expect(confirm).toHaveTextContent("「Alice」");
    expect(admin.users.revokeBadge).not.toHaveBeenCalled();

    await events.click(within(confirm).getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "撤销贡献者徽章" })).toBeNull()
    );
    expect(admin.users.revokeBadge).not.toHaveBeenCalled();

    await events.click(within(dialog).getByRole("button", { name: "撤销贡献者" }));
    const again = await screen.findByRole("dialog", { name: "撤销贡献者徽章" });
    await events.click(within(again).getByRole("button", { name: "撤销" }));
    expect(admin.users.revokeBadge).toHaveBeenCalledTimes(1);
    expect(admin.users.revokeBadge).toHaveBeenCalledWith({
      userId: "u-1",
      badge: "contributor",
    });
    expect(await within(dialog).findByText("已撤销「Alice」的贡献者徽章。")).toBeInTheDocument();
  });
});
