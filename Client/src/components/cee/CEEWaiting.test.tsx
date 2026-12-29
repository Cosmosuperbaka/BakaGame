import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDefaultCEESettings } from "@bakagame/shared/values";
import { useCEEStore } from "@/stores/UseCEEStore";
import { ceeWsClient } from "@/lib/CEEWs";
import { ceePrivateState, ceeSnapshot } from "@/stories/fixtures/CEE";
import { CEEWaiting, restoreCEESettings } from "./CEEWaiting";

const initialStoreState = useCEEStore.getState();

describe("restoreCEESettings", () => {
  afterEach(() => {
    useCEEStore.setState(initialStoreState, true);
  });

  it("不使用目录时只发送玩法设置，并强制关闭同步模式", async () => {
    const sendCommand = vi.fn().mockResolvedValue({});
    useCEEStore.setState({ sendCommand });
    const settings = { ...createDefaultCEESettings(2020), syncMode: true };

    await restoreCEESettings({ settings });

    expect(sendCommand).toHaveBeenCalledExactlyOnceWith("cee.room.settings", {
      settings: { ...settings, syncMode: false },
    });
  });

  it("MCP 开关沿用当前房间值，不被玩法记忆重置", async () => {
    const sendCommand = vi.fn().mockResolvedValue({});
    useCEEStore.setState({
      sendCommand,
      snapshot: { settings: { allowAgents: true } } as never,
    });
    const settings = createDefaultCEESettings(2020);

    await restoreCEESettings({ settings });

    expect(sendCommand).toHaveBeenCalledExactlyOnceWith("cee.room.settings", {
      settings: { ...settings, allowAgents: true },
    });
  });

  it("比赛线索沿用当前房间值：记忆里的不带进新房，本房已开的不被清掉", async () => {
    const sendCommand = vi.fn().mockResolvedValue({});
    const remembered = { gender: true, year: false, rating: true, popularity: false };
    const current = { gender: false, year: true, rating: false, popularity: true };
    const settings = createDefaultCEESettings(2020);
    useCEEStore.setState({ sendCommand, snapshot: { settings } as never });
    await restoreCEESettings({ settings: { ...settings, competitionClues: remembered } });
    // 严格比较：没开的房间连这个键都不能有，更新期间的旧服务端会把带着它的整份设置退回。
    expect(sendCommand.mock.lastCall).toStrictEqual(["cee.room.settings", { settings }]);

    useCEEStore.setState({ snapshot: { settings: { competitionClues: current } } as never });
    await restoreCEESettings({ settings: { ...settings, competitionClues: remembered } });
    expect(sendCommand).toHaveBeenLastCalledWith("cee.room.settings", {
      settings: { ...settings, competitionClues: current },
    });
  });

  it("使用目录时先同步目录再保存设置", async () => {
    const sendCommand = vi.fn().mockResolvedValue({});
    useCEEStore.setState({ sendCommand });
    const settings = { ...createDefaultCEESettings(2020), useIndex: true, indexId: 42 };

    await restoreCEESettings({ settings });

    expect(sendCommand.mock.calls.map(([type]) => type)).toEqual([
      "cee.directory.import",
      "cee.room.settings",
    ]);
    expect(sendCommand).toHaveBeenCalledWith("cee.directory.import", { indexId: 42 });
    expect(sendCommand).toHaveBeenCalledWith("cee.room.settings", { settings });
  });

  it("目录同步失败时整体放弃，不再保存可能抽不出题的设置", async () => {
    const sendCommand = vi.fn().mockRejectedValue(new Error("目录同步失败"));
    useCEEStore.setState({ sendCommand });
    const settings = { ...createDefaultCEESettings(2020), useIndex: true, indexId: 42 };

    await expect(restoreCEESettings({ settings })).rejects.toThrow("目录同步失败");
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });
});

