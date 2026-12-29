import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CEE_SETTING_BOUNDS,
  SUBJECT_YEAR_BOUNDS,
  createDefaultCEESettings,
} from "@bakagame/shared/values";
import type { CEESettings, CEESource } from "@bakagame/shared";
import { ceeWsClient } from "@/lib/CEEWs";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEE_NATIVE_ROOM_ID, ceeSnapshot } from "@/stories/fixtures/CEE";
import { CEEGameSettings } from "./CEEGameSettings";

const base = (changes: Partial<CEESettings> = {}): CEESettings => ({
  ...createDefaultCEESettings(2026),
  ...changes,
});
const CEE_MEMORY_KEY = "bakagame:room-settings:cee";
/** 把本机视作已在该房间里：保存边界读的是 Store 里的当前快照。 */
const inRoom = (
  settings: CEESettings,
  patch: { roomId?: string; phase?: "waiting" | "guessing" } = {}
) => {
  const roomId = patch.roomId ?? CEE_NATIVE_ROOM_ID;
  useCEEStore.setState({
    source: "native",
    roomId,
    sessionToken: "token",
    snapshot: ceeSnapshot({ roomId, settings, phase: patch.phase ?? "waiting" }),
  });
};
const panel = (
  settings: CEESettings,
  props: { waiting?: boolean; readOnly?: boolean; source?: CEESource } = {}
) => (
  <CEEGameSettings
    roomId={CEE_NATIVE_ROOM_ID}
    settings={settings}
    source={props.source ?? "native"}
    waiting={props.waiting ?? true}
    readOnly={props.readOnly ?? false}
  />
);

afterEach(() => {
  vi.useRealTimers();
  useCEEStore.getState().resetRoom();
  vi.restoreAllMocks();
  window.localStorage.removeItem(CEE_MEMORY_KEY);
});

describe("CEE 设置草稿与服务端同步", () => {
  it("成为房主后面板显示服务端当前值，保存不会把挂载时的旧值写回去", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const mounted = base();
    // 我作为非房主进房时的设置；之后原房主改了「血战模式」再把房主移交给我。
    inRoom(mounted);
    const view = render(panel(mounted, { readOnly: true }));
    const current = base({ nonstopMode: true });
    inRoom(current);
    view.rerender(panel(current, { readOnly: true }));
    view.rerender(panel(current, { readOnly: false }));

    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    expect(screen.getByRole("switch", { name: "血战模式" })).toBeChecked();
    await user.click(screen.getByRole("switch", { name: "角色全局 BP" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.settings",
        {
          settings: expect.objectContaining({
            nonstopMode: true,
            globalPick: true,
            syncMode: false,
          }),
        },
        expect.any(Object)
      )
    );
  });

  it("成为房主时不会立刻把服务端原值再写一遍", async () => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    inRoom(base());
    const view = render(panel(base(), { readOnly: true }));
    const current = base({ maxAttempts: 7 });
    inRoom(current);
    view.rerender(panel(current, { readOnly: false }));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(send).not.toHaveBeenCalled();
  });

  it("成为房主时草稿与服务端现值相同：没有提交任何东西，也不往下次建房的记忆里写", async () => {
    vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    window.localStorage.removeItem(CEE_MEMORY_KEY);
    inRoom(base());
    const view = render(panel(base(), { readOnly: true }));
    const current = base({ maxAttempts: 7 });
    inRoom(current);
    view.rerender(panel(current, { readOnly: false }));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(window.localStorage.getItem(CEE_MEMORY_KEY)).toBeNull();
  });

  it("房主没有未保存修改时，服务端设置变化会同步进草稿", async () => {
    const user = userEvent.setup();
    inRoom(base());
    const view = render(panel(base()));
    const next = base({ nonstopMode: true });
    inRoom(next);
    view.rerender(panel(next));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    expect(screen.getByRole("switch", { name: "血战模式" })).toBeChecked();
  });

  it("房主有未保存修改时，服务端设置变化不会冲掉它", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    inRoom(base());
    // waiting=false：改动只留在草稿里，不触发保存，便于观察草稿本身。
    const view = render(panel(base(), { waiting: false }));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    await user.click(screen.getByRole("switch", { name: "角色全局 BP" }));
    const next = base({ nonstopMode: true });
    inRoom(next, { phase: "guessing" });
    view.rerender(panel(next, { waiting: false }));
    expect(screen.getByRole("switch", { name: "角色全局 BP" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "血战模式" })).not.toBeChecked();
    expect(send).not.toHaveBeenCalled();
  });

  it("成为房主后，目录已同步的判断跟随服务端当前设置，不挡住保存", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    inRoom(base());
    const view = render(panel(base(), { readOnly: true }));
    const current = base({ useIndex: true, indexId: 42 });
    inRoom(current);
    view.rerender(panel(current, { readOnly: false }));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    await user.click(screen.getByRole("switch", { name: "血战模式" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.settings",
        {
          settings: expect.objectContaining({
            useIndex: true,
            indexId: 42,
            nonstopMode: true,
            syncMode: false,
          }),
        },
        expect.any(Object)
      )
    );
  });
});

