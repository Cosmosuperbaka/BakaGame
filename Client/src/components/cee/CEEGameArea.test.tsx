import { act, render, screen, waitFor, within } from "@testing-library/react";
import { deferred } from "@/test/Deferred";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultCEESettings } from "@bakagame/shared/values";
import type {
  CEECharacterView,
  CEEPrivateState,
  CEERoomSnapshot,
  CEEScoreDetail,
} from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";
import { ceeWsClient } from "@/lib/CEEWs";
import { CEEGameArea } from "./CEEGameArea";
import { CEEGameSettings } from "./CEEGameSettings";
import { CEEPlayerList } from "./CEEPlayerList";
import { ceeClueGuessingRoom, ceeClueSettledRoom } from "@/stories/fixtures/CEE";

const room = (changes: Partial<CEERoomSnapshot> = {}): CEERoomSnapshot => ({
  roomId: "1234",
  source: "native",
  name: "角色房",
  visibility: "public",
  hasPassword: false,
  allowSpectators: true,
  bakaAntiCheat: false,
  hostPlayerId: "host",
  phase: "waiting",
  settings: createDefaultCEESettings(2026),
  players: [
    {
      id: "host",
      name: "房主",
      online: true,
      ready: false,
      team: null,
      membership: "active",
      score: 0,
      status: "waiting",
      attempts: 0,
      marks: "",
      syncCompleted: false,
    },
  ],
  roundNumber: 1,
  syncRound: 1,
  setterPlayerId: null,
  phaseDeadlineAt: null,
  chat: [],
  roundSummary: null,
  upstreamConnected: true,
  spectateRequests: [],
  ...changes,
});
const privateState = (changes: Partial<CEEPrivateState> = {}): CEEPrivateState => ({
  playerId: "host",
  canGuess: false,
  canSurrender: false,
  canStart: true,
  canSetAnswer: false,
  guesses: [],
  answer: null,
  hints: [],
  imageHintAvailable: false,
  imageHintLevel: 0,
  deadlineAt: null,
  bannedCharacterIds: [],
  setterCandidateIds: ["host"],
  spectatePending: false,
  ...changes,
});
afterEach(() => {
  useCEEStore.getState().resetRoom();
  vi.restoreAllMocks();
});