describe("等待页的房间设置草稿", () => {
  const player = (id: string) => ({
    id,
    name: id,
    online: true,
    ready: false,
    team: null,
    membership: "active" as const,
    score: 0,
    status: "waiting" as const,
    attempts: 0,
    marks: "",
    syncCompleted: false,
  });
  const room = (name: string, hostPlayerId: string) => {
    const snapshot = ceeSnapshot({
      name,
      hostPlayerId,
      players: [player("old-host"), player("me")],
    });
    useCEEStore.setState({
      source: "native",
      roomId: snapshot.roomId,
      sessionToken: "t",
      snapshot,
    });
    return snapshot;
  };
  const me = ceePrivateState({ playerId: "me" });

  afterEach(() => {
    vi.useRealTimers();
  });

  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it("房主改房名：防抖 400 毫秒到点才发保存", async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
    fireEvent.click(screen.getByText("房间设置", { exact: true }));
    fireEvent.change(screen.getByRole("textbox", { name: "房间名称" }), {
      target: { value: "新房名" },
    });

    await advance(399);
    expect(send).not.toHaveBeenCalled();
    await advance(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "cee.room.update",
      expect.objectContaining({ name: "新房名" }),
      expect.any(Object)
    );
  });

  it("房主连续改房名：防抖窗口内只发最后一次草稿", async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
    fireEvent.click(screen.getByText("房间设置", { exact: true }));
    const name = screen.getByRole("textbox", { name: "房间名称" });
    fireEvent.change(name, { target: { value: "第一个名字" } });
    await advance(200);
    fireEvent.change(name, { target: { value: "最后的名字" } });
    await advance(400);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "cee.room.update",
      expect.objectContaining({ name: "最后的名字" }),
      expect.any(Object)
    );
  });

  it("房间设置保存被拒：面板里显示服务端给的原因", async () => {
    vi.useFakeTimers();
    vi.spyOn(ceeWsClient, "send").mockRejectedValue({ code: "BAD", message: "房名不合法" });
    render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
    fireEvent.click(screen.getByText("房间设置", { exact: true }));
    fireEvent.change(screen.getByRole("textbox", { name: "房间名称" }), {
      target: { value: "新房名" },
    });
    await advance(400);

    expect(screen.getByRole("alert")).toHaveTextContent("房名不合法");
  });

  it("非房主只读：防抖到点也不发房间设置", async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    render(<CEEWaiting snapshot={room("房名", "old-host")} privateState={me} />);
    await advance(1_000);

    expect(send).not.toHaveBeenCalled();
  });

  it("成为房主后显示服务端当前房名，保存不会把进房时的旧房名写回去", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const view = render(
      <CEEWaiting snapshot={room("进房时的房名", "old-host")} privateState={me} />
    );
    // 原房主改了房名，随后把房主移交给我。
    view.rerender(<CEEWaiting snapshot={room("改过的房名", "old-host")} privateState={me} />);
    view.rerender(<CEEWaiting snapshot={room("改过的房名", "me")} privateState={me} />);

    await user.click(screen.getByText("房间设置", { exact: true }));
    expect(screen.getByRole("textbox", { name: "房间名称" })).toHaveValue("改过的房名");
    await user.click(screen.getByRole("switch", { name: "允许旁观" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.update",
        expect.objectContaining({ name: "改过的房名", allowSpectators: false }),
        expect.any(Object)
      )
    );
  });

  it("成为房主时不会立刻把服务端原值再写一遍", async () => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const view = render(
      <CEEWaiting snapshot={room("进房时的房名", "old-host")} privateState={me} />
    );
    view.rerender(<CEEWaiting snapshot={room("改过的房名", "me")} privateState={me} />);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(send).not.toHaveBeenCalled();
  });

  it("防抖期间对局已开始或已换房，卸载冲刷不会发送房间设置", async () => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    for (const leave of ["started", "switched"] as const) {
      const user = userEvent.setup();
      const view = render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
      await user.click(screen.getByText("房间设置", { exact: true }));
      await user.click(screen.getByRole("switch", { name: "允许旁观" }));
      if (leave === "started") {
        useCEEStore.setState({ snapshot: ceeSnapshot({ name: "房名", phase: "guessing" }) });
      } else {
        useCEEStore.setState({ snapshot: ceeSnapshot({ name: "房名", roomId: "5678" }) });
      }
      view.unmount();
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(send).not.toHaveBeenCalled();
  });

  it("仍在同一房间的等待阶段时，卸载会冲刷房间设置", async () => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const user = userEvent.setup();
    const view = render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
    await user.click(screen.getByText("房间设置", { exact: true }));
    await user.click(screen.getByRole("switch", { name: "允许旁观" }));
    view.unmount();
    expect(send).toHaveBeenCalledWith(
      "cee.room.update",
      expect.objectContaining({ allowSpectators: false }),
      expect.any(Object)
    );
  });

  it("房主打开旁观可见答案：整份设置发给服务端，只改这一项，并记入下次建房的记忆", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
    await user.click(screen.getByText("房间设置", { exact: true }));
    const toggle = screen.getByRole("switch", { name: "旁观者可见答案" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.settings",
        {
          settings: {
            ...useCEEStore.getState().snapshot!.settings,
            spectatorsSeeAnswers: true,
          },
        },
        expect.any(Object)
      )
    );
    expect(JSON.parse(window.localStorage.getItem("bakagame:room-settings:cee")!)).toMatchObject({
      settings: { spectatorsSeeAnswers: true, allowAgents: false },
    });
  });

  it("没有记忆时以当前设置起一份，但只属于这间房的比赛线索不写进去", async () => {
    const user = userEvent.setup();
    vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const snapshot = room("房名", "me");
    snapshot.settings = {
      ...snapshot.settings,
      competitionClues: { gender: true, year: true, rating: true, popularity: true },
    };
    useCEEStore.setState({ snapshot });
    render(<CEEWaiting snapshot={snapshot} privateState={me} />);
    await user.click(screen.getByText("房间设置", { exact: true }));
    await user.click(screen.getByRole("switch", { name: "旁观者可见答案" }));
    const memory = () => window.localStorage.getItem("bakagame:room-settings:cee");
    await waitFor(() =>
      expect(JSON.parse(memory() ?? "null")).toMatchObject({
        settings: { spectatorsSeeAnswers: true },
      })
    );
    expect(memory()).not.toContain("competitionClues");
  });

  it("非房主只读：不出开关，按快照显示取值；旧房间缺这个字段按关闭显示", async () => {
    const user = userEvent.setup();
    const snapshot = room("房名", "old-host");
    delete (snapshot.settings as { spectatorsSeeAnswers?: boolean }).spectatorsSeeAnswers;
    render(<CEEWaiting snapshot={snapshot} privateState={me} />);
    expect(screen.getByText("旁观隐藏答案")).toBeInTheDocument();
    await user.click(screen.getByText("房间设置", { exact: true }));
    expect(screen.queryByRole("switch", { name: "旁观者可见答案" })).not.toBeInTheDocument();
    expect(screen.getByText("旁观者可见答案")).toBeInTheDocument();
  });

  it("反作弊房：这一项锁定为开启并说明由旁观审批把关，房主也改不了", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const snapshot = room("房名", "me");
    snapshot.bakaAntiCheat = true;
    snapshot.settings = { ...snapshot.settings, bakaAntiCheat: true, spectatorsSeeAnswers: false };
    render(<CEEWaiting snapshot={snapshot} privateState={me} />);
    // 服务端在反作弊房里不看房间开关：批准过的旁观者局中可见。界面不能照着开关的取值说「隐藏」。
    expect(screen.getByText("旁观经批准可见答案")).toBeInTheDocument();
    expect(screen.queryByText("旁观隐藏答案")).not.toBeInTheDocument();
    await user.click(screen.getByText("房间设置", { exact: true }));
    const toggle = screen.getByRole("switch", { name: "旁观者可见答案" });
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(/旁观审批把关/);
    await user.click(toggle);
    expect(send).not.toHaveBeenCalledWith(
      "cee.room.settings",
      expect.anything(),
      expect.anything()
    );
  });

  it("原版房只有房主一人时即使服务端放行也禁止开局并提示原因", () => {
    const snapshot = ceeSnapshot({
      source: "original",
      hostPlayerId: "me",
      players: [player("me")],
    });
    useCEEStore.setState({
      source: "original",
      roomId: snapshot.roomId,
      sessionToken: "t",
      snapshot,
    });
    render(
      <CEEWaiting
        snapshot={snapshot}
        privateState={ceePrivateState({ playerId: "me", canStart: true })}
      />
    );
    expect(screen.getByRole("button", { name: "等待玩家加入" })).toBeDisabled();
    expect(screen.getByText("原版兼容房至少需要 2 名在线玩家才能开局")).toBeInTheDocument();
  });

  it("原版房没有这个设置：不显示该行", async () => {
    const user = userEvent.setup();
    const snapshot = ceeSnapshot({
      source: "original",
      hostPlayerId: "me",
      players: [player("me")],
    });
    useCEEStore.setState({
      source: "original",
      roomId: snapshot.roomId,
      sessionToken: "t",
      snapshot,
    });
    render(<CEEWaiting snapshot={snapshot} privateState={me} />);
    await user.click(screen.getByText("房间设置", { exact: true }));
    expect(screen.queryByText("旁观者可见答案")).not.toBeInTheDocument();
  });

  it("房主开 MCP 接入：走房间设置命令，整份设置只改这一项", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const snapshot = room("房名", "me");
    render(<CEEWaiting snapshot={snapshot} privateState={me} />);
    await user.click(screen.getByText("MCP 设置", { exact: true }));
    await user.click(screen.getByRole("switch", { name: "允许 MCP 接入" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.settings",
        { settings: { ...snapshot.settings, allowAgents: true } },
        expect.any(Object)
      )
    );
  });

  it("MCP 接入保存失败：原样显示服务端文案，开关解锁后可重试", async () => {
    const user = userEvent.setup();
    const send = vi
      .spyOn(ceeWsClient, "send")
      .mockRejectedValueOnce({ code: "NOT_HOST", message: "只有房主可以这样做" })
      .mockResolvedValue({});
    render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
    await user.click(screen.getByText("MCP 设置", { exact: true }));
    const toggle = screen.getByRole("switch", { name: "允许 MCP 接入" });
    await user.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent("只有房主可以这样做");
    expect(toggle).toBeEnabled();
    await user.click(toggle);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it("非房主只看到 MCP 开关的说明，没有可点的开关", async () => {
    const user = userEvent.setup();
    render(<CEEWaiting snapshot={room("房名", "old-host")} privateState={me} />);
    await user.click(screen.getByText("MCP 设置", { exact: true }));
    expect(screen.getByText("房主尚未开启 MCP 接入。")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "允许 MCP 接入" })).not.toBeInTheDocument();
  });

  it("玩法设置的自动保存保留房间里当前的旁观可见答案，不被旧草稿改回去", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const view = render(<CEEWaiting snapshot={room("房名", "me")} privateState={me} />);
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    await user.click(screen.getByRole("switch", { name: "血战模式" }));
    // 草稿还没保存时，房间里的开关被打开了（本人在房间设置里点的，或另一端同步来的）。
    const live = room("房名", "me");
    live.settings = { ...live.settings, spectatorsSeeAnswers: true };
    useCEEStore.setState({ snapshot: live });
    view.rerender(<CEEWaiting snapshot={live} privateState={me} />);
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.settings",
        { settings: expect.objectContaining({ nonstopMode: true, spectatorsSeeAnswers: true }) },
        expect.any(Object)
      )
    );
  });
});
