import { useCallback, useEffect, useState } from "react";
import type {
  SongAudioQuality,
  SongAudioQualityPreference,
  SongAudioQualityRequest,
} from "@bakagame/shared";
import { songAudioCandidates } from "@bakagame/shared/values";
import { errorCode } from "@/lib/ErrorMessage";
import type { GameSendCommand } from "@/lib/GameWs";
import { onPreferencesApplied } from "@/lib/PreferenceBus";
import { countClientMetric } from "@/lib/Sentry";
import type { SonGuessrCommandMap } from "@/lib/SonGuessrWs";
import {
  canDecodeFormat,
  canDecodeQuality,
  readSavedAudioQuality,
  saveAudioQuality,
} from "@/lib/SongAudioQuality";

/** 等服务端回执的上限：超时就先用默认档开播，不让一档音质拖住整回合。 */
export const AUDIO_QUALITY_ACK_TIMEOUT_MS = 6_000;

type FallbackReason = "unavailable" | "unsupported" | "failed" | "platform";

/**
 * 本回合音质的状态，给音量条上的选单读：
 * - `default`：用的是装题时取好的默认档（选了「自动」，或现在没有在放的歌）；
 * - `resolving`：正在向服务端要选中的那一档；
 * - `ready`：拿到了，`actual` 是实际档位（上游可能降档）；
 * - `fallback`：这一档暂时用不上，继续放原档或默认档。按回执区分缺档、设备不支持、平台和播放故障。
 */
export type SongAudioQualityState =
  | { kind: "default" }
  | { kind: "resolving"; requested: SongAudioQualityRequest }
  | { kind: "ready"; requested: SongAudioQualityRequest; actual: SongAudioQuality; format?: string }
  | {
      kind: "fallback";
      requested: SongAudioQualityRequest;
      reason: FallbackReason;
      actual?: SongAudioQuality;
    };

/** 备用只试一次小文件，拿不到就及时交还原有的刷新与重试流程。 */
const BACKUP_ACK_TIMEOUT_MS = 2_500;

const NO_EXCLUSIONS: readonly SongAudioQuality[] = [];

type Resolution =
  | { key: string; kind: "ready"; url: string; actual: SongAudioQuality; format?: string }
  | { key: string; kind: "fallback"; reason: FallbackReason };

interface HeldFile {
  roundKey: string;
  url: string;
  actual?: SongAudioQuality;
}

function playablePreviousFile(
  held: HeldFile | null,
  roundKey: string | null,
  rejected: readonly SongAudioQuality[]
) {
  if (held?.roundKey !== roundKey || !held.actual || rejected.includes(held.actual)) return;
  return held;
}

export interface SongAudioQualityOptions {
  roomId: string;
  /** 现在该放的那一段属于第几回合；猜题与结算同一回合，共用同一档。 */
  roundNumber?: number;
  /** 快照里的站内播放地址（默认档）。没有就是现在没有歌要放。 */
  ticketUrl?: string;
  sendCommand: GameSendCommand<SonGuessrCommandMap>;
}

/**
 * 玩家自选的播放音质：记住偏好（随云同步），每回合按偏好向服务端要那一档的站内地址，
 * 交给播放器的是「现在该加载的地址」。
 *
 * - 回合开头还没有任何地址时，等回执再加载（`pending`），免得先下一遍默认档再换；回执超时、
 *   失败或所有候选都不可用，才回到默认档，不让播放卡住。
 * - 回合中途换档时，新档到手之前继续放当前那一档，不停下来。
 * - 实际文件不能播放时，只为本回合排除这个文件。下一首歌重新从原偏好开始选。
 */
