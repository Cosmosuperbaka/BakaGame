import { admin, alice, openDetail, renderPanel, signIn } from "@/test/AdminKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdminUserDetail } from "@bakagame/shared";
import { ADMIN_GAME_RECORDS } from "@/stories/fixtures/AdminGameRecords";
import { deferred } from "@/test/Deferred";
import { UsersPanel } from "./UsersPanel";

/** 详情接口返回的 Alice，按用例改几项。 */
const detailIs = (patch: Partial<AdminUserDetail> = {}) =>
  admin.users.get.mockResolvedValue({ ...alice, recentGames: [], feedbackCount: 0, ...patch });

/** 从列表打开 Alice 的详情，等资料读完。 */
const openAlice = async () => {
  const events = renderPanel(<UsersPanel />);
  const dialog = within(await openDetail(events, "Alice"));
  await dialog.findByRole("region", { name: "徽章" });
  return { events, dialog };
};

describe("用户详情", () => {
  it("写明是谁：昵称、QQ 号；没有对局也说清楚", async () => {
    const { dialog } = await openAlice();
    expect(dialog.getByRole("heading", { name: "Alice" })).toBeInTheDocument();
    expect(dialog.getByText("10001")).toBeInTheDocument();
    expect(dialog.getByText("还没有打完的对局")).toBeInTheDocument();
  });

  it("徽章写明戴着哪一枚，授予贡献者要先确认", async () => {
    admin.users.grantBadge.mockResolvedValue({ ok: true });
    const { events, dialog } = await openAlice();
    expect(dialog.getByText("先行者·№42")).toBeInTheDocument();
    expect(dialog.getByText("正戴着")).toBeInTheDocument();

    await events.click(dialog.getByRole("button", { name: "授予贡献者" }));
    const confirm = await screen.findByRole("dialog", { name: "授予贡献者徽章" });
    expect(admin.users.grantBadge).not.toHaveBeenCalled();
    await events.click(within(confirm).getByRole("button", { name: "授予" }));
    expect(admin.users.grantBadge).toHaveBeenCalledExactlyOnceWith({
      userId: "u-1",
      badge: "contributor",
    });
    expect(await dialog.findByText("已授予「Alice」贡献者徽章。")).toBeInTheDocument();
  });

  it("收回贡献者徽章要先确认：取消不发请求，确认后只发一次并给出结果", async () => {
    detailIs({
      badges: [
        { kind: "pioneer", serial: 42 },
        { kind: "contributor", serial: null },
      ],
      equippedBadge: "contributor",
    });
    admin.users.revokeBadge.mockResolvedValue({ ok: true });
    const { events, dialog } = await openAlice();
    const title = "收回贡献者徽章";

    await events.click(dialog.getByRole("button", { name: "收回贡献者" }));
    const confirm = await screen.findByRole("dialog", { name: title });
    expect(confirm).toHaveTextContent("「Alice」");
    await events.click(within(confirm).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: title })).toBeNull());
    expect(admin.users.revokeBadge).not.toHaveBeenCalled();

    await events.click(dialog.getByRole("button", { name: "收回贡献者" }));
    const again = await screen.findByRole("dialog", { name: title });
    await events.click(within(again).getByRole("button", { name: "收回" }));
    expect(admin.users.revokeBadge).toHaveBeenCalledExactlyOnceWith({
      userId: "u-1",
      badge: "contributor",
    });
    expect(await dialog.findByText("已收回「Alice」的贡献者徽章。")).toBeInTheDocument();
  });

  it("共建者徽章同样能授予和收回，确认框写明它管的是办赛", async () => {
    admin.users.grantBadge.mockResolvedValue({ ok: true });
    admin.users.revokeBadge.mockResolvedValue({ ok: true });
    const { events, dialog } = await openAlice();
    await events.click(dialog.getByRole("button", { name: "授予共建者" }));
    const grant = await screen.findByRole("dialog", { name: "授予共建者徽章" });
    expect(grant).toHaveTextContent("「Alice」可以自己创建锦标赛的赛事");
    detailIs({ badges: [{ kind: "builder", serial: null }] });
    await events.click(within(grant).getByRole("button", { name: "授予" }));
    expect(admin.users.grantBadge).toHaveBeenCalledExactlyOnceWith({
      userId: "u-1",
      badge: "builder",
    });

    await events.click(await dialog.findByRole("button", { name: "收回共建者" }));
    const revoke = await screen.findByRole("dialog", { name: "收回共建者徽章" });
    expect(revoke).toHaveTextContent("已经建好的照常进行");
    await events.click(within(revoke).getByRole("button", { name: "收回" }));
    expect(admin.users.revokeBadge).toHaveBeenCalledExactlyOnceWith({
      userId: "u-1",
      badge: "builder",
    });
  });

  it("最近对局先列五局，其余点一下再看；点开一局看笔录", async () => {
    const { song } = ADMIN_GAME_RECORDS;
    detailIs({
      recentGames: Array.from({ length: 7 }, (_, index) => ({
        id: index ? `g-${index}` : song.id,
        game: "song" as const,
        roomId: `R${100 + index}`,
        roundCount: 3,
        startedAt: "2026-10-11T23:30:00.000Z",
        endedAt: "2026-10-12T00:00:00.000Z",
        players: [],
      })),
    });
    admin.games.get.mockResolvedValue(song);
    const { events, dialog } = await openAlice();
    expect(dialog.getAllByRole("button", { name: /^猜歌/ })).toHaveLength(5);
    await events.click(dialog.getByRole("button", { name: "再看 2 局" }));
    expect(dialog.getAllByRole("button", { name: /^猜歌/ })).toHaveLength(7);

    await events.click(dialog.getByRole("button", { name: /R100/ }));
    expect(await screen.findByRole("heading", { name: "名次" })).toBeInTheDocument();
    expect(admin.games.get).toHaveBeenCalledExactlyOnceWith({ id: song.id });
  });

  it("提过反馈的可以跳去只看这个人的反馈", async () => {
    detailIs({ feedbackCount: 3 });
    const { events, dialog } = await openAlice();
    await events.click(dialog.getByRole("button", { name: "提过 3 条反馈" }));
    expect(screen.getByLabelText("地址")).toHaveTextContent("?tab=feedback&status=all&user=u-1");
  });
});

