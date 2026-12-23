import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getSoundEnabled,
  getSoundVolume,
  initSoundEffects,
  playSound,
  setSoundEnabled,
  setSoundVolume,
  SOUND_STORAGE_KEY,
  SOUND_VOLUME_STORAGE_KEY,
} from "@/lib/SoundEffects";

class FakeParam {
  setValueAtTime = vi.fn();
}

class FakeGain {
  gain = new FakeParam();
  connect = vi.fn();
}

class FakeBufferSource {
  buffer: AudioBuffer | null = null;
  connect = vi.fn();
  start = vi.fn();
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  static initialState: AudioContextState = "running";
  static blockResume = false;

  state: AudioContextState;
  currentTime = 0;
  destination = {} as AudioDestinationNode;
  sampleRate = 48_000;
  gains: FakeGain[] = [];
  sources: FakeBufferSource[] = [];
  resumeCalls = 0;
  suspendCalls = 0;
  closeCalls = 0;
  private listeners = new Set<() => void>();

  constructor() {
    this.state = FakeAudioContext.initialState;
    FakeAudioContext.instances.push(this);
  }

  addEventListener(type: string, listener: () => void) {
    if (type === "statechange") this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: () => void) {
    if (type === "statechange") this.listeners.delete(listener);
  }

  private fireStateChange() {
    for (const listener of this.listeners) listener();
  }

  createGain() {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }

  createBuffer() {
    return {} as AudioBuffer;
  }

  /** 解码结果带上来源地址，断言时能认出播的是哪一段。 */
  decodeAudioData = (data: ArrayBuffer) =>
    Promise.resolve({ url: new TextDecoder().decode(data) } as unknown as AudioBuffer);

  /** 已经播出的提示音名，不含解锁用的静音帧。 */
  get played(): string[] {
    return this.sources.flatMap(({ buffer, start }) => {
      const url = (buffer as unknown as { url?: string } | null)?.url;
      return url && start.mock.calls.length > 0 ? [url.replace(/^.*\/(\w+)\.mp3.*$/, "$1")] : [];
    });
  }

  createBufferSource() {
    const source = new FakeBufferSource();
    this.sources.push(source);
    return source;
  }

  resume = () => {
    this.resumeCalls += 1;
    if (FakeAudioContext.blockResume) return Promise.reject(new Error("blocked"));
    this.state = "running";
    this.fireStateChange();
    return Promise.resolve();
  };

  suspend = () => {
    this.suspendCalls += 1;
    this.state = "suspended";
    this.fireStateChange();
    return Promise.resolve();
  };

  close = () => {
    this.closeCalls += 1;
    this.state = "closed";
    this.fireStateChange();
    return Promise.resolve();
  };
}

const fetchSound = vi.fn((url: string) =>
  Promise.resolve(new Response(new TextEncoder().encode(url)))
);

const stubAudio = () => {
  vi.stubGlobal("AudioContext", FakeAudioContext as unknown as typeof AudioContext);
  vi.stubGlobal("fetch", fetchSound);
};

const press = () => window.dispatchEvent(new Event("pointerdown"));

/** 等在途的下载与解码落定。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 首次点击并等三段音频就绪。 */
async function unlockAndLoad(): Promise<FakeAudioContext> {
  press();
  await settle();
  return FakeAudioContext.instances[0]!;
}

let stop: (() => void) | null = null;

