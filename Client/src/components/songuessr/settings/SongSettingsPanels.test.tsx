import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsReadOnly } from "@/components/common/room/settings/Layout";
import { updateRoomSettingsMemory } from "@/lib/RoomSettingsMemory";
import { useSonGuessrStore } from "@/stores/UseSonGuessrStore";
import { songPrivate, songSettings, songSnapshot } from "@/stories/fixtures/SonGuessr";
import { SONG_SUBJECT_LIMIT_BOUNDS, SUBJECT_YEAR_BOUNDS } from "@bakagame/shared/values";
import {
  SongGameSettings,
  SongQuestionSettings,
  SongRoomSettings,
  SongAutoFilterSummary,
  songSettingsSummary,
} from "./SongSettingsPanels";

vi.mock("@/lib/RoomSettingsMemory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/RoomSettingsMemory")>()),
  updateRoomSettingsMemory: vi.fn(),
}));

const initial = useSonGuessrStore.getState();
let sendCommand: ReturnType<typeof vi.fn>;
let showToast: ReturnType<typeof vi.fn>;

const snapshot = () => songSnapshot({ phase: "waiting" });

/** 防抖 400ms：推进时钟，让待提交的草稿落到发送边界。 */
const settle = () => act(() => vi.advanceTimersByTimeAsync(500));

beforeEach(() => {
  vi.useFakeTimers();
  sendCommand = vi.fn().mockResolvedValue({});
  showToast = vi.fn();
  useSonGuessrStore.setState({
    sendCommand: sendCommand as never,
    showToast: showToast as never,
    snapshot: snapshot(),
  });
  vi.mocked(updateRoomSettingsMemory).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  useSonGuessrStore.setState(initial, true);
});

const pickAnime = () => fireEvent.click(screen.getByRole("radio", { name: "听歌识番" }));