describe("封禁与解封", () => {
  /** 打开封禁弹窗并写好原因。 */
  const openBan = async () => {
    admin.users.ban.mockResolvedValue({ ...alice, banned: true });
    const { events, dialog } = await openAlice();
    await events.click(dialog.getByRole("button", { name: "封禁" }));
    const form = within(await screen.findByRole("dialog", { name: "封禁用户" }));
    return { events, dialog, form, submit: form.getByRole("button", { name: "封禁" }) };
  };

  it("没写原因不能提交，写明什么时候自动解封", async () => {
    const { events, dialog, form, submit } = await openBan();
    expect(submit).toBeDisabled();
    expect(form.getByText(/自动解封$/)).toBeInTheDocument();
    await events.type(form.getByLabelText("封禁原因"), "刷屏");
    await events.click(submit);
    expect(admin.users.ban).toHaveBeenCalledWith({
      userId: "u-1",
      reason: "刷屏",
      expiresInHours: 24,
    });
    expect(await dialog.findByText("已封禁「Alice」。")).toBeInTheDocument();
  });

  it("永久封禁不带期限", async () => {
    const { events, form, submit } = await openBan();
    await events.type(form.getByLabelText("封禁原因"), "刷屏");
    await events.click(form.getByRole("radio", { name: "永久" }));
    expect(form.getByText("要管理员手动解封")).toBeInTheDocument();
    await events.click(submit);
    expect(admin.users.ban).toHaveBeenCalledWith({ userId: "u-1", reason: "刷屏" });
  });

  it("封禁中的写明期限与原因，可以直接解封", async () => {
    detailIs({ banned: true, banReason: "刷屏" });
    admin.users.unban.mockResolvedValue({ ...alice, banned: false });
    const { events, dialog } = await openAlice();
    expect(dialog.getByText("永久封禁")).toBeInTheDocument();
    expect(dialog.getByText("刷屏")).toBeInTheDocument();

    await events.click(dialog.getByRole("button", { name: "解封" }));
    expect(admin.users.unban).toHaveBeenCalledExactlyOnceWith({ userId: "u-1" });
    expect(await dialog.findByText("已解封「Alice」。")).toBeInTheDocument();
  });

  it("解封还在路上时不让关，也不让跳走：成没成都要看得到", async () => {
    detailIs({ banned: true, banReason: "刷屏", feedbackCount: 3 });
    const saving = deferred<never>();
    admin.users.unban.mockReturnValue(saving.promise);
    const { events, dialog } = await openAlice();
    await events.click(dialog.getByRole("button", { name: "解封" }));
    await events.keyboard("{Escape}");
    await events.click(dialog.getByRole("button", { name: "提过 3 条反馈" }));
    expect(screen.getByRole("dialog")).toHaveAttribute("data-state", "open");
    expect(screen.getByLabelText("地址")).not.toHaveTextContent("tab=feedback");
    await act(async () => saving.reject(new Error("断网")));
    expect(dialog.getByRole("alert")).toBeInTheDocument();
  });
});

