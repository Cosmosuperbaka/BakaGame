import { useCallback, useEffect, useSyncExternalStore } from "react";
import { clamp } from "@bakagame/shared/values";
import { notifyPreferencesChanged, onPreferencesApplied } from "@/lib/PreferenceBus";
import { createSignal } from "@/lib/Signal";
import { SONG_VOLUME_KEY } from "@/lib/Storage";

export const DEFAULT_SONG_VOLUME = 0.65;

const changed = createSignal();
/** 浏览器禁用本地存储（隐身沙箱等）时存不下来，只在这一页里记着。 */
let unsaved: number | null = null;

/** 只采用 0–1 之间的有效存档；缺失、空串、无法解析或越界时用默认音量。 */
function readVolume(): number {
  if (unsaved !== null) return unsaved;
  try {
    const saved = window.localStorage.getItem(SONG_VOLUME_KEY);
    const value = saved ? Number(saved) : Number.NaN;
    return value >= 0 && value <= 1 ? value : DEFAULT_SONG_VOLUME;
  } catch {
    return DEFAULT_SONG_VOLUME;
  }
}

function writeVolume(volume: number) {
  const value = String(volume);
  let stale: boolean;
  try {
    stale = window.localStorage.getItem(SONG_VOLUME_KEY) !== value;
    if (stale) window.localStorage.setItem(SONG_VOLUME_KEY, value);
    unsaved = null;
  } catch {
    stale = false;
    unsaved = volume;
  }
  changed.emit();
  if (stale) notifyPreferencesChanged();
}

const subscribe = (listener: () => void) => {
  const stops = [changed.subscribe(listener), onPreferencesApplied(listener)];
  return () => {
    for (const stop of stops) stop();
  };
};

/** 猜歌的播放音量：房间与盖在它上面的回放调的是同一份，登录后随账号同步。 */
export function useSongVolume() {
  const volume = useSyncExternalStore(subscribe, readVolume);
  // 存档缺失或无效时，把实际采用的音量写回去。
  useEffect(() => writeVolume(volume), [volume]);
  const setVolume = useCallback((next: number) => writeVolume(clamp(next, 0, 1)), []);
  return [volume, setVolume] as const;
}
