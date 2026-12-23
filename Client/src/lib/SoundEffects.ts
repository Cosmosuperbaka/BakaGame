import actionRequiredUrl from "@/assets/sounds/actionRequired.mp3";
import chatMessageUrl from "@/assets/sounds/chatMessage.mp3";
import roundStartUrl from "@/assets/sounds/roundStart.mp3";
import { createExternalStore } from "@/lib/ExternalStore";
import { captureClientLog } from "@/lib/Sentry";

/** 可播放的音效。新增时在渲染脚本里补一段曲谱，再把成品登记进 `SOURCES`。 */
export type SoundName = "roundStart" | "actionRequired" | "chatMessage";

/** 与音效开关共用；刷新后保持上一次选择。 */
export const SOUND_STORAGE_KEY = "bakagame:sound";
/** 提示音音量（0–1 的字符串）；默认满音量，即成品本身的响度。 */
export const SOUND_VOLUME_STORAGE_KEY = "bakagame:sound-volume";

const DEFAULT_VOLUME = 1;

/**
 * 真实乐器录音的成品，曲谱、混音与响度都在 `scripts/render-sound-cues.mjs` 里，
 * 这里不再调音。走 Web Audio 解码播放，不用 `<audio>`：不占媒体会话，
 * 也不会和猜歌的播放器互相打断。
 */
const SOURCES: Record<SoundName, string> = {
  roundStart: roundStartUrl,
  actionRequired: actionRequiredUrl,
  chatMessage: chatMessageUrl,
};

const GESTURE_EVENTS = ["pointerdown", "keydown", "touchend"] as const;

const enabled = createExternalStore(true);
const volume = createExternalStore(DEFAULT_VOLUME);
let context: AudioContext | null = null;
let gestureArmed = false;
let primed = false;
let activeTeardown: (() => void) | null = null;
let stateListener: (() => void) | null = null;
const buffers = new Map<SoundName, AudioBuffer>();
const loading = new Set<SoundName>();

function readStoredEnabled(): boolean {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, value));
}

function readStoredVolume(): number {
  try {
    const stored = window.localStorage.getItem(SOUND_VOLUME_STORAGE_KEY);
    if (stored === null) return DEFAULT_VOLUME;
    return clampVolume(Number(stored));
  } catch {
    return DEFAULT_VOLUME;
  }
}

export const getSoundEnabled = enabled.get;

export const getSoundVolume = volume.get;

export const useSoundEnabled = enabled.use;

export const useSoundVolume = volume.use;

function onFirstInteraction(): void {
  unlock();
}

function armGestureUnlock(): void {
  if (gestureArmed || typeof window === "undefined") return;
  gestureArmed = true;
  for (const event of GESTURE_EVENTS) {
    window.addEventListener(event, onFirstInteraction, { passive: true });
  }
}

function detachGestureUnlock(): void {
  if (!gestureArmed) return;
  gestureArmed = false;
  for (const event of GESTURE_EVENTS) window.removeEventListener(event, onFirstInteraction);
}

/** 在用户手势里播一帧静音，兼容仍要求实际播放过才解锁的 Safari。 */
function primeContext(ctx: AudioContext): void {
  if (primed) return;
  primed = true;
  try {
    const source = ctx.createBufferSource();
    source.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // 静音帧只是唤醒手段，失败不影响后续播放。
  }
}

function attachContextState(ctx: AudioContext): void {
  stateListener = () => {
    if (context !== ctx) return;
    if (ctx.state === "running") {
      detachGestureUnlock();
      return;
    }
    if (ctx.state === "closed") {
      context = null;
      primed = false;
    }
    if (enabled.get()) armGestureUnlock();
  };
  ctx.addEventListener("statechange", stateListener);
}

function ensureContext(): AudioContext | null {
  if (context?.state === "closed") {
    context = null;
    primed = false;
  }
  if (context) return context;
  try {
    const Ctor = window.AudioContext;
    if (!Ctor) return null;
    const created = new Ctor();
    context = created;
    primed = false;
    attachContextState(created);
    primeContext(created);
    return created;
  } catch {
    context = null;
    return null;
  }
}