export function useSongAudioQuality({
  roomId,
  roundNumber,
  ticketUrl,
  sendCommand,
}: SongAudioQualityOptions) {
  const [preference, setPreferenceState] = useState(readSavedAudioQuality);
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [backupRound, setBackupRound] = useState<string | null>(null);
  const [failed, setFailed] = useState<{
    roundKey: string;
    qualities: readonly SongAudioQuality[];
  } | null>(null);
  const [holdover, setHoldover] = useState<HeldFile | null>(null);

  const roundKey =
    ticketUrl && roundNumber !== undefined ? `${roomId}:${roundNumber}:${ticketUrl}` : null;
  const usingBackup = roundKey !== null && backupRound === roundKey;
  const preferred = preference === "auto" ? undefined : preference;
  const requested = usingBackup ? "standard" : preferred;
  const rejected = failed && failed.roundKey === roundKey ? failed.qualities : NO_EXCLUSIONS;
  const requestKey =
    roundKey && requested ? `${roundKey}:${requested}:${rejected.join(",")}` : null;
  const result = resolution?.key === requestKey ? resolution : undefined;
  const previous = playablePreviousFile(holdover, roundKey, rejected);

  useEffect(() => {
    if (!requestKey || !requested || roundNumber === undefined) return;
    let settled = false;
    const settle = (next: Resolution) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      setResolution(next);
      // 命令成功也可能只是回执缺档。只统计本次取址的最终结果，不记录房间、曲目或票据。
      countClientMetric("bakagame.song.audio_quality", 1, {
        requested,
        backup: usingBackup,
        outcome: next.kind === "ready" ? "resolved" : next.reason,
        actual: next.kind === "ready" ? next.actual : "none",
      });
    };
    const timer = window.setTimeout(
      () => settle({ key: requestKey, kind: "fallback", reason: "failed" }),
      usingBackup ? BACKUP_ACK_TIMEOUT_MS : AUDIO_QUALITY_ACK_TIMEOUT_MS
    );

    // 浏览器只能在收到回执后识别部分编码。每次重选至少排除一个具体档位，所有请求共用一个时限。
    const resolve = async () => {
      const candidates = songAudioCandidates(requested);
      const excluded = new Set(
        candidates.filter((q) => rejected.includes(q) || !canDecodeQuality(q))
      );
      while (excluded.size < candidates.length) {
        const ack = await sendCommand("song.game.audioQuality", {
          roundNumber,
          quality: requested,
          ...(excluded.size ? { exclude: [...excluded] } : {}),
        });
        if (settled) return;
        if (!ack?.audioUrl || !ack.quality) {
          settle({ key: requestKey, kind: "fallback", reason: "unavailable" });
          return;
        }
        if (!candidates.includes(ack.quality) || excluded.has(ack.quality)) {
          settle({ key: requestKey, kind: "fallback", reason: "failed" });
          return;
        }
        if (!canDecodeFormat(ack.quality, ack.format)) {
          excluded.add(ack.quality);
          continue;
        }
        settle({
          key: requestKey,
          kind: "ready",
          url: ack.audioUrl,
          actual: ack.quality,
          ...(ack.format ? { format: ack.format } : {}),
        });
        return;
      }
      settle({
        key: requestKey,
        kind: "fallback",
        reason: rejected.length ? "failed" : "unsupported",
      });
    };
    void resolve().catch((error: unknown) => {
      const code = errorCode(error);
      const platform = code === "MUSIC_API_FAILED" || code === "MUSIC_API_RATE_LIMITED";
      settle({ key: requestKey, kind: "fallback", reason: platform ? "platform" : "failed" });
    });
    return () => {
      settled = true;
      window.clearTimeout(timer);
    };
  }, [requestKey, requested, roundNumber, sendCommand, rejected, usingBackup]);

  let audioUrl: string | undefined = ticketUrl;
  let pending = false;
  let state: SongAudioQualityState = { kind: "default" };
  if (requested && roundKey) {
    if (!result) {
      state = { kind: "resolving", requested };
      // 回合中途换档：新档到手之前接着放手上这一档；回合开头没有可放的就等回执。
      audioUrl = holdover?.roundKey === roundKey ? holdover.url : undefined;
      pending = audioUrl === undefined;
    } else if (result.kind === "ready") {
      state = { kind: "ready", requested, actual: result.actual, format: result.format };
      audioUrl = result.url;
    } else if (preferred) {
      // 新档不可用时，保留正在播放且没有报错的文件。开局或坏档重选时才能退回默认地址。
      audioUrl = previous?.url ?? ticketUrl;
      state = {
        kind: "fallback",
        requested: preferred,
        reason: result.reason,
        actual: previous?.actual,
      };
    }
  }

  const applyPreference = useCallback(
    (value: SongAudioQualityPreference) => {
      if (value === preference) return;
      if (roundKey && audioUrl) {
        // 连续切两次时，保留真正还在播放的那一档。
        const actual = result?.kind === "ready" ? result.actual : holdover?.actual;
        setHoldover({
          roundKey,
          url: audioUrl,
          actual: audioUrl === ticketUrl ? undefined : actual,
        });
      }
      setBackupRound(null);
      setResolution(null);
      setPreferenceState(value);
    },
    [audioUrl, preference, roundKey, ticketUrl, result, holdover]
  );
  useEffect(
    () => onPreferencesApplied(() => applyPreference(readSavedAudioQuality())),
    [applyPreference]
  );
  const setPreference = useCallback(
    (value: SongAudioQualityPreference) => {
      saveAudioQuality(value);
      applyPreference(value);
    },
    [applyPreference]
  );

  // 排除的是实际出错的文件，不能把「空间音频」或被降档前的偏好封掉。保留旧地址直到
  // 新回执到达，播放器据此延续片段进度；重复的媒体错误也不应上报成默认票据失效。
  const reportSourceError = useCallback(
    (url: string): boolean => {
      if (!roundKey || url !== audioUrl) return false;
      if (url === ticketUrl) {
        // 换档期间旧文件也坏了，等待已发出的请求，不能再用旧文件续播。
        if (requested && !result) {
          setHoldover(null);
          return true;
        }
        // 默认文件对这一位听众不可用。先走个人票据，不动同房其他人的播放地址。
        if (
          usingBackup ||
          requested === "standard" ||
          rejected.includes("standard") ||
          !canDecodeQuality("standard")
        )
          return false;
        setHoldover(null);
        setBackupRound(roundKey);
        return true;
      }
      if (!requested) return false;
      if (result?.kind === "fallback") {
        // 留下来的旧档现在也坏了，回到默认文件，不再请求刚刚失败的新档。
        setHoldover(null);
        return true;
      }
      const actual = result?.kind === "ready" ? result.actual : holdover?.actual;
      if (!actual) return false;
      if (rejected.includes(actual)) return true;
      // 新档拿到地址之后也可能解码失败。还能用的上一档比故障文件更适合续播。
      if (!previous || previous.url === url) setHoldover({ roundKey, url, actual });
      setFailed({ roundKey, qualities: [...rejected, actual] });
      return true;
    },
    [roundKey, requested, ticketUrl, audioUrl, result, holdover, rejected, usingBackup, previous]
  );

  return { preference, setPreference, state, audioUrl, pending, reportSourceError };
}