describe("CEE 设置自动保存的防抖与失败", () => {
  /** 展开猜测设置并点一个开关，草稿进入防抖窗口。 */
  const edit = (label: string) => {
    fireEvent.click(screen.getByRole("button", { name: /猜测设置/ }));
    fireEvent.click(screen.getByRole("switch", { name: label }));
  };
  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it("同步模式开关临时禁用，且导入含 syncMode: true 的文件时强制关闭", async () => {
    const user = userEvent.setup();
    let sent: CEESettings | undefined;
    vi.spyOn(ceeWsClient, "send").mockImplementation(async (_type, payload) => {
      sent = (payload as { settings: CEESettings }).settings;
      inRoom(sent);
      return {} as never;
    });
    inRoom(base({ syncMode: true }));
    render(panel(base({ syncMode: true })));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    const syncSwitch = screen.getByRole("switch", { name: "同步模式" });
    expect(syncSwitch).toBeDisabled();
    expect(syncSwitch).not.toBeChecked();
    expect(syncSwitch).toHaveAccessibleDescription(/暂时禁用/);

    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    await import("@bakagame/shared");
    const file = new File(
      [JSON.stringify(base({ maxAttempts: 8, syncMode: true }))],
      "cee-settings.json",
      { type: "application/json" }
    );
    await user.upload(screen.getByLabelText("导入玩法配置"), file);
    await waitFor(() => expect(sent?.maxAttempts).toBe(8));
    expect(sent?.syncMode).toBe(false);
  });

  it("房主改一项：防抖 400 毫秒到点才发保存", async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    inRoom(base());
    render(panel(base()));
    edit("角色全局 BP");

    await advance(399);
    expect(send).not.toHaveBeenCalled();
    await advance(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "cee.room.settings",
      { settings: expect.objectContaining({ globalPick: true, syncMode: false }) },
      expect.any(Object)
    );
  });

  it("房主连续改两项：防抖窗口内只发最后一次草稿", async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    inRoom(base());
    render(panel(base()));
    edit("角色全局 BP");
    await advance(200);
    fireEvent.click(screen.getByRole("switch", { name: "血战模式" }));
    await advance(400);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "cee.room.settings",
      { settings: expect.objectContaining({ globalPick: true, nonstopMode: true }) },
      expect.any(Object)
    );
  });

  it("玩法设置保存被拒：把服务端给的原因交给全局提示", async () => {
    vi.useFakeTimers();
    vi.spyOn(ceeWsClient, "send").mockRejectedValue({ code: "BAD", message: "设置不合法" });
    inRoom(base());
    const showToast = vi.fn();
    useCEEStore.setState({ showToast });
    render(panel(base()));
    edit("血战模式");
    await advance(400);

    expect(showToast).toHaveBeenCalledWith("设置不合法", "error");
  });

  it("非房主只读：防抖到点也不发保存", async () => {
    vi.useFakeTimers();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    inRoom(base());
    render(panel(base(), { readOnly: true }));
    await advance(1_000);

    expect(send).not.toHaveBeenCalled();
  });

  it("玩法设置保存被拒：被拒的值不写进下次建房的记忆", async () => {
    vi.useFakeTimers();
    vi.spyOn(ceeWsClient, "send").mockRejectedValue({ code: "BAD", message: "设置不合法" });
    window.localStorage.removeItem(CEE_MEMORY_KEY);
    inRoom(base());
    render(panel(base()));
    edit("血战模式");
    await advance(400);

    expect(window.localStorage.getItem(CEE_MEMORY_KEY)).toBeNull();
  });

  it("记忆写在服务端接受之后：命令还在途时先不记，接受了才记", async () => {
    vi.useFakeTimers();
    let accept: (value: Record<string, unknown>) => void = () => {};
    vi.spyOn(ceeWsClient, "send").mockImplementation(
      () =>
        new Promise<Record<string, unknown>>((resolve) => {
          accept = resolve;
        })
    );
    window.localStorage.removeItem(CEE_MEMORY_KEY);
    inRoom(base());
    render(panel(base()));
    edit("血战模式");
    await advance(400);
    expect(window.localStorage.getItem(CEE_MEMORY_KEY)).toBeNull();

    accept({});
    await advance(0);
    expect(JSON.parse(window.localStorage.getItem(CEE_MEMORY_KEY)!)).toMatchObject({
      settings: { nonstopMode: true, syncMode: false },
    });
  });

  it("记进下次建房的设置里 MCP 接入恒为关，不继承这间房的开关", async () => {
    vi.useFakeTimers();
    vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    window.localStorage.removeItem(CEE_MEMORY_KEY);
    inRoom(base({ allowAgents: true }));
    render(panel(base({ allowAgents: true })));
    edit("血战模式");
    await advance(400);
    await advance(0);

    expect(JSON.parse(window.localStorage.getItem(CEE_MEMORY_KEY)!)).toMatchObject({
      settings: { nonstopMode: true, syncMode: false, allowAgents: false },
    });
  });
});