function resumeContext(): void {
  const ctx = context;
  if (!ctx || !enabled.get()) return;
  if (ctx.state === "running") {
    detachGestureUnlock();
    return;
  }
  void ctx.resume().then(
    () => {
      if (context !== ctx) return;
      if (ctx.state === "running") detachGestureUnlock();
      else if (enabled.get()) armGestureUnlock();
    },
    () => {
      if (context !== ctx) return;
      if (enabled.get()) armGestureUnlock();
    }
  );
}

/** 加载失败不在这里重试：下一次要播这个音时再取，断网期间不会空转。 */
async function loadSound(ctx: AudioContext, name: SoundName): Promise<void> {
  if (buffers.has(name) || loading.has(name)) return;
  loading.add(name);
  try {
    const response = await fetch(SOURCES[name]);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    buffers.set(name, await ctx.decodeAudioData(await response.arrayBuffer()));
  } catch (error) {
    captureClientLog("提示音加载失败", "warning", {
      sound: name,
      reason: error instanceof Error ? error.message : String(error),
    });
  } finally {
    loading.delete(name);
  }
}

/**
 * 只在用户交互里创建 AudioContext。创建或 resume 失败时不拆手势监听：
 * 下一次点击还能重试，不会永久静音。音频也等到这时才下载，不和首屏抢带宽。
 */
function unlock(): void {
  if (!enabled.get()) return;
  const ctx = ensureContext();
  if (!ctx) return;
  for (const name of Object.keys(SOURCES) as SoundName[]) void loadSound(ctx, name);
  resumeContext();
}

/** 播放一个音效。未解锁、已关闭、不支持、没加载好或上下文不在运行态时静默返回。 */
export function playSound(name: SoundName): void {
  if (!enabled.get() || volume.get() === 0) return;
  const ctx = context;
  if (!ctx || ctx.state !== "running") {
    // 挂起时排程只会在恢复后补播一条过期提示音；交给下一次用户手势重新解锁。
    armGestureUnlock();
    return;
  }
  const buffer = buffers.get(name);
  if (!buffer) {
    // 只补加载，不补播：等下载完再响，已经是一条过期的提示。
    void loadSound(ctx, name);
    return;
  }
  try {
    const output = ctx.createGain();
    output.gain.setValueAtTime(volume.get(), ctx.currentTime);
    output.connect(ctx.destination);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(output);
    source.start();
  } catch {
    // 上下文在播放途中被关闭等边缘情况：本次静默，不打断游戏流程。
  }
}

export function setSoundEnabled(next: boolean): void {
  enabled.write(next);
  try {
    window.localStorage.setItem(SOUND_STORAGE_KEY, next ? "1" : "0");
  } catch {
    // 隐私模式写不进去：本次会话仍然生效。
  }
  // 开关本身是用户交互，可在此时补建上下文。
  if (next) {
    armGestureUnlock();
    unlock();
  } else {
    detachGestureUnlock();
    if (context) void context.suspend().catch(() => {});
  }
  enabled.emit();
}

export function setSoundVolume(next: number): void {
  volume.write(clampVolume(next));
  try {
    window.localStorage.setItem(SOUND_VOLUME_STORAGE_KEY, String(volume.get()));
  } catch {
    // 隐私模式写不进去：本次会话仍然生效。
  }
  volume.emit();
}

/**
 * 挂上「首次交互」监听。必须早于 React 渲染调用，且这里不创建 AudioContext。
 * 返回停止函数；重复调用会先拆掉上一份监听。
 */
export function initSoundEffects(): () => void {
  if (typeof window === "undefined") return () => {};
  activeTeardown?.();
  enabled.write(readStoredEnabled());
  volume.write(readStoredVolume());
  if (enabled.get()) armGestureUnlock();

  const onVisibilityChange = () => {
    if (document.visibilityState !== "visible" || !enabled.get()) return;
    if (!context) return;
    if (context.state === "running") {
      detachGestureUnlock();
      return;
    }
    resumeContext();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  const teardown = () => {
    detachGestureUnlock();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    const current = context;
    context = null;
    primed = false;
    buffers.clear();
    if (current) {
      if (stateListener) current.removeEventListener("statechange", stateListener);
      void current.close().catch(() => {});
    }
    stateListener = null;
    if (activeTeardown === teardown) activeTeardown = null;
  };
  activeTeardown = teardown;
  return teardown;
}
