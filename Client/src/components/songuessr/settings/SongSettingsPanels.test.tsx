import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsReadOnly } from "@/components/common/room/settings/Layout";
import { updateRoomSettingsMemory } from "@/lib/RoomSettingsMemory";
import { useSonGuessrStore } from "@/stores/UseSonGuessrStore";
import { deferred } from "@/test/Deferred";
import { songSettings, songSnapshot } from "@/stories/fixtures/SonGuessr";
import {
  SONG_PLAYLIST_LIMIT,
  SONG_SUBJECT_LIMIT_BOUNDS,
  SUBJECT_YEAR_BOUNDS,
} from "@bakagame/shared/values";
import type { SongPlaylistInfo } from "@bakagame/shared";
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

describe("出题歌单和屏蔽歌单", () => {
  const excludedPlaylist = { id: "42", name: "暂时跳过", songCount: 2 };
  const playlist = { id: "99", name: "旅行日记", songCount: 30 };
  const extra = { id: "qq:99", name: "另一张", songCount: 19 };
  const blocked = { id: "qq:42", name: "纯音乐", songCount: 7 };
  const auto = (playlists = [playlist], excludedPlaylists: SongPlaylistInfo[] = []) =>
    songSnapshot({
      settings: songSettings({
        questionMode: "automatic",
        autoFilters: {
          playlists,
          artists: [],
          minPopularity: 0,
          excludedPlaylists,
        },
      }),
    });

  const field = (name: string) => screen.getByRole("textbox", { name });
  const button = (name: string) => screen.getByRole("button", { name });
  const add = async (id: string, excluded = false) => {
    const input = field(excluded ? "屏蔽歌单" : "出题歌单");
    fireEvent.change(input, { target: { value: id } });
    await act(async () => {
      fireEvent.click(button(excluded ? "屏蔽" : "添加"));
    });
  };

  it("连续添加两组，分别移除首项，自动保存和下次建房都只保留余下选择", async () => {
    const resolvePlaylist = vi
      .fn()
      .mockResolvedValueOnce(playlist)
      .mockResolvedValueOnce(extra)
      .mockResolvedValueOnce(excludedPlaylist)
      .mockResolvedValueOnce(blocked);
    useSonGuessrStore.setState({ resolvePlaylist });
    render(<SongQuestionSettings snapshot={auto([])} />);
    expect(screen.getByText(/未设歌单和歌手/)).toBeInTheDocument();
    await add("99");
    expect(field("出题歌单")).toHaveValue("");
    await add("qq:99");
    await add("42", true);
    await add("qq:42", true);
    expect(field("屏蔽歌单")).toHaveValue("");
    expect(screen.queryByText(/未设歌单和歌手/)).toBeNull();
    await settle();
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith(
      "song.room.updateSettings",
      expect.objectContaining({
        autoFilters: {
          playlists: [playlist, extra],
          excludedPlaylists: [excludedPlaylist, blocked],
          artists: [],
          minPopularity: 0,
        },
      })
    );
    fireEvent.click(button("移除歌单 旅行日记"));
    fireEvent.click(button("取消屏蔽歌单 暂时跳过"));
    await settle();
    const filters = {
      playlists: [extra],
      excludedPlaylists: [blocked],
      artists: [],
      minPopularity: 0,
    };
    expect(sendCommand).toHaveBeenLastCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({ autoFilters: filters })
    );
    const patch = vi.mocked(updateRoomSettingsMemory).mock.calls.at(-1)![1];
    expect(patch(null)).toMatchObject({ question: { autoFilters: filters } });
  });

  it("重复和读取失败都保留原选择，不会触发保存", async () => {
    const resolvePlaylist = vi
      .fn()
      .mockResolvedValueOnce(playlist)
      .mockResolvedValueOnce(excludedPlaylist)
      .mockRejectedValueOnce(new Error("无法读取歌单"));
    useSonGuessrStore.setState({ resolvePlaylist });
    render(<SongQuestionSettings snapshot={auto([playlist], [excludedPlaylist])} />);
    await add("https://music.example.com/playlist?id=99");
    expect(field("出题歌单")).toHaveAccessibleDescription(/已添加这个歌单/);
    await add("42", true);
    expect(field("屏蔽歌单")).toHaveAccessibleDescription(/已屏蔽这个歌单/);
    await add("bad");
    expect(field("出题歌单")).toHaveAccessibleDescription(/无法读取歌单/);
    expect(field("出题歌单")).toHaveValue("bad");
    expect(button("移除歌单 旅行日记")).toBeEnabled();
    expect(button("取消屏蔽歌单 暂时跳过")).toBeEnabled();
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("两组可同时读取，分别锁定本组，结果倒序到达也都保存", async () => {
    const pending = deferred<SongPlaylistInfo>();
    const resolvePlaylist = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(blocked);
    useSonGuessrStore.setState({ resolvePlaylist });
    render(<SongQuestionSettings snapshot={auto()} />);
    await add("qq:99");
    expect(field("出题歌单")).toBeDisabled();
    expect(button("读取中")).toBeDisabled();
    expect(button("移除歌单 旅行日记")).toBeDisabled();
    await add("qq:42", true);
    await act(async () => pending.resolve(extra));
    await settle();
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith(
      "song.room.updateSettings",
      expect.objectContaining({
        autoFilters: expect.objectContaining({
          playlists: [playlist, extra],
          excludedPlaylists: [blocked],
        }),
      })
    );
  });

  it("保存追加还没回执就删掉新歌单，最终仍保存最初的列表", async () => {
    const saving = deferred();
    sendCommand.mockReturnValueOnce(saving.promise);
    useSonGuessrStore.setState({ resolvePlaylist: vi.fn().mockResolvedValue(extra) });
    render(<SongQuestionSettings snapshot={auto()} />);
    await add("qq:99");
    await settle();
    fireEvent.click(button("移除歌单 另一张"));
    await act(async () => saving.resolve());
    await settle();
    expect(sendCommand.mock.calls.map(([, payload]) => payload.autoFilters.playlists)).toEqual([
      [playlist, extra],
      [playlist],
    ]);
  });

  it("两个上限独立，移除后本组恢复输入，同名歌单可按编号选择", () => {
    const full = Array.from({ length: SONG_PLAYLIST_LIMIT }, (_, i) => ({
      ...playlist,
      id: String(i + 1),
    }));
    render(<SongQuestionSettings snapshot={auto(full, full)} />);
    expect(field("出题歌单")).toBeDisabled();
    expect(field("屏蔽歌单")).toBeDisabled();
    fireEvent.click(button("移除歌单 旅行日记（1）"));
    expect(field("出题歌单")).toBeEnabled();
    expect(field("屏蔽歌单")).toBeDisabled();
    fireEvent.click(button("取消屏蔽歌单 旅行日记（2）"));
    expect(field("屏蔽歌单")).toBeEnabled();
  });

  it("自动出题保留歌手筛选，屏蔽与取消屏蔽不影响出题歌单", async () => {
    const resolvePlaylist = vi.fn().mockResolvedValue(excludedPlaylist);
    useSonGuessrStore.setState({ resolvePlaylist });
    render(<SongQuestionSettings snapshot={auto()} />);
    expect(screen.queryByRole("combobox", { name: "搜索歌曲" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "搜索歌手" })).toBeInTheDocument();
    fireEvent.change(field("屏蔽歌单"), {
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
          playlists: [playlist],
          artists: [],
          minPopularity: 0,
          excludedPlaylists: [excludedPlaylist],
        },
      })
    );
    fireEvent.click(button("取消屏蔽歌单 暂时跳过"));
    await settle();
    expect(sendCommand).toHaveBeenLastCalledWith(
      "song.room.updateSettings",
      expect.objectContaining({
        autoFilters: expect.objectContaining({ playlists: [playlist], excludedPlaylists: [] }),
      })
    );
  });

  it("歌单较多时局中只显示数量，展开可看每个名称", () => {
    const room = auto(
      [playlist, extra, { ...playlist, id: "11", name: "清晨" }],
      [excludedPlaylist, blocked]
    );
    render(<SongAutoFilterSummary snapshot={room} />);
    const toggle = screen.getByRole("button", { name: /3 个歌单 · 已屏蔽 2 个歌单/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("歌单 清晨")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText("歌单 清晨")).toBeInTheDocument();
    expect(screen.getByText("屏蔽歌单 纯音乐")).toBeInTheDocument();
  });

  it("只读面板和局中摘要展示两组歌单，不触发保存", async () => {
    const room = auto([playlist, extra], [excludedPlaylist, blocked]);
    render(
      <SettingsReadOnly readOnly>
        <SongQuestionSettings snapshot={room} />
        <SongAutoFilterSummary snapshot={room} />
      </SettingsReadOnly>
    );
    for (const item of [playlist, extra, excludedPlaylist, blocked]) {
      expect(screen.getByText(`${item.name} · ${item.songCount} 首`)).toBeInTheDocument();
    }
    expect(screen.getByText(`歌单 ${extra.name}`)).toBeInTheDocument();
    expect(screen.getByText(`屏蔽歌单 ${blocked.name}`)).toBeInTheDocument();
    expect(screen.queryByText(/热歌榜/)).toBeNull();
    expect(songSettingsSummary(room).question).toContain("2 个歌单");
    expect(songSettingsSummary(room).question).toContain("已屏蔽 2 个歌单");
    expect(screen.queryByRole("button", { name: /取消屏蔽歌单|移除歌单/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
  });
});
