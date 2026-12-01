import type { SongClipPreview, SongLyricLine } from "@bakagame/shared";
import {
  clamp,
  LYRIC_CLIP_TAIL_MS,
  lyricLeadMs,
  lyricSungEnd,
  SONG_CLIP_MIN_MS,
} from "@bakagame/shared/values";

/** 毫秒转 `分:秒.十分位`，时间轴与歌词行共用一种读数。 */
export function formatClipTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const minutes = Math.floor(safe / 60_000);
  const seconds = (safe % 60_000) / 1_000;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}

/** 上游缺少歌曲时长时，以最后一句歌词的结束时间加预留余量作为时间轴长度。 */
export function resolveClipDuration(song: SongClipPreview): number {
  const lastLyricEnd = song.lyrics.reduce((max, line) => Math.max(max, line.endTime), 0);
  const fallback = Math.max(lastLyricEnd + 30_000, 60_000);
  const raw = song.durationMs && song.durationMs > 0 ? song.durationMs : fallback;
  return Math.max(raw, SONG_CLIP_MIN_MS);
}

/** 将起止限制在歌曲时长内，并保留可提交的最短片段。 */
export function clampClipRange(start: number, end: number, domain: number): [number, number] {
  const maxStart = Math.max(0, domain - SONG_CLIP_MIN_MS);
  const nextStart = clamp(Math.round(start), 0, maxStart);
  const nextEnd = clamp(Math.round(end), nextStart + SONG_CLIP_MIN_MS, domain);
  return [nextStart, nextEnd];
}

/** 上游给了完整副歌区间时，换算成可提交的片段；缺终点或区间不成立时返回 null。 */
export function chorusRange(song: SongClipPreview, domain: number): [number, number] | null {
  const chorus = song.chorus;
  if (!chorus || chorus.endTime === undefined) return null;
  const { startTime, endTime } = chorus;
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) return null;
  return clampClipRange(startTime, endTime, domain);
}

/**
 * 点选歌词得到的音频区间：与自动切片同一套留白。
 *
 * 片段两端有渐入渐出，起止贴着唱词会把首尾的字吞进淡入淡出里；所以起点按上一句结束时间留
 * 提前量，终点在唱完后留出渐出的余量。
 */
export function lineSpanRange(
  lyrics: readonly SongLyricLine[],
  first: SongLyricLine,
  last: SongLyricLine,
  domain: number
): [number, number] {
  const start = first.time - lyricLeadMs(lyrics, first.time);
  const end = Math.max(lyricSungEnd(last) + LYRIC_CLIP_TAIL_MS, start + SONG_CLIP_MIN_MS);
  return clampClipRange(start, end, domain);
}

/** 优先采用服务端建议区间，缺少建议时从副歌或首句歌词确定初始片段。 */
export function defaultClipRange(song: SongClipPreview): [number, number] {
  const domain = resolveClipDuration(song);
  const suggested = song.suggestedClip;
  if (suggested) {
    return clampClipRange(suggested.startTime, suggested.endTime, domain);
  }
  const chorusStart = song.chorus?.startTime;
  const firstLine = song.lyrics[0]?.time;
  const rawStart =
    chorusStart !== undefined && Number.isFinite(chorusStart) && chorusStart >= 0
      ? chorusStart
      : (firstLine ?? 0);
  const start = clamp(Math.round(rawStart), 0, domain - SONG_CLIP_MIN_MS);
  const chorusEnd = song.chorus?.endTime;
  const rawEnd = chorusEnd !== undefined && chorusEnd > start ? chorusEnd : start + 15_000;
  return clampClipRange(start, rawEnd, domain);
}

/** 选段时长的读数：保留一位小数的秒。 */
export const formatClipLength = (ms: number) => `${(Math.max(0, ms) / 1_000).toFixed(1)} 秒`;
