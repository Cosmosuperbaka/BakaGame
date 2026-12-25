import {
  AUDIO_STALL_MS,
  createClipEnvelope,
  survivesError,
  type ClipCue,
  type ClipRange,
} from "@/lib/ClipPlayback";

/** 起点的容差（秒）：落点差一点不必再跳一次。 */
const START_TOLERANCE = 0.25;

/** 回放里放歌的播放机：跟着放映走停，每一段只放一遍。不依赖 React。 */
export interface SongDeck {
  /** 换歌；还没有地址时给 `null`。同一个地址再给一次也重新加载。放哪一段随后由 `cue` 定。 */
  load: (url: string | null) => void;
  /** 换到这一段的开头等着；`null` 是眼下不该有声音。 */
  cue: (range: ClipRange | null) => void;
  /** 放映接着走：从停下的地方接着放，放完了的不重来。 */
  resume: () => void;
  pause: () => void;
  /** 看的人自己点的：不管放映停没停都放，放完了的从头再放。 */
  play: () => void;
  setVolume: (volume: number) => void;
  dispose: () => void;
}

export function createSongDeck(audio: HTMLAudioElement, onCue: (cue: ClipCue) => void): SongDeck {
  const listening = new AbortController();
  let range: ClipRange | null = null;
  let volume = 1;
  let cue: ClipCue = "paused";
  let stall: number | undefined;
  /** 第几次起播：之后停下、换段或换歌了，先前那次的结果就不算数。 */
  let attempt = 0;
  const envelope = createClipEnvelope(
    () => audio,
    () => volume,
    () => range ?? { startSeconds: 0 }
  );

  const enter = (next: ClipCue) => {
    window.clearTimeout(stall);
    if (next === "loading") stall = window.setTimeout(() => enter("error"), AUDIO_STALL_MS);
    if (next !== "playing") envelope.stop();
    cue = next;
    onCue(next);
  };

  const rewind = () => {
    if (!range) return;
    audio.currentTime = range.startSeconds;
    audio.volume = envelope.volumeAt(range.startSeconds);
  };

  const start = () => {
    if (!range) return;
    attempt += 1;
    const taken = attempt;
    // 不等就绪再放：有的手机浏览器要等人点过、真的起播才肯去拿数据。
    enter(audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ? "loading" : "playing");
    void Promise.resolve(audio.play()).catch((cause: unknown) => {
      // 停下或换歌会让没落定的起播报中止，不用理；真的放不出来另有 `error` 事件。
      const blocked = cause instanceof DOMException && cause.name === "NotAllowedError";
      if (blocked && taken === attempt) enter("idle");
    });
  };

  const complete = () => {
    enter("completed");
    audio.pause();
    rewind();
  };

  const on = (type: keyof HTMLMediaElementEventMap, handle: () => void) =>
    audio.addEventListener(type, handle, { signal: listening.signal });
  // 加载前定下的起点有的浏览器不认，会从头开始：认得时长之后再落一次。
  on("loadedmetadata", () => {
    if (range && audio.currentTime < range.startSeconds - START_TOLERANCE) rewind();
  });
  on("playing", () => {
    // 键盘和耳机上的播放键也能让它放起来：不该有声音的时候按回去。
    if (!range) return audio.pause();
    enter("playing");
    envelope.apply();
    envelope.start(() => {
      if (audio.paused || audio.ended) return false;
      envelope.apply();
      return true;
    });
  });
  // 拔了耳机、来了电话，浏览器会自己停；停下又马上接着放时，迟到的这一声不作数。
  on("pause", () => {
    if (audio.paused && (cue === "playing" || cue === "loading")) enter("paused");
  });
  on("waiting", () => {
    if (range && !audio.paused) enter("loading");
  });
  // 网慢但数据还在来，就接着等。
  on("progress", () => {
    if (cue === "loading") enter("loading");
  });
  on("timeupdate", () => {
    if (cue === "playing" && range?.endSeconds && audio.currentTime >= range.endSeconds) complete();
  });
  on("ended", complete);
  on("error", () => {
    if (!range || !survivesError(audio, range)) enter("error");
  });

  return {
    load(url) {
      attempt += 1;
      range = null;
      if (url === null) audio.removeAttribute("src");
      else audio.src = url;
      audio.load();
      enter("paused");
    },
    cue(next) {
      // 早先的记录没有片段，猜的时候与揭晓后是同一段：正放着就接着放。
      const same =
        next?.startSeconds === range?.startSeconds && next?.endSeconds === range?.endSeconds;
      if (next && same && (cue === "playing" || cue === "loading")) return;
      attempt += 1;
      range = next;
      audio.pause();
      rewind();
      // 这首歌已经坏了，换一段也放不出来，要等重新加载。
      if (!audio.error) enter("paused");
    },
    resume() {
      if (cue === "paused" || cue === "idle") start();
    },
    pause() {
      attempt += 1;
      audio.pause();
      if (cue === "playing" || cue === "loading" || cue === "idle") enter("paused");
    },
    play: start,
    setVolume(next) {
      volume = next;
      envelope.apply();
    },
    dispose() {
      listening.abort();
      window.clearTimeout(stall);
      envelope.stop();
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    },
  };
}
