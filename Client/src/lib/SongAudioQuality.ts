import { isSongAudioQualityPreference } from "@bakagame/shared/values";
import type { SongAudioQuality, SongAudioQualityPreference } from "@bakagame/shared";
import { notifyPreferencesChanged } from "@/lib/PreferenceBus";
import { localStore } from "@/lib/SafeStorage";
import { SONG_AUDIO_QUALITY_KEY } from "@/lib/Storage";

/** 大小按四分钟整曲估算。可变码率、压缩比和声道配置各不相同，不代表本回合实际下载量。 */
export interface SongAudioQualityOption {
  value: SongAudioQualityPreference;
  label: string;
  spec: string;
  size: string;
}

export const AUDIO_QUALITY_OPTIONS = [
  { value: "auto", label: "自动", spec: "默认档", size: "4–10 MB" },
  { value: "standard", label: "标准", spec: "128 kbps", size: "3.8 MB" },
  { value: "higher", label: "较高", spec: "192 kbps", size: "5.8 MB" },
  { value: "exhigh", label: "极高", spec: "320 kbps · HQ", size: "9.6 MB" },
  { value: "lossless", label: "无损", spec: "FLAC · SQ", size: "25–35 MB" },
  { value: "hires", label: "Hi-Res", spec: "24 bit", size: "45–80 MB" },
  { value: "master", label: "母带", spec: "超清 · 臻品", size: "70–120 MB" },
  { value: "spatial", label: "空间音频", spec: "自动择优", size: "20–80 MB" },
] as const satisfies readonly SongAudioQualityOption[];

export const qualityOption = (value: SongAudioQualityPreference): SongAudioQualityOption =>
  AUDIO_QUALITY_OPTIONS.find((option) => option.value === value)!;

/** 具体空间制式归在同一偏好下，菜单不泄露出题平台。 */
export const qualityGroup = (actual: SongAudioQuality): SongAudioQualityPreference =>
  isSongAudioQualityPreference(actual) ? actual : "spatial";

export const DEFAULT_AUDIO_QUALITY: SongAudioQualityPreference = "auto";

/** 只采用认得的存档；缺失、被改坏或来自旧版本的值一律回到「自动」。 */
export function readSavedAudioQuality(): SongAudioQualityPreference {
  const saved = localStore.get(SONG_AUDIO_QUALITY_KEY);
  if (isSongAudioQualityPreference(saved)) return saved;
  if (saved !== null) localStore.remove(SONG_AUDIO_QUALITY_KEY);
  return DEFAULT_AUDIO_QUALITY;
}

export function saveAudioQuality(value: SongAudioQualityPreference): void {
  if (localStore.get(SONG_AUDIO_QUALITY_KEY) === value) return;
  if (localStore.set(SONG_AUDIO_QUALITY_KEY, value)) notifyPreferencesChanged();
}

/**
 * 每档预期的编码，用来在请求之前判断这台设备解不解得了。网易云的沉浸环绕声与臻音全景声
 * 编码随声道类型变化，事先说不准，留空：拿到地址后按回执里的格式再判一次，播放失败也会回退。
 */
const EXPECTED_MIME: Partial<Record<SongAudioQuality, string>> = {
  standard: "audio/mpeg",
  higher: 'audio/mp4; codecs="mp4a.40.2"',
  exhigh: "audio/mpeg",
  lossless: "audio/flac",
  hires: "audio/flac",
  master: "audio/flac",
  effect: "audio/flac",
  dolby: 'audio/mp4; codecs="ec-3"',
};

/** 上游回执里的文件格式到媒体类型。认不出的格式不拦，交给播放结果判定。 */
const FORMAT_MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/mp4",
  mp4: "audio/mp4",
  ogg: "audio/ogg",
  ec3: 'audio/mp4; codecs="ec-3"',
  eac3: 'audio/mp4; codecs="ec-3"',
};

/** 同一页面里解码能力不会变：每种媒体类型只问浏览器一次。 */
const playableMime = new Map<string, boolean>();

const canPlayMime = (mime: string | undefined): boolean => {
  if (!mime || typeof document === "undefined") return true;
  let playable = playableMime.get(mime);
  if (playable === undefined) {
    try {
      playable = document.createElement("audio").canPlayType(mime) !== "";
    } catch {
      playable = true;
    }
    playableMime.set(mime, playable);
  }
  return playable;
};

/** 这台设备能不能解这一档。主流浏览器都能原生解 FLAC；杜比全景声要系统带解码器，多数电脑没有。 */
export const canDecodeQuality = (quality: SongAudioQuality): boolean =>
  // 同一档因平台不同，较高档可能是 AAC 或 MP3，拿到回执后再按实际编码筛选。
  canPlayMime(EXPECTED_MIME[quality]) || (quality === "higher" && canPlayMime(FORMAT_MIME.mp3));

export const canDecodeFormat = (quality: SongAudioQuality, format: string | undefined): boolean =>
  quality === "dolby" ? canDecodeQuality("dolby") : canPlayMime(format && FORMAT_MIME[format]);
