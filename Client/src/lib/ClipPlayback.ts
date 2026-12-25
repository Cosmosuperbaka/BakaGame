import { clipVolume } from "@/lib/ClipFade";

/** 一段歌这会儿的样子：`idle` 是浏览器要人先点一下才肯出声，`paused` 是放到一半停着。 */
export type ClipCue = "loading" | "error" | "idle" | "paused" | "playing" | "completed";

/** 放的是哪一段；没有终点就放到曲终。 */
export interface ClipRange {
  startSeconds: number;
  endSeconds?: number;
}

/** 有些浏览器一直缓冲却不报错：连着这么久等不到声音，就按放不出来处理。 */
export const AUDIO_STALL_MS = 8_000;

/** 缓冲区与片段边界的对齐容差（秒）：与片段内纠偏的容差同档。 */
const BUFFER_EDGE_TOLERANCE = 0.25;

/** `MediaError` 的规范定值，单独写出是因为测试环境没有 `MediaError` 全局。 */
const MEDIA_ERR_NETWORK = 2;

/**
 * 出了错却不碍事：只是拉不到后面的数据（例如上游地址到期），而这一段已经全在缓冲区里，照常能放完。
 * 没有终点时按整首算，时长未知就不算；解码错误会让播放管线停下，缓冲得再全也放不了。
 */
export function survivesError(
  audio: HTMLAudioElement,
  { startSeconds, endSeconds }: ClipRange
): boolean {
  const end = endSeconds ?? audio.duration;
  if (audio.error?.code !== MEDIA_ERR_NETWORK || !Number.isFinite(end)) return false;
  const { buffered } = audio;
  for (let index = 0; index < buffered.length; index += 1) {
    if (
      buffered.start(index) <= startSeconds + BUFFER_EDGE_TOLERANCE &&
      buffered.end(index) >= end - BUFFER_EDGE_TOLERANCE
    ) {
      return true;
    }
  }
  return false;
}

export interface ClipEnvelope {
  /** 设置音量乘上片段包络，按给定播放头计算，不写回元素。 */
  volumeAt(currentSeconds: number): number;
  /** 按元素当前播放头立即写一次包络音量。 */
  apply(): void;
  /**
   * 起逐帧循环，帧体返回 false 时不再续排。终点判定与播放门槛留在调用方：
   * 正式播放在 timeupdate 里判终点，试听逐帧判，两种粒度在这里不统一。
   */
  start(onFrame: () => boolean): void;
  /** 只取消还没执行的帧；停播后音量写不写回、写多少由调用方决定。 */
  stop(): void;
}

/** 片段播放的音量包络循环：正式播放与出题试听共用，不依赖 React。 */
export function createClipEnvelope(
  getAudio: () => HTMLAudioElement | null,
  getVolume: () => number,
  getRange: () => ClipRange
): ClipEnvelope {
  let frameId: number | null = null;
  const volumeAt = (currentSeconds: number) => {
    const { startSeconds, endSeconds } = getRange();
    return clipVolume(getVolume(), currentSeconds, startSeconds, endSeconds);
  };
  const apply = () => {
    const audio = getAudio();
    if (audio) audio.volume = volumeAt(audio.currentTime);
  };
  return {
    volumeAt,
    apply,
    start(onFrame) {
      if (frameId !== null) cancelAnimationFrame(frameId);
      const tick = () => {
        if (onFrame()) frameId = requestAnimationFrame(tick);
      };
      frameId = requestAnimationFrame(tick);
    },
    stop() {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
    },
  };
}