describe("猜歌设置面板的自动保存", () => {
  it("房主改题型：防抖后发一次更新设置，并写入下次建房的记忆", async () => {
    render(<SongQuestionSettings snapshot={snapshot()} />);
    pickAnime();
    expect(sendCommand).not.toHaveBeenCalled();
    await settle();

    expect(sendCommand).toHaveBeenCalledTimes(1);
    expect(sendCommand).toHaveBeenCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({ questionType: "anime" })
    );
    expect(updateRoomSettingsMemory).toHaveBeenCalledTimes(1);
  });

  it("房主改题型：防抖 400 毫秒到点才发保存", async () => {
    render(<SongQuestionSettings snapshot={snapshot()} />);
    pickAnime();
    await act(() => vi.advanceTimersByTimeAsync(399));
    expect(sendCommand).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });

  it("房主连续改两项：防抖窗口内只发最后一次草稿", async () => {
    render(<SongQuestionSettings snapshot={snapshot()} />);
    pickAnime();
    await act(() => vi.advanceTimersByTimeAsync(200));
    fireEvent.click(screen.getByRole("radio", { name: "自动出题" }));
    await act(() => vi.advanceTimersByTimeAsync(400));

    expect(sendCommand).toHaveBeenCalledTimes(1);
    expect(sendCommand).toHaveBeenCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({ questionType: "anime", questionMode: "automatic" })
    );
  });

  it("单人模式照常保存，但不写多人房间的记忆", async () => {
    render(<SongQuestionSettings snapshot={snapshot()} solo />);
    pickAnime();
    await settle();

    expect(sendCommand).toHaveBeenCalledTimes(1);
    expect(updateRoomSettingsMemory).not.toHaveBeenCalled();
  });

  it("发送边界读 Store：草稿排好之后房间已离开等待阶段，就丢弃不发", async () => {
    render(<SongQuestionSettings snapshot={snapshot()} />);
    pickAnime();
    // 卸载与 props 都来不及更新的瞬间，Store 里的阶段已经变了。
    act(() => {
      useSonGuessrStore.setState({ snapshot: songSnapshot({ phase: "playing" }) });
    });
    await settle();

    expect(sendCommand).not.toHaveBeenCalled();
    expect(updateRoomSettingsMemory).not.toHaveBeenCalled();
  });

  it("Store 里已是另一间房：同样丢弃", async () => {
    render(<SongQuestionSettings snapshot={snapshot()} />);
    pickAnime();
    act(() => {
      useSonGuessrStore.setState({ snapshot: songSnapshot({ roomId: "OTHER", phase: "waiting" }) });
    });
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("发送被拒：弹出服务端给的原因，被拒的值不写进建房记忆", async () => {
    sendCommand.mockRejectedValueOnce({ code: "BAD", message: "设置不合法" });
    render(<SongQuestionSettings snapshot={snapshot()} />);
    pickAnime();
    await settle();

    expect(showToast).toHaveBeenCalledWith("设置不合法", "error");
    expect(updateRoomSettingsMemory).not.toHaveBeenCalled();
  });

  it("只读（非房主）：不保存也不写记忆", async () => {
    render(
      <SettingsReadOnly readOnly>
        <SongQuestionSettings snapshot={snapshot()} />
        <SongGameSettings snapshot={snapshot()} />
        <SongRoomSettings snapshot={snapshot()} />
      </SettingsReadOnly>
    );
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
    expect(updateRoomSettingsMemory).not.toHaveBeenCalled();
  });

  it("只读只认外层的只读上下文：取值跟随快照而不是首次渲染的草稿", () => {
    const view = render(
      <SettingsReadOnly readOnly>
        <SongQuestionSettings snapshot={snapshot()} />
      </SettingsReadOnly>
    );
    expect(screen.getByText("听歌识曲")).toBeInTheDocument();

    view.rerender(
      <SettingsReadOnly readOnly>
        <SongQuestionSettings
          snapshot={songSnapshot({
            phase: "waiting",
            settings: { ...snapshot().settings, questionType: "anime" },
          })}
        />
      </SettingsReadOnly>
    );
    expect(screen.getByText("听歌识番")).toBeInTheDocument();
  });

  it("猜测设置：改开关防抖保存，记在 game 名下", async () => {
    render(<SongGameSettings snapshot={snapshot()} />);
    fireEvent.click(screen.getByRole("switch", { name: "显示歌词" }));
    await settle();

    expect(sendCommand).toHaveBeenCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({ showLyrics: false })
    );
    expect(updateRoomSettingsMemory).toHaveBeenCalledWith("song", expect.any(Function));
  });

  it("猜测设置：其他版本也算对缺省关闭，打开后随猜测设置保存", async () => {
    render(<SongGameSettings snapshot={snapshot()} />);
    const toggle = screen.getByRole("switch", { name: "其他版本也算对" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    await settle();

    expect(sendCommand).toHaveBeenCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({ allowOtherVersions: true })
    );
  });

  it("猜测设置：听歌识番不显示其他版本也算对", () => {
    render(
      <SongGameSettings
        snapshot={songSnapshot({
          phase: "waiting",
          settings: songSettings({ questionType: "anime" }),
        })}
      />
    );
    expect(screen.queryByRole("switch", { name: "其他版本也算对" })).not.toBeInTheDocument();
  });

  it("房间设置：私密房间还没有密码时先不保存，填了密码才提交", async () => {
    render(<SongRoomSettings snapshot={snapshot()} />);
    fireEvent.click(screen.getByRole("switch", { name: "私密房间" }));
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("房间密码"), { target: { value: "abc123" } });
    await settle();
    expect(sendCommand).toHaveBeenCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({ visibility: "private", password: "abc123" })
    );
    // 名称与口令不进建房记忆：记下的只有「旁观可见答案」这一项。
    const written = vi
      .mocked(updateRoomSettingsMemory)
      .mock.calls.map(([, patch]) => (patch as (current: null) => unknown)(null));
    expect(JSON.stringify(written)).not.toContain("abc123");
    expect(written).toEqual([{ room: { spectatorsSeeAnswers: false } }]);
  });

  it("房间设置：旁观可见答案缺省关闭，打开后保存并记入 room 名下", async () => {
    render(<SongRoomSettings snapshot={snapshot()} />);
    const toggle = screen.getByRole("switch", { name: "旁观者可见答案" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    await settle();

    expect(sendCommand).toHaveBeenCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({ spectatorsSeeAnswers: true })
    );
    const patch = vi.mocked(updateRoomSettingsMemory).mock.calls.at(-1)![1] as (
      current: null
    ) => unknown;
    expect(patch(null)).toEqual({ room: { spectatorsSeeAnswers: true } });
  });

  it("房间设置：旧快照没有这个字段时按关闭显示；非房主只读，不保存也不写记忆", async () => {
    const legacy = snapshot();
    delete (legacy.settings as { spectatorsSeeAnswers?: boolean }).spectatorsSeeAnswers;
    render(
      <SettingsReadOnly readOnly>
        <SongRoomSettings snapshot={legacy} />
      </SettingsReadOnly>
    );
    // 只读态不出开关，只显示取值；字段缺席按「关闭」显示。
    expect(screen.queryByRole("switch", { name: "旁观者可见答案" })).not.toBeInTheDocument();
    expect(screen.getByText("旁观者可见答案")).toBeInTheDocument();
    expect(screen.getAllByText("关闭").length).toBeGreaterThan(0);
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
    expect(updateRoomSettingsMemory).not.toHaveBeenCalled();
  });
});