describe("CEE 比赛线索设置", () => {
  const ALL = { gender: true, year: true, rating: true, popularity: true };
  /** 服务端照单全收：发出的整份设置随即成为房间现值；返回最近一次发出的设置。 */
  const acceptingServer = () => {
    let sent: CEESettings | undefined;
    vi.spyOn(ceeWsClient, "send").mockImplementation(async (_type, payload) => {
      sent = (payload as { settings: CEESettings }).settings;
      inRoom(sent);
      return {} as never;
    });
    return () => sent;
  };
  const toggle = (user: ReturnType<typeof userEvent.setup>, name: string) =>
    user.click(screen.getByRole("switch", { name }));

  it("第一次开启四项全给，标签与提示收起；逐项关掉，关了再开沿用刚才的组合", async () => {
    const user = userEvent.setup();
    const sent = acceptingServer();
    inRoom(base());
    render(panel(base()));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    expect(screen.queryByRole("switch", { name: "最高分" })).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "作品标签数" })).toBeInTheDocument();

    await toggle(user, "比赛线索");
    await waitFor(() => expect(sent()?.competitionClues).toEqual(ALL));
    await waitFor(() => {
      for (const name of ["作品标签数", "图片提示"])
        expect(screen.queryByRole("spinbutton", { name })).not.toBeInTheDocument();
      expect(screen.queryByRole("switch", { name: "标签全局 BP" })).not.toBeInTheDocument();
    });

    await toggle(user, "最高分");
    await waitFor(() => expect(sent()?.competitionClues?.rating).toBe(false));
    await toggle(user, "比赛线索");
    await waitFor(() => expect(sent()).not.toHaveProperty("competitionClues"));
    expect(await screen.findByRole("spinbutton", { name: "作品标签数" })).toBeInTheDocument();
    await toggle(user, "比赛线索");
    await waitFor(() => expect(sent()?.competitionClues).toEqual({ ...ALL, rating: false }));
  });

  it("只属于这间房：换预设时保留，不写进下次建房的记忆", async () => {
    const user = userEvent.setup();
    const sent = acceptingServer();
    const settings = base({ competitionClues: { ...ALL, gender: false } });
    inRoom(settings);
    render(panel(settings));
    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    await user.click(screen.getByRole("combobox", { name: "玩法预设" }));
    await user.click(await screen.findByRole("option", { name: "入门" }));
    await waitFor(() => expect(sent()?.topNSubjects).toBe(30));
    expect(sent()?.competitionClues).toEqual({ ...ALL, gender: false });
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(CEE_MEMORY_KEY) ?? "null")).toMatchObject({
        settings: { topNSubjects: 30 },
      })
    );
    expect(window.localStorage.getItem(CEE_MEMORY_KEY)).not.toContain("competitionClues");
  });

  it("没开过的房间改设置、换预设都不带这一项：更新期间的旧服务端不认识它，会整份退回", async () => {
    const user = userEvent.setup();
    const sent = acceptingServer();
    inRoom(base());
    render(panel(base()));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    await toggle(user, "血战模式");
    await waitFor(() => expect(sent()?.nonstopMode).toBe(true));
    expect(sent()).not.toHaveProperty("competitionClues");
    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    await user.click(screen.getByRole("combobox", { name: "玩法预设" }));
    await user.click(await screen.findByRole("option", { name: "入门" }));
    await waitFor(() => expect(sent()?.topNSubjects).toBe(30));
    expect(sent()).not.toHaveProperty("competitionClues");
  });

  it("原版房没有这一项，导入的配置带着也不生效", async () => {
    const user = userEvent.setup();
    const sent = acceptingServer();
    inRoom(base());
    render(panel(base(), { source: "original" }));
    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    expect(screen.queryByRole("switch", { name: "比赛线索" })).not.toBeInTheDocument();

    // 校验库在真正导入文件时才加载：先载好，下面等的只剩防抖。
    await import("@bakagame/shared");
    const file = new File(
      [JSON.stringify(base({ maxAttempts: 7, competitionClues: ALL }))],
      "cee-settings.json",
      { type: "application/json" }
    );
    await user.upload(screen.getByLabelText("导入玩法配置"), file);
    await waitFor(() => expect(sent()?.maxAttempts).toBe(7));
    expect(sent()).not.toHaveProperty("competitionClues");
    expect(screen.getByRole("spinbutton", { name: "作品标签数" })).toBeInTheDocument();
  });

  it("收起时摘要标出比赛线索，不再列出随之失效的标签 BP；非房主逐项看到取值", async () => {
    const user = userEvent.setup();
    const settings = base({ tagBan: true, competitionClues: { ...ALL, rating: false } });
    inRoom(settings);
    render(panel(settings, { readOnly: true }));
    const group = screen.getByRole("button", { name: /猜测设置/ });
    expect(group).toHaveTextContent("比赛线索");
    expect(group).not.toHaveTextContent("标签 BP");
    await user.click(group);
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByText("最高分").closest("div.flex-wrap")).toHaveTextContent("最高分关闭");
    expect(screen.getByText("人气").closest("div.flex-wrap")).toHaveTextContent("人气开启");
  });
});

