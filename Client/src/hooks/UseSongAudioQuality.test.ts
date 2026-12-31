import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SonGuessrAudioQualityAck } from "@bakagame/shared";
import type { GameSendCommand } from "@/lib/GameWs";
import type { SonGuessrCommandMap } from "@/lib/SonGuessrWs";
import { canDecodeFormat, canDecodeQuality } from "@/lib/SongAudioQuality";
import { SONG_AUDIO_QUALITY_KEY } from "@/lib/Storage";
import { notifyPreferencesApplied } from "@/lib/PreferenceBus";
import * as telemetry from "@/lib/Sentry";
import { AUDIO_QUALITY_ACK_TIMEOUT_MS, useSongAudioQuality } from "./UseSongAudioQuality";

// jsdom 的 canPlayType 一律回空串：解码能力由各用例自己定。
vi.mock("@/lib/SongAudioQuality", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/SongAudioQuality")>()),
  canDecodeQuality: vi.fn(() => true),
  canDecodeFormat: vi.fn(() => true),
}));

const TICKET = "/api/songuessr/audio/1234/ticket-round-1";
const LOSSLESS = `${TICKET}?q=lossless`;

type Ack = SonGuessrAudioQualityAck | undefined;

/** 每次调用给一个可手动兑现的回执，模拟等服务端的那一段。 */
const deferredCommand = () => {
  const pending: Array<{
    payload: unknown;
    resolve: (ack: Ack) => void;
    reject: (error?: Error) => void;
  }> = [];
  const sendCommand = vi.fn(
    (_type: string, payload: unknown) =>
      new Promise<Ack>((resolve, reject) =>
        pending.push({ payload, resolve, reject: (error) => reject(error ?? new Error("断线")) })
      )
  );
  return {
    sendCommand: sendCommand as unknown as GameSendCommand<SonGuessrCommandMap>,
    calls: sendCommand,
    pending,
  };
};

const mount = (
  sendCommand: GameSendCommand<SonGuessrCommandMap>,
  initial: { roundNumber?: number; ticketUrl?: string } = { roundNumber: 1, ticketUrl: TICKET }
) =>
  renderHook(
    (props: { roundNumber?: number; ticketUrl?: string }) =>
      useSongAudioQuality({ roomId: "1234", sendCommand, ...props }),
    { initialProps: initial }
  );