describe("番剧筛选的数值界限", () => {
  it("作品数量与年份范围都取共享契约的界限", () => {
    const anime = songSnapshot({
      phase: "waiting",
      settings: songSettings({ questionMode: "automatic", questionType: "anime" }),
    });
    useSonGuessrStore.setState({ snapshot: anime });
    render(<SongQuestionSettings snapshot={anime} />);

    const limit = screen.getByRole("spinbutton", { name: "作品数量（部）" });
    expect(limit).toHaveAttribute("aria-valuemin", String(SONG_SUBJECT_LIMIT_BOUNDS.min));
    expect(limit).toHaveAttribute("aria-valuemax", String(SONG_SUBJECT_LIMIT_BOUNDS.max));
    for (const name of ["年份范围起始", "年份范围结束"]) {
      const year = screen.getByRole("spinbutton", { name });
      expect(year).toHaveAttribute("aria-valuemin", String(SUBJECT_YEAR_BOUNDS.min));
      expect(year).toHaveAttribute("aria-valuemax", String(SUBJECT_YEAR_BOUNDS.max));
    }
  });
});

describe("歌曲题库筛选", () => {
  const pick = { id: "netease:321", title: "海风", artist: "歌手甲" };
  const excludedPlaylist = { id: "netease:42", name: "暂时跳过", songCount: 2 };
  const auto = (count = 0) =>
    songSnapshot({
      selectedSongCount: count,
      settings: songSettings({ questionMode: "automatic" }),
    });

  it("搜索选曲只发送必要字段，屏蔽可与点选并用并分别取消", async () => {
    const searchMusic = vi
      .fn()
      .mockResolvedValue([{ ...pick, album: "不应写入", pictureUrl: "https://example.com/cover" }]);
    const resolvePlaylist = vi.fn().mockResolvedValue(excludedPlaylist);
    useSonGuessrStore.setState({ searchMusic, resolvePlaylist });
    render(<SongQuestionSettings snapshot={auto()} />);
    const input = screen.getByRole("combobox", { name: "搜索歌曲" });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "海风" } });
    await settle();
    expect(searchMusic).toHaveBeenCalledWith("海风");
    fireEvent.click(screen.getByRole("option", { name: /海风/ }));
    fireEvent.change(screen.getByPlaceholderText("要排除的歌单链接或 ID"), {
      target: { value: "42" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "屏蔽" }));
    });
    await settle();
    expect(resolvePlaylist).toHaveBeenCalledWith("42");
    expect(sendCommand).toHaveBeenLastCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({
        autoFilters: {
          playlist: undefined,
          artists: [],
          minPopularity: 0,
          selectedSongs: [pick],
          excludedPlaylist,
        },
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "移除歌曲 海风" }));
    fireEvent.click(screen.getByRole("button", { name: "取消屏蔽歌单" }));
    await settle();
    expect(sendCommand).toHaveBeenLastCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({
        autoFilters: expect.objectContaining({ selectedSongs: [], excludedPlaylist: undefined }),
      })
    );
  });

  it("重连先到数量后到明细不会回写，房主修改其他设置仍保留歌曲", async () => {
    const room = auto(1);
    render(<SongQuestionSettings snapshot={room} />);
    expect(screen.getByRole("status")).toHaveTextContent("正在同步选曲");
    act(() => {
      useSonGuessrStore.setState({
        privateState: songPrivate({ playerId: room.hostPlayerId, selectedSongs: [pick] }),
      });
    });
    await settle();
    expect(screen.getByRole("button", { name: "移除歌曲 海风" })).toBeInTheDocument();
    expect(sendCommand).not.toHaveBeenCalled();
    pickAnime();
    await settle();
    expect(sendCommand).toHaveBeenCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({
        autoFilters: expect.objectContaining({ selectedSongs: [pick] }),
      })
    );
  });

  it("只读面板和局中摘要仅展示选曲数，不误标默认热歌榜", async () => {
    const room = auto(1);
    render(
      <SettingsReadOnly readOnly>
        <SongQuestionSettings snapshot={room} />
        <SongAutoFilterSummary snapshot={room} />
      </SettingsReadOnly>
    );
    expect(screen.getAllByText("已选 1 首")).toHaveLength(2);
    expect(screen.queryByText(/热歌榜/)).toBeNull();
    expect(songSettingsSummary(room).question).toContain("已选 1 首");
    expect(screen.queryByRole("combobox", { name: "搜索歌曲" })).toBeNull();
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
  });
});
