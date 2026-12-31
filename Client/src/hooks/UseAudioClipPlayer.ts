import { useCallback, useEffect, useRef, useState } from "react";
import { useSonGuessrStore } from "@/stores/UseSonGuessrStore";
import { AUDIO_STALL_MS, createClipEnvelope, survivesError } from "@/lib/ClipPlayback";
import type { SonGuessrCommandMap } from "@/lib/SonGuessrWs";
import type { GameSendCommand } from "@/lib/GameWs";
import { useSongVolume } from "@/hooks/UseSongVolume";
import { captureClientLog } from "@/lib/Sentry";

/**
 * 服务端刷新上游播放地址成功后，同一个播放地址最多自动重新请求几次。
 * 站内票据地址在刷新前后不变，播放器不会因为「地址变了」而重载，必须主动再请求一次；
 * 但刷新出来的新地址仍然失败时不能无限循环，超过后停在失败态，交给玩家手动重试。
 */
const MAX_AUTO_RELOADS = 2;

type ClipAudioStatus = "loading" | "gesture" | "ready" | "error";

/**
 * 片段起点那一段真的能播：没有在跳转，且数据够往下播。浏览器主动停下预载（网络空闲）时，
 * 手里有当前帧也算：它要等起播才接着拉，干等只会等到超时。
 * 这几个媒体事件只说明「当前位置」有数据：跳转没落地或只有一帧时就报就绪，
 * 歌词先亮、倒计时先走，声音却还没到。
 */
const playableAtClipStart = (audio: HTMLAudioElement) =>
  !audio.seeking &&
  (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA ||
    (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      audio.networkState === HTMLMediaElement.NETWORK_IDLE));

/** 浏览器错误文本可能包含完整签名地址。只返回能辨认的固定类别，通用错误不推断网络原因。 */
function mediaFailureDetail(error: MediaError | null): string {
  const message = error?.message ?? "";
  if (/ERR_BLOCKED_BY_|blocked by (?:client|policy)|content security policy/i.test(message))
    return "blocked";
  if (/ERR_NAME_NOT_RESOLVED|ERR_DNS_/i.test(message)) return "dns";
  if (/ERR_CERT_|ERR_SSL_|ERR_TLS_/i.test(message)) return "tls";
  if (/ERR_CONNECTION_|ERR_NETWORK_|ERR_INTERNET_DISCONNECTED|ERR_TIMED_OUT/i.test(message))
    return "connection";
  if (/HTTP (?:status(?: code)?[: ]+)?(?:401|403)\b/i.test(message)) return "http-denied";
  if (/DEMUXER_ERROR|demuxer.*failed/i.test(message)) return "container";
  if (/format error|unsupported (?:format|codec)|no supported sources/i.test(message))
    return "format";
  if (error?.code === 3) return "decode";
  if (error?.code === 2) return "network";
  return "unknown";
}

export interface AudioClipPlayerOptions {
  roomId: string;
  phase?: string;
  currentPhaseRoundNumber?: number;
  currentAudioUrl?: string;
  currentClipStartTime?: number;
  currentClipEndTime?: number;
  isPlayingPhase: boolean;
  sendCommand: GameSendCommand<SonGuessrCommandMap>;
  /** 播放地址还在路上（等自选音质的回执）：先停在加载态，什么都不加载。 */
  sourcePending?: boolean;
  /**
   * 当前地址放不出来时先问调用方：返回 true 表示它会换一个地址（继续寻找本曲可用档位），
   * 这次失败不进入失败态，也不当成默认地址失效去上报。
   */
  onSourceError?: (url: string) => boolean;
}

/**
 * 同一段播放里换了地址（玩家换了音质）时，接着换之前的进度放：卸载旧地址前记下的位置与状态。
 * 段落按「房间、阶段、回合、片段起止」认，换回合或换阶段不算。
 */
interface PlaybackCarryOver {
  segmentKey: string;
  url: string;
  time: number;
  playing: boolean;
  completed: boolean;
}