beforeEach(() => {
  FakeAudioContext.instances = [];
  FakeAudioContext.initialState = "running";
  FakeAudioContext.blockResume = false;
  fetchSound.mockClear();
  window.localStorage.clear();
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("sound effects", () => {
  it("首次手势之前不建上下文也不下载，之后每段只下载一次", async () => {
    stubAudio();
    stop = initSoundEffects();

    playSound("roundStart");
    expect(FakeAudioContext.instances).toHaveLength(0);
    expect(fetchSound).not.toHaveBeenCalled();

    const ctx = await unlockAndLoad();
    expect(ctx.state).toBe("running");
    expect(fetchSound).toHaveBeenCalledTimes(3);

    playSound("roundStart");
    playSound("actionRequired");
    playSound("chatMessage");
    playSound("chatMessage");
    expect(ctx.played).toEqual(["roundStart", "actionRequired", "chatMessage", "chatMessage"]);
    expect(fetchSound).toHaveBeenCalledTimes(3);
  });

  it("没加载好时本次不响，加载完也不补播过期的提示", async () => {
    stubAudio();
    stop = initSoundEffects();
    press();
    const ctx = FakeAudioContext.instances[0]!;

    playSound("actionRequired");
    await settle();
    expect(ctx.played).toEqual([]);

    playSound("actionRequired");
    expect(ctx.played).toEqual(["actionRequired"]);
  });

  it("下载失败后，下一次要播时重新取", async () => {
    stubAudio();
    stop = initSoundEffects();
    fetchSound.mockImplementationOnce(() => Promise.reject(new TypeError("offline")));
    fetchSound.mockImplementationOnce(() => Promise.resolve(new Response(null, { status: 503 })));
    const ctx = await unlockAndLoad();

    playSound("roundStart");
    playSound("actionRequired");
    playSound("chatMessage");
    expect(ctx.played).toEqual(["chatMessage"]);

    await settle();
    playSound("roundStart");
    playSound("actionRequired");
    expect(ctx.played).toEqual(["chatMessage", "roundStart", "actionRequired"]);
  });

  it("keeps retrying after a blocked resume instead of going permanently silent", async () => {
    FakeAudioContext.initialState = "suspended";
    FakeAudioContext.blockResume = true;
    stubAudio();
    stop = initSoundEffects();

    const ctx = await unlockAndLoad();
    expect(ctx.state).toBe("suspended");
    expect(ctx.resumeCalls).toBeGreaterThan(0);

    playSound("roundStart");
    expect(ctx.played).toEqual([]);

    FakeAudioContext.blockResume = false;
    press();
    expect(ctx.state).toBe("running");
    playSound("roundStart");
    expect(ctx.played).toEqual(["roundStart"]);
  });

  it("drops sounds while suspended and resumes on visibility change", async () => {
    stubAudio();
    stop = initSoundEffects();
    const ctx = await unlockAndLoad();

    playSound("actionRequired");
    expect(ctx.played).toHaveLength(1);

    await ctx.suspend();
    playSound("actionRequired");
    expect(ctx.played).toHaveLength(1);

    document.dispatchEvent(new Event("visibilitychange"));
    expect(ctx.state).toBe("running");
    playSound("actionRequired");
    expect(ctx.played).toHaveLength(2);
  });

  it("persists the global toggle and silences playback while off", async () => {
    stubAudio();
    stop = initSoundEffects();
    const ctx = await unlockAndLoad();

    setSoundEnabled(false);
    expect(window.localStorage.getItem(SOUND_STORAGE_KEY)).toBe("0");
    expect(ctx.suspendCalls).toBeGreaterThan(0);
    playSound("chatMessage");
    expect(ctx.played).toEqual([]);

    setSoundEnabled(true);
    expect(window.localStorage.getItem(SOUND_STORAGE_KEY)).toBe("1");
    expect(ctx.resumeCalls).toBeGreaterThan(0);
    playSound("chatMessage");
    expect(ctx.played).toEqual(["chatMessage"]);
  });

  it("落盘的键名与取值格式固定：开关是 0/1，音量是十进制串", () => {
    stubAudio();
    stop = initSoundEffects();

    setSoundEnabled(false);
    setSoundVolume(0.25);
    expect(window.localStorage.getItem("bakagame:sound")).toBe("0");
    expect(window.localStorage.getItem("bakagame:sound-volume")).toBe("0.25");

    setSoundEnabled(true);
    setSoundVolume(2);
    expect(window.localStorage.getItem("bakagame:sound")).toBe("1");
    expect(window.localStorage.getItem("bakagame:sound-volume")).toBe("1");
  });

  it("关着提示音进来的玩家不建上下文，也不下载音频", async () => {
    stubAudio();
    window.localStorage.setItem(SOUND_STORAGE_KEY, "0");
    stop = initSoundEffects();

    expect(getSoundEnabled()).toBe(false);
    press();
    await settle();
    playSound("roundStart");
    expect(FakeAudioContext.instances).toHaveLength(0);
    expect(fetchSound).not.toHaveBeenCalled();
  });

  it("stays silent when Web Audio is unavailable", () => {
    vi.stubGlobal("AudioContext", undefined);
    stop = initSoundEffects();
    expect(() => {
      press();
      playSound("roundStart");
    }).not.toThrow();
  });

  it("persists the cue volume and applies it to the output gain", async () => {
    stubAudio();
    stop = initSoundEffects();
    const ctx = await unlockAndLoad();

    expect(getSoundVolume()).toBe(1);
    setSoundVolume(0.5);
    expect(window.localStorage.getItem(SOUND_VOLUME_STORAGE_KEY)).toBe("0.5");
    playSound("roundStart");
    expect(ctx.gains[0]!.gain.setValueAtTime).toHaveBeenCalledWith(0.5, 0);
    expect(ctx.sources.at(-1)!.connect).toHaveBeenCalledWith(ctx.gains[0]);

    setSoundVolume(0);
    playSound("roundStart");
    expect(ctx.played).toHaveLength(1);

    setSoundVolume(2);
    expect(getSoundVolume()).toBe(1);
    setSoundVolume(-1);
    expect(getSoundVolume()).toBe(0);
  });

  it("restores a stored volume before the first sound", async () => {
    stubAudio();
    window.localStorage.setItem(SOUND_VOLUME_STORAGE_KEY, "0.4");
    stop = initSoundEffects();
    const ctx = await unlockAndLoad();

    expect(getSoundVolume()).toBe(0.4);
    playSound("roundStart");
    expect(ctx.gains[0]!.gain.setValueAtTime).toHaveBeenCalledWith(0.4, 0);
  });
});