describe("CEE 操作区", () => {
  it("候选行等确认时，本局新增本人记录即可收起，迟到回执不清掉下一次输入", async () => {
    const user = userEvent.setup();
    const { snapshot, privateState: state } = ceeClueGuessingRoom();
    const row = state.guesses[0];
    const character = {
      ...row.character,
      id: 8754,
      name: "测试角色",
      nameCn: "测试角色",
      imageUrl: undefined,
    };
    const ack = deferred<Record<string, unknown>>();
    const send = vi.spyOn(ceeWsClient, "send").mockReturnValue(ack.promise);
    const search = vi
      .spyOn(useCEEStore.getState(), "searchCharacters")
      .mockResolvedValue([character]);
    const view = render(<CEEGameArea snapshot={snapshot} privateState={state} />);
    const input = screen.getByRole("combobox", { name: "搜索角色" });
    await user.type(input, "测试角色");
    await user.click(await screen.findByRole("option", { name: /测试角色/ }));
    expect(await screen.findByText("等待确认")).toBeInTheDocument();
    expect(search).toHaveBeenCalledOnce();
    const guess = {
      ...row,
      character,
      playerId: state.playerId,
      id: "fresh",
      syncRound: snapshot.syncRound,
    };
    view.rerender(
      <CEEGameArea
        snapshot={snapshot}
        privateState={{ ...state, guesses: [...state.guesses, guess] }}
      />
    );
    await waitFor(() => expect(input).toHaveValue(""));
    expect(screen.queryByText("等待确认")).not.toBeInTheDocument();
    await user.type(input, "下一次");
    await act(async () => ack.resolve({}));
    expect(input).toHaveValue("下一次");
    expect(send.mock.calls.filter(([cmd]) => cmd === "cee.game.guess")).toHaveLength(1);
  });

  it("指定出题人模式由房主开始后进入选人阶段，候选只取服务端名单", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const [host] = room().players;
    const guest = { ...host, id: "guest", name: "桃子" };
    const watcher = { ...host, id: "watcher", name: "路人", membership: "spectator" as const };
    const manual = { ...createDefaultCEESettings(2026), answerMode: "manual" as const };
    const view = render(
      <CEEGameArea
        snapshot={room({ settings: manual, players: [host, guest, watcher] })}
        privateState={privateState()}
      />
    );
    // 房主没有准备按钮；出题人不必准备，候选非空就能开始。
    expect(screen.queryByRole("button", { name: "准备" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "开始并指定出题人" }));
    expect(send).toHaveBeenCalledWith(
      "cee.game.start",
      {},
      expect.objectContaining({ timeout: 0 })
    );

    view.rerender(
      <CEEGameArea
        snapshot={room({
          phase: "choosingSetter",
          settings: manual,
          players: [host, guest, watcher],
        })}
        privateState={privateState({ setterCandidateIds: ["host", "watcher"] })}
      />
    );
    await screen.findByRole("heading", { name: "指定出题人" });
    expect(screen.getByText("旁观玩家")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /桃子/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /路人/ }));
    expect(send).toHaveBeenCalledWith(
      "cee.game.chooseSetter",
      { playerId: "watcher" },
      expect.any(Object)
    );
    await user.click(screen.getByRole("button", { name: "返回等待" }));
    expect(send).toHaveBeenCalledWith("cee.game.cancel", {}, expect.any(Object));

    // 其他人只看到等待说明。
    view.rerender(
      <CEEGameArea
        snapshot={room({
          phase: "choosingSetter",
          settings: manual,
          players: [host, guest, watcher],
        })}
        privateState={privateState({ playerId: "guest", setterCandidateIds: [] })}
      />
    );
    expect(screen.getByText("等待房主指定本局出题人")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /路人/ })).not.toBeInTheDocument();
  });

  it("公开玩家栏保留次数、同步提交与完整进度信息", () => {
    const snapshot = room({ phase: "guessing" });
    snapshot.settings.syncMode = true;
    snapshot.players[0] = {
      ...snapshot.players[0],
      status: "playing",
      attempts: 3,
      syncCompleted: true,
      marks: "❌❌✅",
    };
    render(<CEEPlayerList snapshot={snapshot} privateState={privateState()} />);
    expect(screen.getByText("3/10 次 · 已提交")).toBeInTheDocument();
    expect(screen.getByText("等下一轮")).toBeInTheDocument();
    // 进度以图标呈现，整串作为一个图像读给读屏，同一份文案由 Hint 浮层在悬停时给出。
    const marks = screen.getByLabelText("房主 猜测进度：未命中、未命中、猜中");
    expect(marks).toHaveAttribute("data-state", "closed");
    expect(marks.querySelectorAll("svg")).toHaveLength(3);
  });

  it("出题人在玩家栏标为「出题」，旁观分组不重复旁观状态", () => {
    const [host] = room().players;
    const snapshot = room({
      phase: "guessing",
      setterPlayerId: "host",
      players: [
        { ...host, status: "observing" },
        { ...host, id: "peach", name: "桃子", status: "playing", attempts: 1, marks: "❌" },
        { ...host, id: "late", name: "路人", membership: "spectator", status: "observing" },
      ],
    });
    render(<CEEPlayerList snapshot={snapshot} privateState={privateState()} />);
    expect(screen.getByText("出题")).toBeInTheDocument();
    expect(screen.getByText("进行中")).toBeInTheDocument();
    // 「旁观」只剩分组标题，旁观者行不再重复同一个词。
    expect(screen.getAllByText("旁观")).toHaveLength(1);
  });

  it("旁观切换挂在目标分组下方，空旁观分组只在可加入时出现", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const [host] = room().players;
    const view = render(<CEEPlayerList snapshot={room()} privateState={privateState()} />);
    expect(screen.getByText("旁观")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "加入旁观" }));
    expect(send).toHaveBeenCalledWith(
      "cee.player.spectate",
      { spectator: true },
      expect.objectContaining({ roomId: "1234" })
    );

    // 房间关闭观战后，空分组与入口一起收起。
    view.rerender(
      <CEEPlayerList snapshot={room({ allowSpectators: false })} privateState={privateState()} />
    );
    expect(screen.queryByText("旁观")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "加入旁观" })).not.toBeInTheDocument();

    // 已在旁观的人仍能回到玩家组，入口接在玩家分组之后；旁观者没有队伍可选。
    const watching = room({
      allowSpectators: false,
      players: [{ ...host, membership: "spectator", status: "observing" }],
    });
    view.rerender(<CEEPlayerList snapshot={watching} privateState={privateState()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "取消旁观" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "取消旁观" }));
    expect(send).toHaveBeenCalledWith(
      "cee.player.spectate",
      { spectator: false },
      expect.objectContaining({ roomId: "1234" })
    );

    // 开局后身份锁定，两种来源都不接受切换。
    view.rerender(
      <CEEPlayerList snapshot={{ ...watching, phase: "guessing" }} privateState={privateState()} />
    );
    expect(screen.queryByRole("button", { name: /旁观/ })).not.toBeInTheDocument();
  });

  it("等待页队伍面板点格即入队，旁观者没有队伍面板", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const [host] = room().players;
    const players = [host, { ...host, id: "mate", name: "队友", team: 2 }];
    const view = render(<CEEGameArea snapshot={room({ players })} privateState={privateState()} />);
    const group = screen.getByRole("radiogroup", { name: "选择队伍" });
    expect(within(group).getByRole("radio", { name: "个人，1 人" })).toBeChecked();
    expect(within(group).getByRole("radio", { name: "2 队，1 人" })).not.toBeChecked();
    await user.click(within(group).getByText("2 队"));
    expect(send).toHaveBeenCalledWith(
      "cee.player.team",
      { team: 2 },
      expect.objectContaining({ roomId: "1234" })
    );
    view.rerender(
      <CEEGameArea
        snapshot={room({ players: [{ ...host, membership: "spectator" }, players[1]] })}
        privateState={privateState()}
      />
    );
    expect(screen.queryByRole("radiogroup", { name: "选择队伍" })).not.toBeInTheDocument();
  });

  it("玩家栏按队伍分块：队伍在前、个人在后，标题给合计分与共享次数", () => {
    const [host] = room().players;
    const member = (id: string, name: string, team: number | null, score: number) => ({
      ...host,
      id,
      name,
      team,
      score,
      status: "playing" as const,
      attempts: 2,
      marks: "❌❌",
    });
    const snapshot = room({
      phase: "guessing",
      players: [
        member("host", "房主", null, 3),
        member("b", "乙", 2, 4),
        member("a", "甲", 1, 1),
        member("c", "丙", 2, 6),
      ],
    });
    render(<CEEPlayerList snapshot={snapshot} privateState={privateState()} />);
    const sections = screen.getAllByRole("region");
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual([
      "1 队",
      "2 队",
      "个人游玩",
    ]);
    expect(within(sections[1]).getByLabelText("合计 10 分")).toBeInTheDocument();
    expect(within(sections[1]).getByText("2 人 · 2/10 次")).toBeInTheDocument();
    // 共享的进度只在队伍标题出现一次；个人游玩的人仍在行内显示。
    expect(within(sections[1]).getAllByLabelText(/猜测进度/)).toHaveLength(1);
    expect(within(sections[2]).getByText("2/10 次")).toBeInTheDocument();
  });

  it("出题人与本局观战者看到身份说明而不是猜测次数", () => {
    const [host] = room().players;
    const view = render(
      <CEEGameArea
        snapshot={room({
          phase: "guessing",
          setterPlayerId: "host",
          players: [{ ...host, status: "observing" }],
        })}
        privateState={privateState()}
      />
    );
    expect(screen.getByText("你是本局出题人")).toBeInTheDocument();
    expect(screen.queryByText(/已用/)).not.toBeInTheDocument();
    // 中途加入者与出题人队友有席位，但本局同样观战。
    view.rerender(
      <CEEGameArea
        snapshot={room({ phase: "guessing", players: [{ ...host, status: "observing" }] })}
        privateState={privateState()}
      />
    );
    expect(screen.getByText("本局观战")).toBeInTheDocument();
    expect(screen.queryByText(/已用/)).not.toBeInTheDocument();
  });

  it("旁观位拿不到答案时不出答案卡，也不冒充「已结束行动」：说明答案揭晓前保密", () => {
    const [host] = room().players;
    const spectator = { ...host, membership: "spectator" as const, status: "observing" as const };
    const view = render(
      <CEEGameArea
        snapshot={room({ phase: "guessing", players: [spectator] })}
        privateState={privateState()}
      />
    );
    expect(screen.getByText("旁观中")).toBeInTheDocument();
    expect(screen.getByText("答案揭晓前不对旁观者显示")).toBeInTheDocument();
    expect(screen.queryByText("本局已结束行动，等待结算")).not.toBeInTheDocument();
    expect(screen.queryByText(/答案对猜题者隐藏/)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    // 线索表的占位不能叫旁观位去「提交猜测」：他整局都收不到猜测，要等揭晓。
    expect(screen.getByText("揭晓后，这里会显示全场的猜测")).toBeInTheDocument();
    expect(screen.queryByText("提交第一个猜测后，这里会显示线索")).not.toBeInTheDocument();
    // 中途加入的正式座位同样是旁观位。
    view.rerender(
      <CEEGameArea
        snapshot={room({ phase: "guessing", players: [{ ...host, status: "observing" }] })}
        privateState={privateState()}
      />
    );
    expect(screen.getByText("答案揭晓前不对旁观者显示")).toBeInTheDocument();
  });

  it("答完的正式玩家没有「答案保密」说明：他们的视图保持原样", () => {
    const [host] = room().players;
    render(
      <CEEGameArea
        snapshot={room({ phase: "guessing", players: [{ ...host, status: "exhausted" }] })}
        privateState={privateState()}
      />
    );
    expect(screen.getByText("本局已结束行动，等待结算")).toBeInTheDocument();
    expect(screen.queryByText("答案揭晓前不对旁观者显示")).not.toBeInTheDocument();
    expect(screen.queryByText("揭晓后，这里会显示全场的猜测")).not.toBeInTheDocument();
  });

  it("原版房主可以改房名与大厅可见性且没有禁用旁观入口", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({
      source: "original",
      roomId: "1234",
      sessionToken: "token",
      snapshot: room({ source: "original" }),
    });
    render(<CEEGameArea snapshot={room({ source: "original" })} privateState={privateState()} />);
    await user.click(screen.getByText("房间设置", { exact: true }));
    expect(screen.getByRole("textbox", { name: "房间名称" })).toHaveAttribute("maxlength", "30");
    await user.clear(screen.getByRole("textbox", { name: "房间名称" }));
    await user.type(screen.getByRole("textbox", { name: "房间名称" }), "新房间");
    const unlisted = screen.getByRole("switch", { name: "不在大厅显示" });
    expect(unlisted).toHaveAccessibleDescription("开启后不在大厅列出，凭链接仍可进入。");
    await user.click(unlisted);
    expect(screen.queryByRole("switch", { name: "允许旁观" })).not.toBeInTheDocument();
    // 改动防抖后自动保存；原版房没有密码机制，载荷里的密码恒为 null。
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.update",
        { name: "新房间", visibility: "private", allowSpectators: true, password: null },
        expect.any(Object)
      )
    );
  });

  it("玩家准备、房主随机出题开始使用真实命令", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const [host] = room().players;
    const players = [host, { ...host, id: "guest", name: "桃子" }];
    const view = render(
      <CEEGameArea
        snapshot={room({ players })}
        privateState={privateState({ playerId: "guest", canStart: false })}
      />
    );
    await user.click(screen.getByRole("button", { name: "准备" }));
    expect(send).toHaveBeenCalledWith(
      "cee.player.ready",
      { ready: true },
      expect.objectContaining({ roomId: "1234" })
    );
    expect(screen.queryByRole("button", { name: "开始游戏" })).not.toBeInTheDocument();

    view.rerender(
      <CEEGameArea snapshot={room({ players })} privateState={privateState({ canStart: false })} />
    );
    expect(screen.queryByRole("button", { name: "准备" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "等待玩家准备 (0/1)" })).toBeDisabled();
    view.rerender(
      <CEEGameArea
        snapshot={room({ players: [host, { ...players[1], ready: true }] })}
        privateState={privateState()}
      />
    );
    await user.click(screen.getByRole("button", { name: "开始游戏" }));
    expect(send).toHaveBeenCalledWith(
      "cee.game.start",
      {},
      expect.objectContaining({ timeout: 0 })
    );
  });

  it("等待页只给会挡住开局的人准备按钮：原版房的旁观者也算，增强房的不算", () => {
    const [host] = room().players;
    const watcher = { ...host, id: "guest", name: "路人", membership: "spectator" as const };
    const waiting = (source: "native" | "original") =>
      render(
        <CEEGameArea
          snapshot={room({ source, players: [host, watcher] })}
          privateState={privateState({ playerId: "guest", canStart: false })}
        />
      );
    const native = waiting("native");
    expect(screen.queryByRole("button", { name: "准备" })).not.toBeInTheDocument();
    native.unmount();
    waiting("original");
    expect(screen.getByRole("button", { name: "准备" })).toBeEnabled();
    expect(screen.getByRole("progressbar", { name: "玩家准备进度" })).toHaveAttribute(
      "aria-valuetext",
      "0/1 名玩家已准备"
    );
  });

  it("同步等待时不提供重复猜测入口", () => {
    const snapshot = room({ phase: "guessing" });
    snapshot.settings.syncMode = true;
    snapshot.players[0] = { ...snapshot.players[0], status: "playing", syncCompleted: true };
    render(<CEEGameArea snapshot={snapshot} privateState={privateState()} />);
    expect(screen.getByText("本轮已完成，等待其他玩家")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "搜索角色" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "查看图片提示" })).not.toBeInTheDocument();
  });

  it("结算表按名次排列：猜中者在前，没有名次的保持服务端顺序", () => {
    // 带图片地址时角色图不再走懒加载的 IntersectionObserver（jsdom 没有）。
    const answer: CEECharacterView = {
      id: 1,
      name: "Nijika",
      nameCn: "伊地知虹夏",
      gender: "female",
      popularity: 0,
      summary: "",
      imageUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      appearances: [],
      highestRating: -1,
      earliestAppearance: 0,
      latestAppearance: 0,
      subjectTags: [],
      characterTags: [],
      voiceActors: [],
      metaTags: [],
      comparisonAppearances: [],
      extraTags: [],
    };
    const line = (playerName: string, changes: Partial<CEEScoreDetail> = {}): CEEScoreDetail => ({
      playerId: playerName,
      playerName,
      score: 0,
      base: 0,
      firstGuess: 0,
      quickGuess: 0,
      partial: 0,
      setter: 0,
      reason: "",
      ...changes,
    });
    // 服务端按参与者顺序给出，猜中者的名次与座位无关。
    const scores = [
      line("作品命中", { score: 1, partial: 1, reason: "猜中共同作品" }),
      line("第二名", { score: 2, base: 2, reason: "猜中角色", rank: 2 }),
      line("未猜中"),
      line("第一名", { score: 4, base: 2, quickGuess: 2, reason: "猜中角色", rank: 1 }),
      line("出题人", { score: -1, setter: -1, reason: "太简单了" }),
    ];
    render(
      <CEEGameArea
        snapshot={room({
          phase: "settled",
          roundSummary: { answer, scores, guesses: [], winners: [] },
        })}
        privateState={privateState()}
      />
    );
    const rows = within(screen.getByRole("table", { name: "本局得分" })).getAllByRole("rowheader");
    expect(rows.map((row) => row.textContent)).toEqual(
      ["第一名", "第二名", "作品命中", "未猜中", "出题人"].map((name) =>
        expect.stringMatching(new RegExp(`^${name}`))
      )
    );
  });

  it("开着比赛线索：局中没有提示区，反馈表只列放行的比较项", () => {
    render(<CEEGameArea {...ceeClueGuessingRoom()} />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(3);
    expect(within(table).getByRole("columnheader", { name: "最晚登场" })).toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: "标签" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "查看图片提示" })).not.toBeInTheDocument();
    expect(screen.queryByText(/^提示 1/)).not.toBeInTheDocument();
  });

  it("开着比赛线索：结算照常给答案与得分表，只裁猜测", () => {
    render(<CEEGameArea {...ceeClueSettledRoom()} />);
    const scores = screen.getByRole("table", { name: "本局得分" });
    expect(scores).toHaveTextContent("猜中共同作品");
    const feedback = within(screen.getByRole("region", { name: "猜测反馈" }));
    expect(feedback.queryByRole("columnheader", { name: "标签" })).not.toBeInTheDocument();
    expect(feedback.queryByText("作品命中")).not.toBeInTheDocument();
  });

  it("原版准备题目期间没有不支持的取消按钮", () => {
    render(
      <CEEGameArea
        snapshot={room({ source: "original", phase: "preparing" })}
        privateState={privateState()}
      />
    );
    expect(screen.getByText("正在准备题目")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "取消本局" })).not.toBeInTheDocument();
  });

  it("原生房主仅在准备或出题阶段可以取消本局", async () => {
    const view = render(
      <CEEGameArea snapshot={room({ phase: "preparing" })} privateState={privateState()} />
    );
    expect(screen.getByRole("button", { name: "取消本局" })).toBeInTheDocument();
    view.rerender(
      <CEEGameArea
        snapshot={room({ phase: "guessing" })}
        privateState={privateState({ canGuess: true })}
      />
    );
    // 阶段切换是带退场的过渡，旧内容在新阶段进场前仍挂着，等它退完再断言。
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "取消本局" })).not.toBeInTheDocument()
    );
  });

  it("取消本局先经确认弹窗，确认后才发命令", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    render(<CEEGameArea snapshot={room({ phase: "preparing" })} privateState={privateState()} />);
    await user.click(screen.getByRole("button", { name: "取消本局" }));
    const dialog = await screen.findByRole("dialog", { name: "取消本局" });
    expect(send).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "确认取消" }));
    expect(send).toHaveBeenCalledWith("cee.game.cancel", {}, expect.any(Object));
  });

  it("取消本局的请求在途时，弹窗不能被 Esc 关掉", async () => {
    const user = userEvent.setup();
    vi.spyOn(ceeWsClient, "send").mockReturnValue(new Promise(() => {}));
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    render(<CEEGameArea snapshot={room({ phase: "preparing" })} privateState={privateState()} />);
    await user.click(screen.getByRole("button", { name: "取消本局" }));
    const dialog = await screen.findByRole("dialog", { name: "取消本局" });
    await user.click(within(dialog).getByRole("button", { name: "确认取消" }));
    await user.keyboard("{Escape}");
    // 关闭带退场动画：等它播完再看弹窗是否还在。
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByRole("dialog", { name: "取消本局" })).toBeInTheDocument();
  });

  it("放弃本局的请求在途时，弹窗不能被 Esc 关掉", async () => {
    const user = userEvent.setup();
    vi.spyOn(ceeWsClient, "send").mockReturnValue(new Promise(() => {}));
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    render(
      <CEEGameArea
        snapshot={room({ phase: "guessing" })}
        privateState={privateState({ canGuess: true, canSurrender: true })}
      />
    );
    await user.click(screen.getByRole("button", { name: "放弃本局" }));
    const dialog = await screen.findByRole("dialog", { name: "放弃本局" });
    await user.click(within(dialog).getByRole("button", { name: "确认放弃" }));
    await user.keyboard("{Escape}");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByRole("dialog", { name: "放弃本局" })).toBeInTheDocument();
  });

  it("结算后仍在猜测中的玩家标为未猜中", () => {
    const [host] = room().players;
    const snapshot = room({
      phase: "settled",
      players: [host, { ...host, id: "peach", name: "桃子", status: "playing", attempts: 3 }],
    });
    render(<CEEPlayerList snapshot={snapshot} privateState={privateState()} />);
    expect(screen.getByText("未猜中")).toBeInTheDocument();
    expect(screen.queryByText("进行中")).not.toBeInTheDocument();
  });

  it("反作弊房结算只显示「本局已记录」：不点名、不显示判定分", () => {
    const answer: CEECharacterView = {
      id: 1,
      name: "Nijika",
      nameCn: "伊地知虹夏",
      gender: "female",
      popularity: 0,
      summary: "",
      imageUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      appearances: [],
      highestRating: -1,
      earliestAppearance: 0,
      latestAppearance: 0,
      subjectTags: [],
      characterTags: [],
      voiceActors: [],
      metaTags: [],
      comparisonAppearances: [],
      extraTags: [],
    };
    const roundSummary = { answer, scores: [], guesses: [], winners: [] };
    const view = render(
      <CEEGameArea
        snapshot={room({ phase: "settled", roundSummary, bakaAntiCheat: true })}
        privateState={privateState()}
      />
    );
    expect(screen.getByText("反作弊房：本局已记录，仅用于人工复核")).toBeInTheDocument();
    view.rerender(
      <CEEGameArea
        snapshot={room({ phase: "settled", roundSummary, bakaAntiCheat: false })}
        privateState={privateState()}
      />
    );
    expect(screen.queryByText("反作弊房：本局已记录，仅用于人工复核")).not.toBeInTheDocument();
  });

  it("结算的下一步按来源区分：增强房支持返回等待与再来一轮，原版房直接开下一局", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const answer: CEECharacterView = {
      id: 1,
      name: "Nijika",
      nameCn: "伊地知虹夏",
      gender: "female",
      popularity: 0,
      summary: "",
      imageUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      appearances: [],
      highestRating: -1,
      earliestAppearance: 0,
      latestAppearance: 0,
      subjectTags: [],
      characterTags: [],
      voiceActors: [],
      metaTags: [],
      comparisonAppearances: [],
      extraTags: [],
    };
    const roundSummary = { answer, scores: [], guesses: [], winners: [] };
    const view = render(
      <CEEGameArea
        snapshot={room({ phase: "settled", roundSummary })}
        privateState={privateState({ playerId: "guest" })}
      />
    );
    expect(screen.getByRole("heading", { name: "答案揭晓" })).toBeInTheDocument();
    expect(screen.getByText("等待房主开始下一轮")).toBeInTheDocument();

    view.rerender(
      <CEEGameArea
        snapshot={room({ phase: "settled", roundSummary })}
        privateState={privateState()}
      />
    );
    const returnButton = screen.getByRole("button", { name: "返回等待房间" });
    const nextRoundButton = screen.getByRole("button", { name: "再来一轮" });
    const scoreTable = screen.getByRole("table", { name: "本局得分" });
    const feedbackRegion = screen.getByText("提交第一个猜测后，这里会显示线索");

    // 验证按钮位于得分表之后、猜测表之前，且再来一轮位于返回等待房间右侧
    expect(
      Boolean(scoreTable.compareDocumentPosition(returnButton) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    expect(
      Boolean(
        returnButton.compareDocumentPosition(feedbackRegion) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
    expect(
      Boolean(
        returnButton.compareDocumentPosition(nextRoundButton) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);

    // 点击返回等待房间发送 cee.game.next
    await user.click(returnButton);
    expect(send).toHaveBeenCalledWith("cee.game.next", {}, expect.any(Object));

    // 点击再来一轮发送 cee.game.start
    await user.click(nextRoundButton);
    expect(send).toHaveBeenCalledWith("cee.game.start", {}, expect.any(Object));

    // canStart 为 false 时再来一轮禁用
    view.rerender(
      <CEEGameArea
        snapshot={room({ phase: "settled", roundSummary })}
        privateState={privateState({ canStart: false })}
      />
    );
    expect(screen.getByRole("button", { name: "再来一轮" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "返回等待房间" })).toBeEnabled();

    // 原版房直接开下一局（需要至少两名玩家，带退场过渡，等新阶段落定）
    const [host] = room().players;
    view.rerender(
      <CEEGameArea
        snapshot={room({
          source: "original",
          phase: "settled",
          roundSummary,
          players: [host, { ...host, id: "p2", name: "对手", ready: true }],
        })}
        privateState={privateState()}
      />
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "开始下一局" })).toBeInTheDocument()
    );
    expect(screen.queryByRole("button", { name: "返回等待房间" })).not.toBeInTheDocument();
  });

  it("设置面板覆盖四个玩法开关，且只在实际生效的阶段提交草稿", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const settings = createDefaultCEESettings(2026);
    useCEEStore.setState({
      source: "native",
      roomId: "1234",
      sessionToken: "token",
      snapshot: room({ settings }),
    });
    const view = render(
      <CEEGameSettings roomId="1234" settings={settings} source="native" waiting={false} />
    );
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    for (const name of ["角色全局 BP", "标签全局 BP", "同步模式", "血战模式"]) {
      expect(screen.getByRole("switch", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("switch", { name: "同步模式" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "同步模式" })).not.toBeChecked();
    // 开局后改动只留在草稿里，等待阶段守卫拦下保存。
    await user.click(screen.getByRole("switch", { name: "血战模式" }));
    expect(screen.getByRole("switch", { name: "血战模式" })).toBeChecked();
    expect(send).not.toHaveBeenCalled();

    view.rerender(<CEEGameSettings roomId="1234" settings={settings} source="native" waiting />);
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.settings",
        { settings: expect.objectContaining({ nonstopMode: !settings.nonstopMode }) },
        expect.any(Object)
      )
    );
  });

  it("反作弊面板只在已开启的增强房出现，且对所有人只读", async () => {
    const user = userEvent.setup();
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const off = createDefaultCEESettings(2026);
    const on = { ...off, bakaAntiCheat: true };

    // 原版房不显示：这套准入只存在于增强房。
    const original = render(
      <CEEGameSettings roomId="1234" settings={on} source="original" waiting readOnly={false} />
    );
    expect(screen.queryByRole("button", { name: /反作弊/ })).not.toBeInTheDocument();
    original.unmount();

    // 增强房没开反作弊也不显示：既没有开关，也没有一行状态。
    const plain = render(<CEEGameSettings roomId="1234" settings={off} source="native" waiting />);
    expect(screen.queryByRole("button", { name: /反作弊/ })).not.toBeInTheDocument();
    plain.unmount();

    // 已开启：非房主也看得见「这间房在反作弊」，但没有任何可改的东西。
    render(<CEEGameSettings roomId="1234" settings={on} source="native" waiting readOnly />);
    await user.click(screen.getByRole("button", { name: /反作弊/ }));
    expect(screen.getByText("已开启")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "BakaAntiCheat" })).not.toBeInTheDocument();
  });

  it("房主在等待页也拿不到反作弊开关：标记只在建房那一刻定", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    const settings = createDefaultCEESettings(2026);
    useCEEStore.setState({
      source: "native",
      roomId: "1234",
      sessionToken: "token",
      snapshot: room({ settings }),
    });
    render(
      <CEEGameSettings roomId="1234" settings={settings} source="native" waiting readOnly={false} />
    );
    await user.click(screen.getByRole("button", { name: /猜测设置/ }));
    expect(screen.queryByRole("switch", { name: "BakaAntiCheat" })).not.toBeInTheDocument();

    // 改动别的字段照常保存，服务端那边把反作弊那一位按房里的现值覆盖。
    await user.click(screen.getByRole("switch", { name: "血战模式" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.room.settings",
        { settings: expect.objectContaining({ nonstopMode: !settings.nonstopMode }) },
        expect.any(Object)
      )
    );
  });

  it("反作弊房：房主看到待批准旁观请求，同意/拒绝分别提交 approveSpectate", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const [host] = room().players;
    const requester = {
      ...host,
      id: "viewer",
      name: "路人",
      membership: "pendingSpectator" as const,
    };
    const snapshot = room({
      bakaAntiCheat: true,
      players: [host, requester],
      spectateRequests: [{ playerId: "viewer", name: "路人", requestedAt: 1 }],
    });
    render(<CEEPlayerList snapshot={snapshot} privateState={privateState()} />);
    await user.click(screen.getByRole("button", { name: "同意旁观" }));
    expect(send).toHaveBeenLastCalledWith(
      "cee.player.approveSpectate",
      { playerId: "viewer", approved: true },
      expect.objectContaining({ roomId: "1234" })
    );
    await user.click(screen.getByRole("button", { name: "拒绝 路人" }));
    expect(send).toHaveBeenLastCalledWith(
      "cee.player.approveSpectate",
      { playerId: "viewer", approved: false },
      expect.objectContaining({ roomId: "1234" })
    );
  });

  it("反作弊房：非房主看不到批准区；本人待批准时显示「等待房主批准」并可取消", async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(ceeWsClient, "send").mockResolvedValue({});
    useCEEStore.setState({ source: "native", roomId: "1234", sessionToken: "token" });
    const [host] = room().players;
    const requester = {
      ...host,
      id: "viewer",
      name: "路人",
      membership: "pendingSpectator" as const,
    };
    const snapshot = room({
      bakaAntiCheat: true,
      hostPlayerId: "host",
      players: [host, requester],
      spectateRequests: [{ playerId: "viewer", name: "路人", requestedAt: 1 }],
    });
    // 以请求者身份渲染：既无批准按钮，也能看到自己的等待行。
    render(
      <CEEPlayerList
        snapshot={snapshot}
        privateState={privateState({ playerId: "viewer", spectatePending: true })}
      />
    );
    expect(screen.queryByRole("button", { name: "同意旁观" })).not.toBeInTheDocument();
    expect(screen.getByText(/等待房主批准/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消申请" }));
    expect(send).toHaveBeenCalledWith(
      "cee.player.spectate",
      { spectator: false },
      expect.objectContaining({ roomId: "1234" })
    );
  });
});
