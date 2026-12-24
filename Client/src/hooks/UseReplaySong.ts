import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { GameReplay, SongReplayAudio } from "@bakagame/shared";
import { useReplayRounds } from "@/hooks/UseReplayRounds";
import { useSongVolume } from "@/hooks/UseSongVolume";
import { api, apiErrorMessage } from "@/lib/Api";
import type { ClipCue, ClipRange } from "@/lib/ClipPlayback";
import { createSongDeck, type SongDeck } from "@/lib/replay/SongDeck";
import type { SongReplayFrame } from "@/lib/replay/SongReplay";

/** 原平台没有音源、要到别处找时，接口自己就要花十几秒。 */
const FINDING_TIMEOUT_MS = 20_000;

/** 只说服务端给出的原因；断网、超时没有原因可说，控件上已经写着加载失败。 */
const troubleOf = (cause: unknown) => apiErrorMessage(cause, "");

const subscribeVisibility = (listener: () => void) => {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
};
const pageVisible = () => document.visibilityState !== "hidden";

/** 猜的时候放当时那一段，揭晓后放副歌；早先的记录没有片段，猜的时候就放副歌。 */
function rangeOf(song: SongReplayAudio | null, scene: SongReplayFrame["scene"]): ClipRange | null {
  if (!song || scene === "opening") return null;
  const span = scene === "result" ? song.chorus : (song.clip ?? song.chorus);
  return {
    startSeconds: (span?.startTime ?? 0) / 1_000,
    endSeconds: span?.endTime === undefined ? undefined : span.endTime / 1_000,
  };
}

/**
 * 回放里的歌：地址按回合现取，跟着放映走停，始终原速，拖动与倍速都不改它。
 * 放不出来只影响声音：画面照走，控件上给重试。
 */
export function useReplaySong(
  /** 整场回放共用的播放元素。 */
  audioRef: RefObject<HTMLAudioElement | null>,
  {
    match: { id, rounds },
    index,
    hasSong,
    scene,
    running,
  }: {
    match: GameReplay;
    index: number;
    /** 这一回合记下了是哪首歌；详情还没取到时也是假。 */
    hasSong: boolean;
    scene: SongReplayFrame["scene"];
    running: boolean;
  }
) {
  const read = useCallback(
    (number: number, signal: AbortSignal, again: boolean) =>
      api.replays.songAudio({ id, number, fresh: again }, { signal }),
    [id]
  );
  const { entries, load, reload } = useReplayRounds(rounds, read, troubleOf, FINDING_TIMEOUT_MS);
  const { number } = rounds[index];
  const next = rounds.at(index + 1)?.number;
  useEffect(() => {
    if (hasSong) load(number);
  }, [hasSong, number, load]);
  // 揭晓时先把下一回合的地址要来，换过去就能放。
  useEffect(() => {
    if (scene === "result" && next !== undefined) load(next);
  }, [scene, next, load]);

  const entry = entries[number];
  const song = entry?.kind === "ready" ? entry.data : null;
  const range = useMemo(() => rangeOf(song, scene), [song, scene]);
  const visible = useSyncExternalStore(subscribeVisibility, pageVisible);
  const [volume, setVolume] = useSongVolume();

  const deck = useRef<SongDeck | null>(null);
  const renewed = useRef(new Set<number>());
  // 状态记在这首歌名下：换了歌、播放机还没接手的那一帧读作加载中，不冒充上一首的状态。
  const [state, setState] = useState<{ song: SongReplayAudio | null; cue: ClipCue }>({
    song: null,
    cue: "loading",
  });
  const onCue = useEffectEvent((cue: ClipCue) => {
    // 上游地址会过期：头一回放不出来先换一条新的，再不行才交给看的人。
    if (cue === "error" && !renewed.current.has(number)) {
      renewed.current.add(number);
      reload(number);
      return;
    }
    setState({ song, cue });
  });

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    // 盖在结算页上时，底下房间的副歌可能正响着，也可能还在加载、随后才响：回放开着时只有它出声。
    const hush = (other: EventTarget | null) => {
      if (other instanceof HTMLAudioElement && other !== audio) other.pause();
    };
    const hushStarted = (event: Event) => hush(event.target);
    document.querySelectorAll("audio").forEach(hush);
    document.addEventListener("play", hushStarted, true);
    const created = createSongDeck(audio, (cue) => onCue(cue));
    deck.current = created;
    return () => {
      document.removeEventListener("play", hushStarted, true);
      deck.current = null;
      created.dispose();
    };
  }, [audioRef]);
  useEffect(() => deck.current?.setVolume(volume), [volume]);
  useEffect(() => deck.current?.load(song?.url ?? null), [song]);
  useEffect(() => deck.current?.cue(range), [range]);
  useEffect(() => {
    if (running && visible) deck.current?.resume();
    else deck.current?.pause();
  }, [running, visible, range]);

  const cue: ClipCue =
    entry?.kind === "error" ? "error" : song && state.song === song ? state.cue : "loading";
  return {
    song,
    cue,
    /** 服务端说明的取不到的原因。 */
    trouble: entry?.kind === "error" ? entry.message : "",
    play: () => deck.current?.play(),
    retry: () => reload(number),
    volume,
    setVolume,
  };
}

export type ReplaySong = ReturnType<typeof useReplaySong>;
