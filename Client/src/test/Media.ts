import { vi } from "vitest";

/** jsdom 没有媒体管线，调用播放相关的方法只会报「未实现」：换成什么也不做的替身，事件由用例自己派发。 */
export function stubMediaPlayback() {
  const { prototype } = HTMLMediaElement;
  return {
    load: vi.spyOn(prototype, "load").mockImplementation(() => {}),
    play: vi.spyOn(prototype, "play").mockResolvedValue(undefined),
    pause: vi.spyOn(prototype, "pause").mockImplementation(() => {}),
  };
}

/** 一个听话的播放元素：放、停、加载改自己的状态，就绪度与出错由用例摆好。 */
export function fakeAudio() {
  const audio = document.createElement("audio");
  const media = {
    readyState: HTMLMediaElement.HAVE_ENOUGH_DATA as number,
    paused: true,
    error: null as { code: number } | null,
  };
  for (const key of ["readyState", "paused", "error"] as const)
    Object.defineProperty(audio, key, { configurable: true, get: () => media[key] });
  const play = vi.spyOn(audio, "play").mockImplementation(async () => {
    media.paused = false;
  });
  vi.spyOn(audio, "pause").mockImplementation(() => {
    media.paused = true;
  });
  const load = vi.spyOn(audio, "load").mockImplementation(() => {
    media.paused = true;
    media.error = null;
  });
  return { audio, media, play, load, emit: (type: string) => audio.dispatchEvent(new Event(type)) };
}
