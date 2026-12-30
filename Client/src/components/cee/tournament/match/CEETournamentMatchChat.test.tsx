import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentChatMessage, CEETournamentMatchView } from "@bakagame/shared";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { chatThrow } from "@/lib/motion/Throw";
import { deferred } from "@/test/Deferred";
import { stubMatchMedia } from "@/test/MatchMedia";
import { STORY_PROFILE } from "@/stories/fixtures/Account";
import { matchScene, practiceMatchScene } from "@/stories/fixtures/CEETournament";
import { resetAccountStoreForTest, useAccountStore } from "@/stores/UseAccountStore";
import { CEETournamentMatchChat } from "./CEETournamentMatchChat";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
});

const withChat = (
  match: CEETournamentMatchView,
  channel: "team" | "all" | null,
  messages: CEETournamentChatMessage[] = []
): CEETournamentMatchView => ({
  ...match,
  chat: { channel, messages },
});

const practiceSeat = (seatSessionId: string, channel: "all" | "team" = "team") =>
  practiceMatchScene("player", {
    manage: false,
    patch: { chat: { channel, messages: [], seatSessionId } },
  });

describe("CEETournamentMatchChat", () => {
  it("旧端没有下发聊天时不挂载面板，拿到新快照后正常显示", () => {
    const legacy = matchScene("player");
    Reflect.deleteProperty(legacy, "chat");
    const { rerender } = render(<CEETournamentMatchChat match={legacy} />);
    expect(screen.queryByRole("region", { name: "对局聊天" })).toBeNull();
    rerender(<CEETournamentMatchChat match={withChat(legacy, "team")} />);
    expect(screen.getByRole("textbox", { name: "对局聊天消息" })).toBeEnabled();
  });

  it.each(["all", "team"] as const)("练习房选手按本次入座编号发送 %s 消息", (channel) => {
    const match = practiceSeat("session-a", channel);
    render(<CEETournamentMatchChat match={match} />);
    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    fireEvent.change(input, { target: { value: "我来了" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(send).toHaveBeenCalledWith("cee.tournament.chat", {
      matchId: match.id,
      channel,
      seatSessionId: "session-a",
      text: "我来了",
    });
  });

  it("同场同席重开或换座时隔离旧草稿与迟到的拒绝，换频道仍保留本次草稿", async () => {
    const pending = deferred();
    send.mockReturnValueOnce(pending.promise);
    const { rerender } = render(<CEETournamentMatchChat match={practiceSeat("seat-a")} />);
    const input = () => screen.getByRole("textbox", { name: "对局聊天消息" });
    fireEvent.change(input(), { target: { value: "原队战术" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    fireEvent.change(input(), { target: { value: "另一个旧草稿" } });
    rerender(<CEETournamentMatchChat match={practiceSeat("seat-b")} />);
    expect(input()).toHaveValue("");
    await act(async () => pending.reject({ code: "INVALID_PHASE", message: "已经重开" }));
    expect(input()).toHaveValue("");
    fireEvent.change(input(), { target: { value: "新队草稿" } });
    rerender(<CEETournamentMatchChat match={practiceSeat("seat-b", "all")} />);
    expect(input()).toHaveValue("新队草稿");
    expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeDisabled();
    const next = { ...practiceSeat("seat-c"), seatId: "other-seat" };
    rerender(<CEETournamentMatchChat match={next} />);
    expect(input()).toHaveValue("");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("折叠时以账号回显判断未读，前一位同席玩家的发言不算本人", () => {
    const match = practiceSeat("seat-b", "all");
    const { rerender } = render(<CEETournamentMatchChat match={match} />);
    fireEvent.click(screen.getByRole("button", { name: /^对局聊天/ }));
    const message: CEETournamentChatMessage = {
      id: "first",
      createdAt: 1,
      channel: "all",
      memberId: match.seatId!,
      mine: false,
      label: "上一位选手",
      role: "player",
      entrantId: null,
      text: "我来了",
    };
    const update = (messages: CEETournamentChatMessage[]) =>
      rerender(<CEETournamentMatchChat match={{ ...match, chat: { ...match.chat, messages } }} />);
    update([message]);
    expect(screen.getByLabelText("1 条未读消息")).toBeInTheDocument();
    update([message, { ...message, id: "second", memberId: "old-seat", mine: true }]);
    expect(screen.getByLabelText("1 条未读消息")).toBeInTheDocument();
  });

  it("答题中选手发送携带 channel=team 并明确提示队内范围", async () => {
    const match = withChat(matchScene("player"), "team");
    render(<CEETournamentMatchChat match={match} />);

    expect(screen.getByText("队内")).toBeInTheDocument();
    expect(screen.getAllByText("仅队友、当场裁判与导播可见").length).toBeGreaterThanOrEqual(1);

    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "试试凉宫{Enter}");
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("cee.tournament.chat", {
        matchId: match.id,
        channel: "team",
        text: "试试凉宫",
      })
    );
  });

  it("队聊草稿在阶段切到全场时暂停发送，防止误发全场", async () => {
    const player = matchScene("player");
    const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);

    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "我方保密战术");

    rerender(<CEETournamentMatchChat match={withChat(player, "all")} />);
    expect(
      await screen.findByText(/当前已切为全场可见，刚写的队聊草稿已暂停发送/)
    ).toBeInTheDocument();
    const sendBtn = screen.getByRole("button", { name: "发送对局聊天" });
    expect(sendBtn).toBeDisabled();

    await userEvent.type(input, "{Enter}");
    expect(send).not.toHaveBeenCalled();

    // 显式确认后才允许按全场发出。
    await userEvent.click(screen.getByRole("button", { name: "确认改为全场" }));
    expect(sendBtn).toBeEnabled();
    await userEvent.click(sendBtn);
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("cee.tournament.chat", {
        matchId: player.id,
        channel: "all",
        text: "我方保密战术",
      })
    );
  });

  it.each(["确认改为全场", "清空草稿"])("已退场的「%s」不能处理回到队内后新写的草稿", (name) => {
    const player = matchScene("player");
    const view = (channel: "team" | "all") => (
      <CEETournamentMatchChat match={withChat(player, channel)} />
    );
    const { rerender } = render(view("team"));
    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    fireEvent.change(input, { target: { value: "上一题" } });
    rerender(view("all"));
    const oldAction = screen.getByRole("button", { name });
    rerender(view("team"));
    fireEvent.change(input, { target: { value: "下一题队内战术" } });
    // 折叠动画还保留上一帧的按钮，模拟它在收起期间收到点击。
    fireEvent.click(oldAction);
    expect(input).toHaveValue("下一题队内战术");
    expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeEnabled();
    rerender(view("all"));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeDisabled();
  });

  it("收起整个聊天面板后立即停止输入和发送，不等退场动画结束", () => {
    const player = matchScene("player");
    render(<CEETournamentMatchChat match={withChat(player, "team")} />);
    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    fireEvent.change(input, { target: { value: "待发送的队内战术" } });
    const button = screen.getByRole("button", { name: "发送对局聊天" });
    fireEvent.click(screen.getByRole("button", { name: /对局聊天.*队内/ }));
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(button);
    expect(send).not.toHaveBeenCalled();
    expect(input).toBeDisabled();
    expect(button).toBeDisabled();
  });

  it("清空草稿可解除频道守卫警告", async () => {
    const player = matchScene("player");
    const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);

    await userEvent.type(screen.getByRole("textbox", { name: "对局聊天消息" }), "草稿内容");
    rerender(<CEETournamentMatchChat match={withChat(player, "all")} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "清空草稿" }));
    expect(screen.getByRole("textbox", { name: "对局聊天消息" })).toHaveValue("");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it.each(["INVALID_PHASE", "RATE_LIMITED", "TIMEOUT"])(
    "切到全场后才收到 %s，收回的队聊仍等待确认",
    async (code) => {
      const pending = deferred();
      send.mockReturnValueOnce(pending.promise);
      const player = matchScene("player");
      const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);
      const input = screen.getByRole("textbox", { name: "对局聊天消息" });
      await userEvent.type(input, "临门一脚{Enter}");
      rerender(<CEETournamentMatchChat match={withChat(player, "all")} />);
      pending.reject({ code, message: "请稍后再试" });
      await waitFor(() => expect(input).toHaveValue("临门一脚"), { timeout: 2000 });
      expect(await screen.findByText(/刚写的队聊草稿已暂停发送/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeDisabled();
      await userEvent.type(input, "{Enter}");
      expect(send).toHaveBeenCalledTimes(1);
    }
  );

  it("未收到回执时先收回原频道，迟到的成功不能抹掉后来写的同文草稿", async () => {
    const pending = deferred();
    send.mockReturnValueOnce(pending.promise);
    const player = matchScene("player");
    const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);
    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    fireEvent.change(input, { target: { value: "照原计划" } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.keyDown(input, { key: "Enter" });
      rerender(<CEETournamentMatchChat match={withChat(player, "all")} />);
      await act(() => vi.advanceTimersByTimeAsync(chatThrow.waitMs + 1));
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(input).toHaveValue("照原计划"), { timeout: 2000 });
    expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, "照原计划");
    await act(async () => pending.resolve());
    expect(input).toHaveValue("照原计划");
    expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeEnabled();
  });

  it("较早的队聊失败不覆盖新草稿，同文重写和换场都不继承旧回执", async () => {
    const first = deferred();
    const second = deferred();
    send.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const player = matchScene("player");
    const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);
    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "甲{Enter}乙{Enter}");
    rerender(<CEETournamentMatchChat match={withChat(player, "all")} />);
    await userEvent.type(input, "新草稿");
    await act(async () => first.reject({ code: "INVALID_PHASE", message: "频道改变" }));
    expect(input).toHaveValue("新草稿");
    await userEvent.clear(input);
    await userEvent.type(input, "甲");
    expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeEnabled();
    const other = { ...player, id: "another" };
    rerender(<CEETournamentMatchChat match={withChat(other, "all")} />);
    await act(async () => second.reject({ code: "INVALID_PHASE", message: "已换场" }));
    expect(screen.getByRole("textbox", { name: "对局聊天消息" })).toHaveValue("");
  });

  it("裁判视角展示工作人员徽标与队聊所属队名，且发言为全场", async () => {
    const match = matchScene("referee");
    const team = match.entrants[0]!;
    const messages: CEETournamentChatMessage[] = [
      {
        id: "m1",
        createdAt: Date.now() - 60_000,
        channel: "team",
        memberId: "p1",
        label: "雾切",
        role: "player",
        entrantId: team.id,
        text: "这一题我来",
      },
      {
        id: "m2",
        createdAt: Date.now(),
        channel: "all",
        memberId: "r1",
        label: "小岚",
        role: "referee",
        entrantId: null,
        text: "准备开下一题",
      },
    ];
    render(<CEETournamentMatchChat match={withChat(match, "all", messages)} />);

    expect(screen.getByText(`队内 · ${team.name}`)).toBeInTheDocument();
    expect(screen.getByText("裁判")).toBeInTheDocument();
    expect(screen.getAllByText("裁判与导播发言全场可见").length).toBeGreaterThanOrEqual(1);

    await userEvent.type(screen.getByRole("textbox", { name: "对局聊天消息" }), "收到{Enter}");
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("cee.tournament.chat", {
        matchId: match.id,
        channel: "all",
        text: "收到",
      })
    );
  });

  it("练习房同样支持聊天发送", async () => {
    const practice = withChat(practiceMatchScene("referee", { manage: true }), "all");
    render(<CEETournamentMatchChat match={practice} />);

    await userEvent.type(screen.getByRole("textbox", { name: "对局聊天消息" }), "练习测试{Enter}");
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("cee.tournament.chat", {
        matchId: practice.id,
        channel: "all",
        text: "练习测试",
      })
    );
  });

  it("观众只读展示公开消息，不渲染输入框与发送按钮", () => {
    const viewer = withChat(matchScene("live"), null, [
      {
        id: "m1",
        createdAt: Date.now(),
        channel: "all",
        memberId: "r1",
        label: "小岚",
        role: "referee",
        entrantId: null,
        text: "比赛即将开始",
      },
    ]);
    render(<CEETournamentMatchChat match={viewer} />);

    expect(screen.getByText("比赛即将开始")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "对局聊天消息" })).toBeNull();
    expect(screen.queryByRole("button", { name: "发送对局聊天" })).toBeNull();
    expect(screen.getByText("只读")).toBeInTheDocument();
  });

  it("折叠期间保留草稿并累计他人未读消息，重新展开后未读清零", async () => {
    const player = matchScene("player");
    const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);

    const input = screen.getByRole("textbox", { name: "对局聊天消息" });
    await userEvent.type(input, "暂存的队聊草稿");

    const toggle = screen.getByRole("button", { name: /^对局聊天/ });
    await userEvent.click(toggle);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "对局聊天消息" })).toBeNull());

    const incoming: CEETournamentChatMessage = {
      id: "m-unread-1",
      createdAt: Date.now(),
      channel: "team",
      memberId: "teammate-2",
      label: "队友乙",
      role: "player",
      entrantId: player.entrants[0]!.id,
      text: "快看看线索",
    };
    rerender(<CEETournamentMatchChat match={withChat(player, "team", [incoming])} />);

    expect(await screen.findByLabelText("1 条未读消息")).toBeInTheDocument();
    expect(screen.getByText("队友乙：快看看线索")).toBeInTheDocument();

    await userEvent.click(toggle);
    expect(await screen.findByRole("textbox", { name: "对局聊天消息" })).toHaveValue(
      "暂存的队聊草稿"
    );
    await waitFor(() => expect(screen.queryByLabelText("1 条未读消息")).toBeNull());
  });

  it("减弱动效下遇 INVALID_PHASE 仍立即收回草稿并支持折叠与未读提示", async () => {
    stubMatchMedia(true);
    try {
      send.mockImplementationOnce(() =>
        rejectedProtocol({ code: "INVALID_PHASE", message: "聊天范围已经改变" })
      );
      const player = matchScene("player");
      const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);

      const input = screen.getByRole("textbox", { name: "对局聊天消息" });
      await userEvent.type(input, "减弱动效收回测试{Enter}");
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));

      rerender(<CEETournamentMatchChat match={withChat(player, "all")} />);
      await waitFor(() => expect(input).toHaveValue("减弱动效收回测试"));
      expect(await screen.findByText(/刚写的队聊草稿已暂停发送/)).toBeInTheDocument();

      const toggle = screen.getByRole("button", { name: /^对局聊天/ });
      await userEvent.click(toggle);
      await waitFor(() =>
        expect(screen.queryByRole("textbox", { name: "对局聊天消息" })).toBeNull()
      );

      rerender(
        <CEETournamentMatchChat
          match={withChat(player, "all", [
            {
              id: "reduced-unread",
              createdAt: Date.now(),
              channel: "all",
              memberId: "r1",
              label: "小岚",
              role: "referee",
              entrantId: null,
              text: "已进入结算",
            },
          ])}
        />
      );
      expect(await screen.findByLabelText("1 条未读消息")).toBeInTheDocument();
      await userEvent.click(toggle);
      expect(await screen.findByRole("textbox", { name: "对局聊天消息" })).toHaveValue(
        "减弱动效收回测试"
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("换账号时即使无空快照也立即隔离旧草稿与在途拒绝", async () => {
    const pending = deferred();
    send.mockReturnValueOnce(pending.promise);
    try {
      act(() =>
        useAccountStore.setState({ status: "signedIn", profile: { ...STORY_PROFILE, id: "acc-1" } })
      );
      const match = withChat(matchScene("referee"), "all");
      render(<CEETournamentMatchChat match={match} />);
      const input = () => screen.getByRole("textbox", { name: "对局聊天消息" });
      fireEvent.change(input(), { target: { value: "旧账号发言" } });
      fireEvent.keyDown(input(), { key: "Enter" });
      fireEvent.change(input(), { target: { value: "旧账号未发草稿" } });

      act(() =>
        useAccountStore.setState({ status: "signedIn", profile: { ...STORY_PROFILE, id: "acc-2" } })
      );
      expect(input()).toHaveValue("");

      await act(async () => pending.reject({ code: "INVALID_PHASE", message: "旧账号被拒" }));
      expect(input()).toHaveValue("");
    } finally {
      resetAccountStoreForTest();
    }
  });

  it("防误发提示条采用窄屏上下堆叠与等宽双按钮布局，减弱动效下可正常确认或清空", async () => {
    stubMatchMedia(true);
    try {
      const player = matchScene("player");
      const { rerender } = render(<CEETournamentMatchChat match={withChat(player, "team")} />);
      fireEvent.change(screen.getByRole("textbox", { name: "对局聊天消息" }), {
        target: { value: "队内报点草稿" },
      });
      rerender(<CEETournamentMatchChat match={withChat(player, "all")} />);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveClass("flex-col", "sm:flex-row", "border-l-2");
      expect(screen.getByRole("button", { name: "清空草稿" }).parentElement).toHaveClass(
        "grid",
        "grid-cols-2",
        "sm:flex"
      );

      await userEvent.click(screen.getByRole("button", { name: "确认改为全场" }));
      expect(screen.getByRole("button", { name: "发送对局聊天" })).toBeEnabled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