export function useAudioClipPlayer({
  roomId,
  phase,
  currentPhaseRoundNumber,
  currentAudioUrl,
  currentClipStartTime,
  currentClipEndTime,
  isPlayingPhase,
  sendCommand,
  sourcePending = false,
  onSourceError,
}: AudioClipPlayerOptions) {
  const [volume, setVolume] = useSongVolume();
  const [audioPlaybackState, setAudioPlaybackState] = useState<"idle" | "playing" | "completed">(
    "idle"
  );
  const [audioRetryToken, setAudioRetryToken] = useState(0);

  // 一次装载 = 同一回合、同一地址、同一段起止、同一次重试。
  const sourceKey =
    currentPhaseRoundNumber === undefined || !currentAudioUrl || currentClipStartTime === undefined
      ? null
      : `${roomId}:${phase}:${currentPhaseRoundNumber}:${currentAudioUrl}`;
  const loadKey =
    sourceKey && `${sourceKey}:${currentClipStartTime}:${currentClipEndTime}:${audioRetryToken}`;
  // 段落 = 同一回合、同一段起止，不含地址：同一段里换地址只会是玩家换了音质，从换档前的进度接着放。
  const segmentKey =
    sourceKey &&
    `${roomId}:${phase}:${currentPhaseRoundNumber}:${currentClipStartTime}:${currentClipEndTime}`;
  const statusKey = segmentKey && `${segmentKey}:${audioRetryToken}`;
  // 状态记在「段落 + 重试」名下：换回合、换段或重试的那一帧，Effect 还没把状态重置成加载中，
  // 上一次的「就绪」不能冒充这一次，否则歌词会先于这一段音频露面。同一段里换音质不算换段，
  // 状态沿用，不闪回加载中。
  const [audioState, setAudioState] = useState<{ key: string | null; status: ClipAudioStatus }>({
    key: null,
    status: "loading",
  });
  const audioStatus: ClipAudioStatus = audioState.key === statusKey ? audioState.status : "loading";

  const audioRef = useRef<HTMLAudioElement>(null);
  const audioReadyKey = useRef<string | null>(null);
  const audioAutoPlayKey = useRef<string | null>(null);
  const loadedAudioUrlRef = useRef<string | null>(null);
  const handledRetryTokenRef = useRef(0);
  const audioFailureKey = useRef<string | null>(null);
  const autoReloads = useRef({ key: "", count: 0 });
  const sendCommandRef = useRef(sendCommand);
  const onSourceErrorRef = useRef(onSourceError);
  const volumeRef = useRef(volume);
  const playbackStateRef = useRef<"idle" | "playing" | "completed">("idle");
  const carryOverRef = useRef<PlaybackCarryOver | null>(null);
  const startPreloadRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    sendCommandRef.current = sendCommand;
  }, [sendCommand]);

  useEffect(() => {
    onSourceErrorRef.current = onSourceError;
  }, [onSourceError]);

  useEffect(() => {
    playbackStateRef.current = audioPlaybackState;
  }, [audioPlaybackState]);

  useEffect(() => {
    volumeRef.current = volume;
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  const retryAudio = useCallback(() => {
    // 一次点击先重试当前票据，如果还失败，给服务端这次换好的地址留一次实际装载机会。
    autoReloads.current.count = MAX_AUTO_RELOADS - 1;
    setAudioRetryToken((t) => t + 1);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (
      !audio ||
      !sourceKey ||
      !loadKey ||
      !segmentKey ||
      !statusKey ||
      currentPhaseRoundNumber === undefined ||
      !currentAudioUrl ||
      currentClipStartTime === undefined
    ) {
      if (audio) {
        audio.pause();
        loadedAudioUrlRef.current = null;
      }
      return;
    }
    const setAudioStatus = (status: ClipAudioStatus) => setAudioState({ key: statusKey, status });
    // 「已就绪」按段落记：同一段里换了音质不再重复上报，换段或手动重试照常上报。
    const readyKey = statusKey;
    // 自动重载的次数按「同一回合同一个地址」计：换回合或换地址重新数。
    if (autoReloads.current.key !== sourceKey) autoReloads.current = { key: sourceKey, count: 0 };
    const carried = carryOverRef.current;
    carryOverRef.current = null;
    const carryOver =
      carried && carried.segmentKey === segmentKey && carried.url !== currentAudioUrl
        ? carried
        : null;
    // 同一段里换音质：歌词与按钮维持原样，新地址就绪后接着放；从头装载才回到加载中。
    if (!carryOver) {
      setAudioStatus("loading");
      setAudioPlaybackState("idle");
    }
    audio.volume = volumeRef.current;
    const startSeconds = currentClipStartTime / 1_000;
    const endSeconds = currentClipEndTime !== undefined ? currentClipEndTime / 1_000 : undefined;
    const resumeSeconds =
      carryOver &&
      carryOver.time > startSeconds &&
      (endSeconds === undefined || carryOver.time < endSeconds)
        ? carryOver.time
        : undefined;

    const envelope = createClipEnvelope(
      () => audio,
      () => volumeRef.current,
      () => ({ startSeconds, endSeconds })
    );

    const startFadeLoop = () => {
      envelope.apply();
      envelope.start(() => {
        if (audio.paused || audio.ended) return false;
        envelope.apply();
        return true;
      });
    };

    const stopFadeLoop = () => {
      envelope.stop();
      audio.volume = volumeRef.current;
    };

    let resumePending = resumeSeconds !== undefined;
    const moveToStart = () => {
      // 换音质接着放：第一次定位到换档前的进度，之后的回绕照旧回到片段起点。
      const target = resumePending && resumeSeconds !== undefined ? resumeSeconds : startSeconds;
      if (Math.abs(audio.currentTime - target) > 0.15) audio.currentTime = target;
      audio.volume = envelope.volumeAt(target);
    };
    const stopAtEnd = () => {
      if (endSeconds !== undefined && audio.currentTime >= endSeconds) {
        stopFadeLoop();
        audio.pause();
        audio.currentTime = startSeconds;
        setAudioPlaybackState("completed");
      } else if (endSeconds !== undefined) {
        envelope.apply();
      }
    };
    const keepPlaybackInClip = () => {
      if (
        audio.currentTime < startSeconds - 0.25 ||
        (endSeconds !== undefined && audio.currentTime >= endSeconds)
      ) {
        audio.currentTime = startSeconds;
      }
    };
    let readyState = false;
    let disposed = false;
    let failureRevision = 0;
    let awaitingGesture = false;
    let gestureStarted = false;
    let loadTimeout: number | undefined;
    // 有些移动浏览器连元数据也要点播放才给。提前请求播放时先静音，防止定位前漏出歌曲开头。
    const wasMuted = audio.muted;
    const finishPreload = () => {
      if (gestureStarted) {
        if (!readyState) audio.pause();
        audio.muted = wasMuted;
      }
      gestureStarted = false;
      awaitingGesture = false;
      window.clearTimeout(loadTimeout);
    };
    const ready = () => {
      // 每次装载只就绪一次：弱网下播到一半卡住、缓冲回来会再报 canplay，不能因此把进度拽回起点
      // （换音质接着放时，也不能被拽回片段起点）。
      if (disposed || readyState) return;
      if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) moveToStart();
      // 刚发起跳转或起点的数据还不够播：等 seeked / canplay 再来，期间保持加载中。
      if (!playableAtClipStart(audio)) {
        if (
          isPlayingPhase &&
          !gestureStarted &&
          audio.networkState === HTMLMediaElement.NETWORK_IDLE &&
          audio.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
        ) {
          awaitingGesture = true;
          setAudioStatus("gesture");
        }
        return;
      }
      readyState = true;
      const startedByPlayer = gestureStarted;
      finishPreload();
      // 先超时后恢复时不能让迟到的换址回执打断已经响起的音乐。
      failureRevision++;
      audioFailureKey.current = null;
      setAudioStatus("ready");
      const state = useSonGuessrStore.getState();
      const currentPrivateState = state.privateState;
      const currentSnapshot = state.snapshot;
      const currentPlayer = currentSnapshot?.players.find(
        (player) => player.id === currentPrivateState?.playerId
      );
      if (
        isPlayingPhase &&
        currentPrivateState &&
        !(currentPrivateState.isSubmitter && !currentSnapshot?.testMode) &&
        currentPlayer?.membership === "active" &&
        audioReadyKey.current !== readyKey
      ) {
        audioReadyKey.current = readyKey;
        void Promise.resolve(
          sendCommandRef.current("song.game.audioReady", { roundNumber: currentPhaseRoundNumber })
        ).catch(() => {
          if (audioReadyKey.current === readyKey) audioReadyKey.current = null;
        });
      }

      // 加载完成后自动播放；浏览器禁止自动播放时保留小型播放按钮作为后备。
      // 换音质接着放时只在换档前正在放才继续放，放完了的停在「已放完」。
      if (startedByPlayer) {
        audioAutoPlayKey.current = loadKey;
        resumePending = false;
      } else if (carryOver || audioAutoPlayKey.current !== loadKey) {
        audioAutoPlayKey.current = loadKey;
        moveToStart();
        resumePending = false;
        if (carryOver && !carryOver.playing) {
          setAudioPlaybackState(carryOver.completed ? "completed" : "idle");
          return;
        }
        void Promise.resolve(audio.play()).catch(() => {
          if (!disposed) setAudioPlaybackState("idle");
        });
      }
    };
    let failedWhilePlaying = false;
    let loggedFailure = false;
    const failed = (event?: Event) => {
      if (disposed) return;
      // 就绪之后的出错同样作数：拉后续数据失败或解码出错时元素已经停摆，不转失败态就一直停在
      // 「播放中」，既不上报刷新地址，也不给重试按钮。这一段已经缓冲齐、照常能播完的除外。
      if (readyState && survivesError(audio, { startSeconds, endSeconds })) return;
      finishPreload();
      // 放到一半出错时记下当时在不在放：换到可播档位后，从出错前的进度接着放。
      if (readyState) failedWhilePlaying = playbackStateRef.current === "playing";
      stopFadeLoop();
      // 换档只针对本曲，解码或加载失败都交给调用方继续向下选。
      const switchingQuality = onSourceErrorRef.current?.(currentAudioUrl) ?? false;
      if (!loggedFailure) {
        loggedFailure = true;
        // 只记浏览器的枚举值，不带票据、上游地址或可能含地址的错误原文。
        captureClientLog("猜歌音频加载失败", "warning", {
          cause: event ? "media" : readyState ? "stall" : "timeout",
          mediaCode: audio.error?.code ?? 0,
          mediaDetail: mediaFailureDetail(audio.error),
          mp3Supported: audio.canPlayType("audio/mpeg") !== "",
          hasCorsAttribute: audio.hasAttribute("crossorigin"),
          variant: /[?&]q=/.test(currentAudioUrl),
          mediaReadyState: audio.readyState,
          mediaNetworkState: audio.networkState,
          switchingQuality,
        });
      }
      if (switchingQuality) return;
      audio.pause();
      setAudioPlaybackState("idle");
      setAudioStatus("error");
      if (
        audioFailureKey.current !== loadKey &&
        autoReloads.current.count < MAX_AUTO_RELOADS &&
        isPlayingPhase &&
        currentPhaseRoundNumber !== undefined
      ) {
        audioFailureKey.current = loadKey;
        const revision = ++failureRevision;
        void Promise.resolve(
          sendCommandRef.current("song.game.audioFailed", { roundNumber: currentPhaseRoundNumber })
        ).then(
          (ack) => {
            // 服务端只换了保存的上游地址，快照里的站内地址不变：重新请求同一个地址才能拿到新的。
            // 回来之前换了回合、换了地址或已卸载（disposed）就不再为旧的这一次重载。
            if (disposed || revision !== failureRevision || ack?.refreshed !== true) return;
            if (autoReloads.current.count >= MAX_AUTO_RELOADS) return;
            autoReloads.current.count += 1;
            setAudioRetryToken((token) => token + 1);
          },
          () => {
            if (!disposed && revision === failureRevision && audioFailureKey.current === loadKey)
              audioFailureKey.current = null;
          }
        );
      }
    };
    const armLoadTimeout = () => {
      window.clearTimeout(loadTimeout);
      loadTimeout = window.setTimeout(() => {
        if (!disposed && !readyState && !awaitingGesture && audioFailureKey.current !== loadKey)
          failed();
      }, AUDIO_STALL_MS);
    };
    startPreloadRef.current = () => {
      if (disposed || !awaitingGesture || readyState) return;
      awaitingGesture = false;
      gestureStarted = true;
      setAudioStatus("loading");
      armLoadTimeout();
      audio.muted = true;
      if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) moveToStart();
      // 在点击调用栈内直接发起，不能等到下一次 Effect 才调用 play。
      void audio.play().catch(() => {
        if (disposed) return;
        if (readyState) {
          setAudioPlaybackState("idle");
        } else if (gestureStarted) {
          finishPreload();
          awaitingGesture = true;
          setAudioStatus("gesture");
        }
      });
    };
    const playing = () => {
      if (!readyState) ready();
      if (!readyState) return;
      startFadeLoop();
      setAudioPlaybackState("playing");
    };
    // 没放完就停了：看回放让它让开，或来电话、拔了耳机。给回播放按钮，点了从停下的地方接着放。
    const halted = () => {
      stopFadeLoop();
      if (audio.paused && !audio.ended)
        setAudioPlaybackState((state) => (state === "playing" ? "idle" : state));
    };
    const completed = () => {
      stopFadeLoop();
      audio.currentTime = startSeconds;
      setAudioPlaybackState("completed");
    };

    let stallTimer: number | undefined;
    const clearStall = () => {
      window.clearTimeout(stallTimer);
      stallTimer = undefined;
    };
    const waiting = () => {
      if (!readyState || audio.paused || stallTimer !== undefined) return;
      const position = audio.currentTime;
      stallTimer = window.setTimeout(() => {
        stallTimer = undefined;
        if (!disposed && !audio.paused && !audio.ended && audio.currentTime === position) failed();
      }, AUDIO_STALL_MS);
    };
    // 有的内核只报 play 就停住了，并不补发 waiting。实际起播后立即撤销这个计时器。
    audio.addEventListener("play", waiting);
    audio.addEventListener("waiting", waiting);
    audio.addEventListener("playing", clearStall);
    audio.addEventListener("pause", clearStall);

    audio.addEventListener("loadedmetadata", ready);
    audio.addEventListener("timeupdate", stopAtEnd);
    audio.addEventListener("play", keepPlaybackInClip);
    audio.addEventListener("playing", playing);
    audio.addEventListener("pause", halted);
    audio.addEventListener("ended", completed);
    audio.addEventListener("canplay", ready);
    audio.addEventListener("canplaythrough", ready);
    audio.addEventListener("loadeddata", ready);
    audio.addEventListener("seeked", ready);
    audio.addEventListener("suspend", ready);
    audio.addEventListener("error", failed);
    // 失败后元素停在无可用源状态，src 没变就不会重新加载；重试必须强制重设 src 并 load()。
    if (handledRetryTokenRef.current !== audioRetryToken) {
      handledRetryTokenRef.current = audioRetryToken;
      loadedAudioUrlRef.current = null;
    }
    // 猜题与结算可能沿用同一张票据。失败的元素不会再派发上次的 error，必须重新装载。
    if (loadedAudioUrlRef.current !== currentAudioUrl || audio.error) {
      loadedAudioUrlRef.current = currentAudioUrl;
      audio.src = currentAudioUrl;
      audio.load();
    }
    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) moveToStart();
    if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) ready();
    // 有些浏览器一直缓冲却不派发 error，给刷新地址留出时间。迟到的可播事件仍能接手。
    if (!readyState) armLoadTimeout();
    return () => {
      disposed = true;
      startPreloadRef.current = null;
      finishPreload();
      clearStall();
      audio.removeEventListener("play", waiting);
      audio.removeEventListener("waiting", waiting);
      audio.removeEventListener("playing", clearStall);
      audio.removeEventListener("pause", clearStall);
      // 记下卸载前的进度：下一次只换了地址（同一段换音质）就从这里接着放。
      if (readyState) {
        carryOverRef.current = {
          segmentKey,
          url: currentAudioUrl,
          time: audio.currentTime,
          playing: failedWhilePlaying || (!audio.paused && !audio.ended),
          completed: playbackStateRef.current === "completed",
        };
      } else if (carryOver) {
        // 新档尚未就绪就离开，下一档仍需从上一次真正播放的位置接手。
        carryOverRef.current = { ...carryOver, url: currentAudioUrl };
      }
      stopFadeLoop();
      audio.pause();
      audio.removeEventListener("loadedmetadata", ready);
      audio.removeEventListener("timeupdate", stopAtEnd);
      audio.removeEventListener("play", keepPlaybackInClip);
      audio.removeEventListener("playing", playing);
      audio.removeEventListener("pause", halted);
      audio.removeEventListener("ended", completed);
      audio.removeEventListener("canplay", ready);
      audio.removeEventListener("canplaythrough", ready);
      audio.removeEventListener("loadeddata", ready);
      audio.removeEventListener("seeked", ready);
      audio.removeEventListener("suspend", ready);
      audio.removeEventListener("error", failed);
    };
  }, [
    audioRetryToken,
    currentAudioUrl,
    currentClipEndTime,
    currentClipStartTime,
    currentPhaseRoundNumber,
    isPlayingPhase,
    loadKey,
    segmentKey,
    sourceKey,
    statusKey,
  ]);

  useEffect(() => {
    const syncAudioOnActive = () => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.volume = volumeRef.current;
      if (audioPlaybackState === "completed" || audioPlaybackState === "idle") {
        audio.pause();
      }
    };
    document.addEventListener("visibilitychange", syncAudioOnActive);
    window.addEventListener("focus", syncAudioOnActive);
    return () => {
      document.removeEventListener("visibilitychange", syncAudioOnActive);
      window.removeEventListener("focus", syncAudioOnActive);
    };
  }, [audioPlaybackState, audioStatus]);

  const playAudio = useCallback(async () => {
    if (audioStatus === "gesture") {
      startPreloadRef.current?.();
      return;
    }
    const audio = audioRef.current;
    if (
      !audio ||
      audioStatus !== "ready" ||
      audioPlaybackState === "playing" ||
      currentClipStartTime === undefined
    )
      return;
    const startSeconds = currentClipStartTime / 1_000;
    const endSeconds = currentClipEndTime !== undefined ? currentClipEndTime / 1_000 : undefined;
    if (
      audio.currentTime < startSeconds - 0.25 ||
      (endSeconds !== undefined && audio.currentTime >= endSeconds)
    ) {
      audio.currentTime = startSeconds;
    }
    if (Math.abs(audio.currentTime - startSeconds) < 0.15) {
      audio.volume = 0;
    } else {
      audio.volume = volumeRef.current;
    }
    try {
      await audio.play();
    } catch {
      setAudioPlaybackState("idle");
    }
  }, [audioPlaybackState, audioStatus, currentClipEndTime, currentClipStartTime]);

  // 地址还在路上：本回合的歌还没开始加载，读作「加载中」，而不是停在上一回合的状态。
  const waitingForSource = sourcePending && currentPhaseRoundNumber !== undefined;
  return {
    audioRef,
    volume,
    setVolume,
    audioStatus: waitingForSource || audioStatus === "gesture" ? ("loading" as const) : audioStatus,
    audioNeedsGesture: !waitingForSource && audioStatus === "gesture",
    audioPlaybackState: waitingForSource ? ("idle" as const) : audioPlaybackState,
    playAudio,
    retryAudio,
  };
}
