import { act, renderHook } from "@testing-library/react";
import { ORPCError } from "@orpc/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SongReplayAudio } from "@bakagame/shared";
import { matchReplay, songReplayAudio } from "@/stories/fixtures/Replay";
import { stubMediaPlayback } from "@/test/Media";
import { useReplaySong } from "./UseReplaySong";

const songAudio = vi.hoisted(() => vi.fn());
vi.mock("@/lib/Api", async (actual) => ({
  ...(await actual<typeof import("@/lib/Api")>()),
  api: { replays: { songAudio } },
}));

const { replay } = matchReplay("song");
type Input = Parameters<typeof useReplaySong>[1];
const START: Input = { match: replay, index: 0, hasSong: true, scene: "opening", running: true };

let media: ReturnType<typeof stubMediaPlayback>;

async function mount(patch: Partial<Input> = {}) {
  let props = { ...START, ...patch };
  const audio = document.createElement("audio");
  const ref = { current: audio };
  const view = renderHook((input: Input) => useReplaySong(ref, input), { initialProps: props });
  await act(async () => {});
  return {
    audio,
    sound: view.result,
    unmount: view.unmount,
    move: async (next: Partial<Input>) => {
      props = { ...props, ...next };
      view.rerender(props);
      await act(async () => {});
    },
  };
}
/** 每次取歌都是一份新的答复，和真的接口一样。 */
const answer = (patch: Partial<SongReplayAudio> = {}) =>
  songAudio.mockImplementation(async () => songReplayAudio(patch));

const emit = (audio: HTMLAudioElement, type: string) =>
  act(async () => {
    audio.dispatchEvent(new Event(type));
  });
const asked = () => songAudio.mock.calls.map(([input]) => input as { number: number });

beforeEach(() => {
  media = stubMediaPlayback();
  songAudio.mockReset();
  answer();
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("开场不出声，猜的时候放当时那一段，揭晓后换成副歌", async () => {
  const { audio, move } = await mount();
  expect(asked()).toEqual([{ id: replay.id, number: 1, fresh: false }]);
  expect(audio.src).toContain("data:audio/wav");
  expect(media.play).not.toHaveBeenCalled();

  await move({ scene: "playing" });
  expect(media.play).toHaveBeenCalledTimes(1);
  expect(audio.currentTime).toBe(69);
  await move({ scene: "result" });
  expect(media.play).toHaveBeenCalledTimes(2);
  expect(audio.currentTime).toBe(60);
  // 揭晓时先把下一回合的地址要来。
  expect(asked().map(({ number }) => number)).toEqual([1, 2]);
});

it.each<[string, Partial<SongReplayAudio>, number, number]>([
  ["没记下片段的旧回合一直放副歌", { clip: null }, 60, 60],
  ["副歌也不知道在哪就从头放", { clip: null, chorus: null }, 0, 0],
  ["只是不知道副歌时，揭晓后从头放", { chorus: null }, 69, 0],
])("%s", async (_, patch, playing, result) => {
  answer(patch);
  const { audio, move } = await mount({ scene: "playing" });
  expect(audio.currentTime).toBe(playing);
  await move({ scene: "result" });
  expect(audio.currentTime).toBe(result);
});

it("放映停下声音也停，接着走就接着放", async () => {
  const { sound, move } = await mount({ scene: "playing" });
  media.pause.mockClear();
  await move({ running: false });
  expect(media.pause).toHaveBeenCalled();
  expect(sound.current.cue).toBe("paused");
  await move({ running: true });
  expect(media.play).toHaveBeenCalledTimes(2);
});

it("切走标签页就停，回来接着放", async () => {
  const { sound } = await mount({ scene: "playing" });
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(sound.current.cue).toBe("paused");
  visibility.mockReturnValue("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(media.play).toHaveBeenCalledTimes(2);
});

it("放不出来先悄悄换一条地址，再不行才给重试", async () => {
  const { audio, sound } = await mount({ scene: "playing" });
  answer({ url: "https://music.example.com/fresh.mp3" });
  await emit(audio, "error");
  expect(asked().at(-1)).toMatchObject({ number: 1, fresh: true });
  expect(audio.src).toBe("https://music.example.com/fresh.mp3");
  expect(sound.current.cue).not.toBe("error");

  await emit(audio, "error");
  expect(songAudio).toHaveBeenCalledTimes(2);
  expect(sound.current.cue).toBe("error");
  await act(async () => sound.current.retry());
  expect(asked().at(-1)).toMatchObject({ fresh: true });
  expect(sound.current.cue).not.toBe("error");
});

it("取不到歌时说明原因，重试是照原样再取一次", async () => {
  songAudio.mockRejectedValueOnce(
    new ORPCError("SONG_UNAVAILABLE", { status: 503, message: "这首歌现在放不出来" })
  );
  const { sound } = await mount({ scene: "playing" });
  expect(sound.current).toMatchObject({ cue: "error", trouble: "这首歌现在放不出来", song: null });
  await act(async () => sound.current.retry());
  expect(asked().at(-1)).toMatchObject({ number: 1, fresh: false });
  expect(sound.current).toMatchObject({ trouble: "", song: songReplayAudio() });
});

it("断网时没有原因可说", async () => {
  songAudio.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const { sound } = await mount({ scene: "playing" });
  expect(sound.current).toMatchObject({ cue: "error", trouble: "" });
});

it("换了回合，上一首的状态不冒充这一首", async () => {
  const { audio, sound, move } = await mount({ scene: "playing" });
  await emit(audio, "playing");
  expect(sound.current.cue).toBe("playing");
  songAudio.mockReturnValue(new Promise(() => {}));
  await move({ index: 1, scene: "opening" });
  expect(sound.current).toMatchObject({ cue: "loading", song: null });
  expect(audio.hasAttribute("src")).toBe(false);
});

it("记录里没有歌就不去取", async () => {
  await mount({ hasSong: false, scene: "playing" });
  expect(songAudio).not.toHaveBeenCalled();
  expect(media.play).not.toHaveBeenCalled();
});

it("回放开着时底下的房间不出声，晚加载好的也一样；离开后不再管它，自己也停下", async () => {
  const room = document.body.appendChild(document.createElement("audio"));
  const hush = vi.fn();
  room.pause = hush;
  const { audio, unmount } = await mount({ scene: "playing" });
  expect(hush).toHaveBeenCalledTimes(1);
  room.dispatchEvent(new Event("play"));
  expect(hush).toHaveBeenCalledTimes(2);
  expect(audio.hasAttribute("src")).toBe(true);
  unmount();
  room.dispatchEvent(new Event("play"));
  expect(hush).toHaveBeenCalledTimes(2);
  expect(audio.hasAttribute("src")).toBe(false);
  room.remove();
});