describe("CEE 设置字段的数值界限", () => {
  it("年榜说明跟随热度上限，使用目录时暂停年榜并保留原选择", async () => {
    const user = userEvent.setup();
    const settings = base({ useSubjectPerYear: true, topNSubjects: 35 });
    inRoom(settings);
    render(panel(settings, { waiting: false }));
    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    const annual = screen.getByRole("switch", { name: "按年榜抽题" });
    const directory = screen.getByRole("switch", { name: "使用 Bangumi 目录" });
    expect(annual).toHaveAccessibleDescription(/有题的年份.*当年热度前35部/);
    const top = screen.getByRole("spinbutton", { name: "热度前几部" });
    await user.clear(top);
    await user.type(top, "15");
    await user.tab();
    expect(annual).toHaveAccessibleDescription(/当年热度前15部/);
    await user.click(directory);
    expect(annual).toBeDisabled();
    expect(annual).toHaveAccessibleDescription(/年榜设置不生效/);
    await user.click(directory);
    expect(annual).toBeEnabled();
    expect(annual).toBeChecked();
    expect(annual).toHaveAccessibleDescription(/当年热度前15部/);
  });

  it("热度前几部、每部候选角色数与年份范围都取共享契约的界限", async () => {
    const user = userEvent.setup();
    inRoom(base());
    render(panel(base()));
    await user.click(screen.getByRole("button", { name: /题目设置/ }));

    const top = screen.getByRole("spinbutton", { name: "热度前几部" });
    expect(top).toHaveAttribute("aria-valuemin", String(CEE_SETTING_BOUNDS.topNSubjects.min));
    expect(top).toHaveAttribute("aria-valuemax", String(CEE_SETTING_BOUNDS.topNSubjects.max));
    const characters = screen.getByRole("spinbutton", { name: "每部候选角色数（人）" });
    expect(characters).toHaveAttribute(
      "aria-valuemin",
      String(CEE_SETTING_BOUNDS.characterNum.min)
    );
    expect(characters).toHaveAttribute(
      "aria-valuemax",
      String(CEE_SETTING_BOUNDS.characterNum.max)
    );
    for (const name of ["年份范围起始", "年份范围结束"]) {
      const year = screen.getByRole("spinbutton", { name });
      expect(year).toHaveAttribute("aria-valuemin", String(SUBJECT_YEAR_BOUNDS.min));
      expect(year).toHaveAttribute("aria-valuemax", String(SUBJECT_YEAR_BOUNDS.max));
    }
  });

  it("手输超出共享上限的值被夹回上限，与服务端接受的范围一致", async () => {
    const user = userEvent.setup();
    inRoom(base());
    render(panel(base()));
    await user.click(screen.getByRole("button", { name: /题目设置/ }));

    const top = screen.getByRole("spinbutton", { name: "热度前几部" });
    await user.clear(top);
    await user.type(top, "5000");
    await user.tab();
    expect(top).toHaveValue(String(CEE_SETTING_BOUNDS.topNSubjects.max));
  });
});

