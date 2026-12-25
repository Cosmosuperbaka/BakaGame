import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AUDIO_STALL_MS, type ClipCue } from "@/lib/ClipPlayback";
import { fakeAudio } from "@/test/Media";
import { createSongDeck } from "./SongDeck";

const CLIP = { startSeconds: 69, endSeconds: 84 };
const CHORUS = { startSeconds: 60, endSeconds: 90 };

function mount() {
  const kit = fakeAudio();
  let cue: ClipCue | undefined;
  const deck = createSongDeck(kit.audio, (next) => {
    cue = next;
  });
  deck.load("https://music.example.com/a.mp3");
  /** 走到这一秒，浏览器随即报一次进度。 */
  const reach = (second: number) => {
    kit.audio.currentTime = second;
    kit.emit("timeupdate");
  };
  return { ...kit, deck, reach, cue: () => cue };
}

const blocked = () => new DOMException("要先点一下", "NotAllowedError");
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("从这一段的开头放到终点，放完停住不循环；点一下才从头再放", () => {
  const { deck, audio, media, play, emit, reach, cue } = mount();
  deck.cue(CLIP);
  expect(audio.currentTime).toBe(69);
  expect(cue()).toBe("paused");
  deck.resume();
  emit("playing");
  expect(cue()).toBe("playing");
  reach(83.9);
  expect(cue()).toBe("playing");
  reach(84);
  expect(cue()).toBe("completed");
  expect(media.paused).toBe(true);
  expect(audio.currentTime).toBe(69);

  deck.pause();
  deck.resume();
  expect(play).toHaveBeenCalledTimes(1);
  expect(cue()).toBe("completed");
  deck.play();
  expect(play).toHaveBeenCalledTimes(2);
});

it("没有终点的一段放到曲终", () => {
  const { deck, emit, reach, cue } = mount();
  deck.cue({ startSeconds: 0 });
  deck.resume();
  emit("playing");
  reach(200);
  expect(cue()).toBe("playing");
  emit("ended");
  expect(cue()).toBe("completed");
});

it("停下再接着放，从停下的地方走", () => {
  const { deck, audio, media, emit, reach, cue } = mount();
  deck.cue(CLIP);
  deck.resume();
  emit("playing");
  reach(75);
  deck.pause();
  expect(media.paused).toBe(true);
  expect(cue()).toBe("paused");
  deck.resume();
  expect(media.paused).toBe(false);
  expect(audio.currentTime).toBe(75);
});

it("浏览器自己停下时如实显示；停下又马上接着放，迟到的停止不作数", () => {
  const { deck, media, emit, cue } = mount();
  deck.cue(CLIP);
  deck.resume();
  emit("playing");
  emit("pause");
  expect(cue()).toBe("playing");
  media.paused = true;
  emit("pause");
  expect(cue()).toBe("paused");
});

it("加载前定下的起点没被认下时，认得时长后再落一次", () => {
  const { deck, audio, emit } = mount();
  deck.cue(CLIP);
  audio.currentTime = 0;
  emit("loadedmetadata");
  expect(audio.currentTime).toBe(69);
});

it("浏览器要人先点一下才肯出声：给出播放，点了就放", async () => {
  const { deck, play, emit, cue } = mount();
  play.mockRejectedValueOnce(blocked());
  deck.cue(CLIP);
  deck.resume();
  await settle();
  expect(cue()).toBe("idle");
  deck.play();
  emit("playing");
  expect(cue()).toBe("playing");
});

it("停下之后，先前那次起播的结果不算数", async () => {
  const { deck, play, cue } = mount();
  play.mockRejectedValueOnce(blocked());
  deck.cue(CLIP);
  deck.resume();
  deck.pause();
  await settle();
  expect(cue()).toBe("paused");
});

it("同一段正放着就接着放；放完了再给一次才从头来", () => {
  const { deck, audio, play, emit, reach, cue } = mount();
  deck.cue(CHORUS);
  deck.resume();
  emit("playing");
  reach(70);
  deck.cue({ ...CHORUS });
  expect(audio.currentTime).toBe(70);
  expect(cue()).toBe("playing");
  deck.cue(CLIP);
  expect(audio.currentTime).toBe(69);
  expect(cue()).toBe("paused");

  deck.resume();
  emit("playing");
  reach(84);
  deck.cue({ ...CLIP });
  expect(cue()).toBe("paused");
  deck.resume();
  expect(play).toHaveBeenCalledTimes(3);
});

it("不该有声音的时候不放，按了键盘上的播放键也停回去", () => {
  const { deck, media, play, emit } = mount();
  deck.cue(null);
  deck.resume();
  expect(play).not.toHaveBeenCalled();
  media.paused = false;
  emit("playing");
  expect(media.paused).toBe(true);
});

it("一直等不到数据算放不出来；数据还在来就接着等", () => {
  const { deck, media, emit, cue } = mount();
  media.readyState = HTMLMediaElement.HAVE_NOTHING;
  deck.cue(CLIP);
  deck.resume();
  expect(cue()).toBe("loading");
  vi.advanceTimersByTime(AUDIO_STALL_MS - 1);
  emit("progress");
  vi.advanceTimersByTime(AUDIO_STALL_MS - 1);
  expect(cue()).toBe("loading");
  vi.advanceTimersByTime(1);
  expect(cue()).toBe("error");
  // 迟到的声音照样接手。
  emit("playing");
  expect(cue()).toBe("playing");
});

it("停着的时候不计卡住的时间", () => {
  const { deck, media, cue } = mount();
  media.readyState = HTMLMediaElement.HAVE_NOTHING;
  deck.cue(CLIP);
  deck.resume();
  deck.pause();
  vi.advanceTimersByTime(AUDIO_STALL_MS * 2);
  expect(cue()).toBe("paused");
});

it("歌坏了换一段也放不出来，重新加载才好", () => {
  const { deck, media, play, emit, cue } = mount();
  deck.cue(CLIP);
  media.error = { code: 4 };
  emit("error");
  expect(cue()).toBe("error");
  deck.cue(CHORUS);
  deck.resume();
  expect(cue()).toBe("error");
  expect(play).not.toHaveBeenCalled();
  deck.load("https://music.example.com/b.mp3");
  deck.cue(CHORUS);
  deck.resume();
  expect(play).toHaveBeenCalledTimes(1);
});

it("只是拉不到后面的数据、这一段已经缓冲齐，不算坏", () => {
  const { deck, audio, media, emit, cue } = mount();
  deck.cue(CLIP);
  deck.resume();
  emit("playing");
  let until = 84;
  Object.defineProperty(audio, "buffered", {
    get: () => ({ length: 1, start: () => 60, end: () => until }),
  });
  media.error = { code: 2 };
  emit("error");
  expect(cue()).toBe("playing");
  until = 80;
  emit("error");
  expect(cue()).toBe("error");
});

it("拆掉之后停下、松开地址，不再理会事件", () => {
  const { deck, audio, media, emit, cue } = mount();
  deck.cue(CLIP);
  deck.resume();
  emit("playing");
  deck.dispose();
  expect(media.paused).toBe(true);
  expect(audio.hasAttribute("src")).toBe(false);
  emit("ended");
  expect(cue()).toBe("playing");
});