describe("useSongAudioQuality", () => {
  beforeEach(() => {
    vi.mocked(canDecodeQuality).mockReturnValue(true);
    vi.mocked(canDecodeFormat).mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("选「自动」时直接用快照里的默认地址，不向服务端要别的档", () => {
    const { sendCommand, calls } = deferredCommand();
    const { result } = mount(sendCommand);
    expect(result.current.preference).toBe("auto");
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.pending).toBe(false);
    expect(result.current.state).toEqual({ kind: "default" });
    expect(calls).not.toHaveBeenCalled();
  });

  it("同房只有出错的听众改用标准档，下一曲仍从默认地址开始", async () => {
    const affected = deferredCommand();
    const other = deferredCommand();
    const { result, rerender } = mount(affected.sendCommand);
    const peer = mount(other.sendCommand);
    expect(result.current.reportSourceError("/old")).toBe(false);
    act(() => {
      expect(result.current.reportSourceError(TICKET)).toBe(true);
    });
    expect(result.current.pending).toBe(true);
    expect(result.current.audioUrl).toBeUndefined();
    expect(affected.pending[0]!.payload).toEqual({ roundNumber: 1, quality: "standard" });
    const standard = `${TICKET}?q=standard`;
    await act(async () =>
      affected.pending[0]!.resolve({ quality: "standard", audioUrl: standard })
    );
    expect(result.current.audioUrl).toBe(standard);
    expect(result.current.preference).toBe("auto");
    expect(window.localStorage.getItem(SONG_AUDIO_QUALITY_KEY)).toBeNull();
    expect(peer.result.current.audioUrl).toBe(TICKET);
    expect(other.calls).not.toHaveBeenCalled();
    rerender({ roundNumber: 2, ticketUrl: "/next" });
    expect(result.current.audioUrl).toBe("/next");
    expect(affected.calls).toHaveBeenCalledTimes(1);
  });

  it.each(["缺档", "超时", "拒绝", "不能解码", "加载失败"])(
    "备用文件%s时交还默认地址的换线流程，同一曲不来回重试",
    async (failure) => {
      vi.useFakeTimers();
      const { sendCommand, pending, calls } = deferredCommand();
      const { result } = mount(sendCommand);
      act(() => {
        expect(result.current.reportSourceError(TICKET)).toBe(true);
      });
      const standard = `${TICKET}?q=standard`;
      if (failure === "不能解码") vi.mocked(canDecodeFormat).mockReturnValue(false);
      await act(async () => {
        if (failure === "超时") vi.advanceTimersByTime(AUDIO_QUALITY_ACK_TIMEOUT_MS);
        else if (failure === "拒绝") pending[0]!.reject();
        else if (failure === "缺档") pending[0]!.resolve({ unavailable: true });
        else pending[0]!.resolve({ quality: "standard", audioUrl: standard });
      });
      if (failure === "加载失败") {
        act(() => {
          expect(result.current.reportSourceError(standard)).toBe(true);
        });
      }
      expect(result.current.pending).toBe(false);
      expect(result.current.audioUrl).toBe(TICKET);
      expect(result.current.reportSourceError(TICKET)).toBe(false);
      expect(calls).toHaveBeenCalledTimes(1);
      expect(result.current.preference).toBe("auto");
    }
  );

  it("默认文件出错后主动换档或换题，迟到的备用回执不能抢走播放", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result, rerender } = mount(sendCommand);
    act(() => {
      result.current.reportSourceError(TICKET);
    });
    act(() => result.current.setPreference("lossless"));
    expect(pending[1]!.payload).toEqual({ roundNumber: 1, quality: "lossless" });
    await act(async () => pending[1]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    await act(async () => pending[0]!.resolve({ quality: "standard", audioUrl: "/old" }));
    expect(result.current.audioUrl).toBe(LOSSLESS);
    act(() => result.current.setPreference("auto"));
    rerender({ roundNumber: 2, ticketUrl: "/next" });
    act(() => {
      result.current.reportSourceError("/next");
    });
    rerender({ roundNumber: 3, ticketUrl: "/third" });
    await act(async () =>
      pending[2]!.resolve({ quality: "standard", audioUrl: "/next?q=standard" })
    );
    expect(result.current.audioUrl).toBe("/third");
  });

  it("按最终取址结果统计备用请求与平台拒绝，不计入换曲前迟到的回执或任何地址", async () => {
    const count = vi.spyOn(telemetry, "countClientMetric").mockImplementation(() => {});
    try {
      const { sendCommand, pending } = deferredCommand();
      const { result, rerender } = mount(sendCommand);
      act(() => {
        result.current.reportSourceError(TICKET);
      });
      await act(async () =>
        pending[0]!.resolve({ quality: "standard", audioUrl: `${TICKET}?q=standard` })
      );
      act(() => result.current.setPreference("master"));
      await act(async () =>
        pending[1]!.reject(Object.assign(new Error("拒绝"), { code: "MUSIC_API_FAILED" }))
      );
      act(() => result.current.setPreference("lossless"));
      rerender({ roundNumber: 2, ticketUrl: "/next" });
      await act(async () => pending[2]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
      expect(count.mock.calls).toEqual([
        [
          "bakagame.song.audio_quality",
          1,
          { requested: "standard", backup: true, outcome: "resolved", actual: "standard" },
        ],
        [
          "bakagame.song.audio_quality",
          1,
          { requested: "master", backup: false, outcome: "platform", actual: "none" },
        ],
      ]);
    } finally {
      count.mockRestore();
    }
  });

  it("回合开头按存档的档位去要地址：回执之前不加载，拿到后换成那一档", async () => {
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "lossless");
    const { sendCommand, calls, pending } = deferredCommand();
    const { result } = mount(sendCommand);

    expect(calls).toHaveBeenCalledWith("song.game.audioQuality", {
      roundNumber: 1,
      quality: "lossless",
    });
    expect(result.current.pending).toBe(true);
    expect(result.current.audioUrl).toBeUndefined();
    expect(result.current.state).toEqual({ kind: "resolving", requested: "lossless" });

    await act(async () => {
      pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS, format: "flac" });
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.audioUrl).toBe(LOSSLESS);
    expect(result.current.state).toEqual({
      kind: "ready",
      requested: "lossless",
      actual: "lossless",
      format: "flac",
    });
  });

  it("上游降档时照实报实际档位", async () => {
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "master");
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    await act(async () => {
      pending[0]!.resolve({ quality: "exhigh", audioUrl: `${TICKET}?q=exhigh`, format: "mp3" });
    });
    expect(result.current.state).toMatchObject({
      kind: "ready",
      requested: "master",
      actual: "exhigh",
    });
    expect(result.current.audioUrl).toBe(`${TICKET}?q=exhigh`);
  });

  it.each([
    {
      label: "这首歌没有这一档",
      settle: (p: ReturnType<typeof deferredCommand>["pending"][0]) =>
        p.resolve({ unavailable: true }),
      reason: "unavailable",
    },
    {
      label: "回合已经换了",
      settle: (p: ReturnType<typeof deferredCommand>["pending"][0]) => p.resolve({ ignored: true }),
      reason: "unavailable",
    },
    {
      label: "请求失败",
      settle: (p: ReturnType<typeof deferredCommand>["pending"][0]) => p.reject(),
      reason: "failed",
    },
  ])("$label时回到默认地址", async ({ settle, reason }) => {
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "spatial");
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    await act(async () => {
      settle(pending[0]!);
    });
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.pending).toBe(false);
    expect(result.current.state).toEqual({ kind: "fallback", requested: "spatial", reason });
  });

  it("回执迟迟不来时先用默认地址开播，迟到的回执不再换档", async () => {
    vi.useFakeTimers();
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "hires");
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);

    await act(async () => {
      vi.advanceTimersByTime(AUDIO_QUALITY_ACK_TIMEOUT_MS);
    });
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.state).toEqual({
      kind: "fallback",
      requested: "hires",
      reason: "failed",
    });

    await act(async () => {
      pending[0]!.resolve({ quality: "hires", audioUrl: `${TICKET}?q=hires` });
    });
    expect(result.current.audioUrl).toBe(TICKET);
  });

  it("开局前选母带，本曲只到 Hi-Res 仍保存母带，下一首重试原档", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result, rerender } = mount(sendCommand, {});
    act(() => result.current.setPreference("master"));
    expect(pending).toHaveLength(0);
    rerender({ roundNumber: 1, ticketUrl: TICKET });
    expect(pending[0]!.payload).toEqual({ roundNumber: 1, quality: "master" });
    await act(async () => pending[0]!.resolve({ quality: "hires", audioUrl: `${TICKET}?q=hires` }));
    expect(result.current.preference).toBe("master");
    expect(result.current.audioUrl).toBe(`${TICKET}?q=hires`);
    expect(window.localStorage.getItem(SONG_AUDIO_QUALITY_KEY)).toBe("master");
    const next = "/api/songuessr/audio/1234/ticket-round-2";
    rerender({ roundNumber: 2, ticketUrl: next });
    expect(pending[1]!.payload).toEqual({ roundNumber: 2, quality: "master" });
    await act(async () => pending[1]!.resolve({ quality: "master", audioUrl: `${next}?q=master` }));
    expect(result.current.audioUrl).toBe(`${next}?q=master`);
  });

  it("空间音频跳过设备不支持的格式，回执的实际文件解不了就继续找可播档", async () => {
    vi.mocked(canDecodeQuality).mockImplementation((quality) => quality !== "dolby");
    vi.mocked(canDecodeFormat).mockImplementation((_, format) => format !== "ec3");
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "spatial");
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    expect(pending[0]!.payload).toEqual({ roundNumber: 1, quality: "spatial", exclude: ["dolby"] });
    await act(async () =>
      pending[0]!.resolve({
        quality: "vivid",
        format: "ec3",
        audioUrl: `${TICKET}?q=vivid`,
      })
    );
    expect(pending[1]!.payload).toEqual({
      roundNumber: 1,
      quality: "spatial",
      exclude: ["dolby", "vivid"],
    });
    expect(result.current.pending).toBe(true);
    await act(async () =>
      pending[1]!.resolve({ quality: "surround", audioUrl: `${TICKET}?q=surround` })
    );
    expect(result.current.state).toMatchObject({
      kind: "ready",
      requested: "spatial",
      actual: "surround",
    });
    expect(result.current.preference).toBe("spatial");
  });

  it("全部档位都无法解码时不发请求，保留偏好", () => {
    vi.mocked(canDecodeQuality).mockReturnValue(false);
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "master");
    const { sendCommand, calls } = deferredCommand();
    const { result } = mount(sendCommand);
    expect(calls).not.toHaveBeenCalled();
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.state).toEqual({
      kind: "fallback",
      requested: "master",
      reason: "unsupported",
    });
  });

  it("快速换档只采用最后一份回执，切回自动后迟到的回执不接管播放", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    act(() => result.current.setPreference("master"));
    act(() => result.current.setPreference("lossless"));
    await act(async () => pending[1]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    await act(async () =>
      pending[0]!.resolve({ quality: "master", audioUrl: `${TICKET}?q=master` })
    );
    expect(result.current.audioUrl).toBe(LOSSLESS);
    act(() => result.current.setPreference("spatial"));
    expect(result.current.audioUrl).toBe(LOSSLESS);
    act(() => result.current.setPreference("auto"));
    await act(async () => pending[2]!.resolve({ quality: "vivid", audioUrl: `${TICKET}?q=vivid` }));
    expect(result.current.audioUrl).toBe(TICKET);
  });

  it("回合中途换档：新档到手之前接着放手上这一档，不停下来", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    expect(result.current.audioUrl).toBe(TICKET);

    act(() => result.current.setPreference("lossless"));
    expect(window.localStorage.getItem(SONG_AUDIO_QUALITY_KEY)).toBe("lossless");
    expect(result.current.state).toEqual({ kind: "resolving", requested: "lossless" });
    expect(result.current.pending).toBe(false);
    expect(result.current.audioUrl).toBe(TICKET);

    await act(async () => {
      pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS, format: "flac" });
    });
    expect(result.current.audioUrl).toBe(LOSSLESS);

    // 换回「自动」就回到默认地址，不再发请求。
    act(() => result.current.setPreference("auto"));
    expect(result.current.audioUrl).toBe(TICKET);
    expect(pending).toHaveLength(1);
  });

  it.each(["MUSIC_API_FAILED", "MUSIC_API_RATE_LIMITED"])(
    "平台请求失败（%s）时不中断现有档位，下一曲重试偏好",
    async (code) => {
      const { sendCommand, pending, calls } = deferredCommand();
      const { result, rerender } = mount(sendCommand);
      act(() => result.current.setPreference("lossless"));
      await act(async () => pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
      act(() => result.current.setPreference("master"));
      await act(async () => pending[1]!.reject(Object.assign(new Error("平台请求失败"), { code })));
      expect(result.current.audioUrl).toBe(LOSSLESS);
      expect(result.current.state).toEqual({
        kind: "fallback",
        requested: "master",
        actual: "lossless",
        reason: "platform",
      });
      expect(result.current.preference).toBe("master");
      expect(window.localStorage.getItem(SONG_AUDIO_QUALITY_KEY)).toBe("master");
      expect(calls).toHaveBeenCalledTimes(2);
      rerender({ roundNumber: 2, ticketUrl: "/next" });
      expect(result.current.audioUrl).toBeUndefined();
      expect(pending[2]!.payload).toEqual({ roundNumber: 2, quality: "master" });
    }
  );

  it("新档缺失时保留旧档，旧档后来也播放失败才用默认地址，不重复请求缺失档", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    act(() => result.current.setPreference("lossless"));
    await act(async () => pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    act(() => result.current.setPreference("master"));
    await act(async () => pending[1]!.resolve({ unavailable: true }));
    expect(result.current.audioUrl).toBe(LOSSLESS);
    act(() => {
      expect(result.current.reportSourceError(LOSSLESS)).toBe(true);
    });
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.state).toMatchObject({ kind: "fallback", reason: "unavailable" });
    expect(pending).toHaveLength(2);
  });

  it("新文件解码失败且其他档位取不到，恢复之前可播的文件", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    act(() => result.current.setPreference("lossless"));
    await act(async () => pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    act(() => result.current.setPreference("master"));
    const master = `${TICKET}?q=master`;
    await act(async () => pending[1]!.resolve({ quality: "master", audioUrl: master }));
    act(() => {
      expect(result.current.reportSourceError(master)).toBe(true);
    });
    await act(async () => pending[2]!.reject());
    expect(result.current.audioUrl).toBe(LOSSLESS);
    expect(result.current.state).toMatchObject({ kind: "fallback", actual: "lossless" });
  });

  it("正在换档时当前文件出错，即使新档也失败也不能切回坏文件", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    act(() => result.current.setPreference("lossless"));
    await act(async () => pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    act(() => result.current.setPreference("master"));
    act(() => {
      expect(result.current.reportSourceError(LOSSLESS)).toBe(true);
    });
    await act(async () => pending.at(-1)!.reject());
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.state).toMatchObject({ kind: "fallback", reason: "failed" });
  });

  it("切回自动后再选原档，不复用上一次失败的回执", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    act(() => result.current.setPreference("lossless"));
    await act(async () => pending[0]!.reject());
    act(() => result.current.setPreference("auto"));
    act(() => result.current.setPreference("lossless"));
    expect(result.current.state).toEqual({ kind: "resolving", requested: "lossless" });
    expect(result.current.audioUrl).toBe(TICKET);
    await act(async () => pending[1]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    expect(result.current.audioUrl).toBe(LOSSLESS);
  });

  it("云同步换档与手动换档一样，回执返回前保留正在播放的地址", async () => {
    const { sendCommand, pending } = deferredCommand();
    const { result } = mount(sendCommand);
    act(() => {
      window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "lossless");
      notifyPreferencesApplied();
    });
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.pending).toBe(false);
    await act(async () => pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    expect(result.current.audioUrl).toBe(LOSSLESS);
  });

  it("下一回合重新要这一档；回合开头没有可放的就等回执", async () => {
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "lossless");
    const { sendCommand, calls, pending } = deferredCommand();
    const { result, rerender } = mount(sendCommand);
    await act(async () => {
      pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS });
    });

    const nextTicket = "/api/songuessr/audio/1234/ticket-round-2";
    rerender({ roundNumber: 2, ticketUrl: nextTicket });
    expect(calls).toHaveBeenLastCalledWith("song.game.audioQuality", {
      roundNumber: 2,
      quality: "lossless",
    });
    expect(result.current.pending).toBe(true);
    expect(result.current.audioUrl).toBeUndefined();

    // 两回合之间没有歌要放：不要地址，也不算等待。
    rerender({ roundNumber: undefined, ticketUrl: undefined });
    expect(result.current.pending).toBe(false);
    expect(result.current.state).toEqual({ kind: "default" });
  });

  it("播放失败只在本曲排除实际档，不把自选档故障上报为默认地址失效", async () => {
    window.localStorage.setItem(SONG_AUDIO_QUALITY_KEY, "spatial");
    const { sendCommand, pending } = deferredCommand();
    const { result, rerender } = mount(sendCommand);
    await act(async () => pending[0]!.resolve({ quality: "lossless", audioUrl: LOSSLESS }));
    expect(result.current.reportSourceError(TICKET)).toBe(false);
    act(() => {
      expect(result.current.reportSourceError(LOSSLESS)).toBe(true);
    });
    expect(result.current.reportSourceError(LOSSLESS)).toBe(true);
    expect(pending[1]!.payload).toEqual({
      roundNumber: 1,
      quality: "spatial",
      exclude: ["lossless"],
    });
    const lower = `${TICKET}?q=exhigh`;
    await act(async () => pending[1]!.resolve({ quality: "exhigh", audioUrl: lower }));
    expect(result.current.audioUrl).toBe(lower);
    expect(result.current.reportSourceError(LOSSLESS)).toBe(false);
    act(() => {
      expect(result.current.reportSourceError(lower)).toBe(true);
    });
    expect(pending[2]!.payload).toEqual({
      roundNumber: 1,
      quality: "spatial",
      exclude: ["lossless", "exhigh"],
    });
    await act(async () => pending[2]!.resolve({ unavailable: true }));
    expect(result.current.audioUrl).toBe(TICKET);
    expect(result.current.preference).toBe("spatial");
    rerender({ roundNumber: 2, ticketUrl: "/api/songuessr/audio/1234/ticket-round-2" });
    expect(pending[3]!.payload).toEqual({ roundNumber: 2, quality: "spatial" });
  });
});