describe("强制下线与管理员身份", () => {
  it.each([
    ["强制下线", "revokeSessions", { userId: "u-1" }, "「Alice」在所有设备上都下线了。"],
    ["设为管理员", "setRole", { userId: "u-1", role: "admin" }, "已把「Alice」设为管理员。"],
  ] as const)(
    "%s要先确认：未确认不发请求，取消不发请求，确认后只发一次并给出结果",
    async (label, method, args, success) => {
      admin.users[method].mockResolvedValue({ ok: true });
      const { events, dialog } = await openAlice();

      await events.click(dialog.getByRole("button", { name: label }));
      const confirm = await screen.findByRole("dialog", { name: label });
      // 确认框点名对象，写清后果。
      expect(confirm).toHaveTextContent("「Alice」");
      expect(admin.users[method]).not.toHaveBeenCalled();

      await events.click(within(confirm).getByRole("button", { name: "取消" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: label })).toBeNull());
      expect(admin.users[method]).not.toHaveBeenCalled();

      await events.click(dialog.getByRole("button", { name: label }));
      const again = await screen.findByRole("dialog", { name: label });
      await events.click(within(again).getByRole("button", { name: label }));
      expect(admin.users[method]).toHaveBeenCalledExactlyOnceWith(args);
      expect(await dialog.findByText(success)).toBeInTheDocument();
    }
  );

  it("确认后请求失败：原因留在确认框内，框不关闭，可以重试", async () => {
    admin.users.revokeSessions.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      ok: true,
    });
    const { events, dialog } = await openAlice();
    await events.click(dialog.getByRole("button", { name: "强制下线" }));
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
    const { events, dialog } = await openAlice();
    await events.click(dialog.getByRole("button", { name: "强制下线" }));
    const confirm = await screen.findByRole("dialog", { name: "强制下线" });
    const submit = within(confirm).getByRole("button", { name: "强制下线" });
    await events.click(submit);
    expect(submit).toBeDisabled();
    expect(within(confirm).getByRole("button", { name: "取消" })).toBeDisabled();
    await events.click(submit);
    expect(admin.users.revokeSessions).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true }));
  });

  it("主理人账号不摆服务端一定会拒绝的操作，写明为什么", async () => {
    detailIs({ role: "admin", badges: [{ kind: "owner", serial: null }] });
    const { dialog } = await openAlice();
    for (const name of ["强制下线", "取消管理员", "封禁"])
      expect(dialog.queryByRole("button", { name })).toBeNull();
    expect(dialog.getByText(/^主理人的账号，别人不能封禁/)).toBeInTheDocument();
  });

  it("自己的账号可以强制下线，不能封禁，也不能改管理员身份", async () => {
    signIn("admin", "u-1");
    detailIs({ role: "admin" });
    const { dialog } = await openAlice();
    expect(dialog.getByRole("button", { name: "强制下线" })).toBeEnabled();
    expect(dialog.queryByRole("button", { name: "取消管理员" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "封禁" })).toBeNull();
    expect(dialog.getByText(/^这是你自己的账号/)).toBeInTheDocument();
  });

  it("其它管理员可以强制下线与取消管理员，要封禁得先取消管理员", async () => {
    detailIs({ role: "admin" });
    const { dialog } = await openAlice();
    expect(dialog.getByRole("button", { name: "强制下线" })).toBeEnabled();
    expect(dialog.getByRole("button", { name: "取消管理员" })).toBeEnabled();
    expect(dialog.queryByRole("button", { name: "封禁" })).toBeNull();
    expect(dialog.getByText("要封禁管理员，得先取消管理员身份。")).toBeInTheDocument();
  });
});