describe("CEE 设置自动保存的发送边界", () => {
  /** 房主刚改完一项，还在防抖窗口里。 */
  const editedWhileWaiting = async () => {
    const user = userEvent.setup();
    inRoom(base());
    const view = render(panel(base()));
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    await user.click(screen.getByRole("switch", { name: "血战模式" }));
    return view;
  };

  it("仍在同一房间的等待阶段时，卸载会冲刷未保存的修改", async () => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const view = await editedWhileWaiting();
    view.unmount();
    expect(send).toHaveBeenCalledWith(
      "cee.room.settings",
      { settings: expect.objectContaining({ nonstopMode: true, syncMode: false }) },
      expect.any(Object)
    );
  });

  it("防抖期间对局已开始，卸载冲刷不会发送", async () => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const view = await editedWhileWaiting();
    inRoom(base(), { phase: "guessing" });
    view.unmount();
    expect(send).not.toHaveBeenCalled();
  });

  it("防抖期间已换到另一间房，排队中的保存不会发给新房间", async () => {
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const view = await editedWhileWaiting();
    inRoom(base(), { roomId: "5678" });
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(send).not.toHaveBeenCalled();
  });
});

describe("CEE 玩法配置导出", () => {
  afterEach(() => {
    delete window.__BAKA_CHANNEL__;
    vi.unstubAllGlobals();
  });

  it("安卓壳里改为复制到剪贴板，按钮短暂显示已复制", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.__BAKA_CHANNEL__ = { clientType: "mobile", platform: "android", clientVersion: "0.1.5" };
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    inRoom(base());
    render(panel(base()));

    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    await user.click(screen.getByRole("button", { name: "复制配置" }));

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(JSON.parse(writeText.mock.calls[0]?.[0] as string)).toEqual(base());
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "已复制" })).toBeInTheDocument();
  });

  it("剪贴板写不进去时给出可见提示", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    window.__BAKA_CHANNEL__ = { clientType: "mobile", platform: "android", clientVersion: "0.1.5" };
    inRoom(base());
    render(panel(base()));

    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    await user.click(screen.getByRole("button", { name: "复制配置" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("复制失败，请稍后重试");
  });

  it("网页端照旧下载文件", async () => {
    const user = userEvent.setup();
    inRoom(base());
    render(panel(base()));
    await user.click(screen.getByRole("button", { name: /题目设置/ }));
    expect(screen.getByRole("button", { name: "导出" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "复制配置" })).not.toBeInTheDocument();
  });
});
