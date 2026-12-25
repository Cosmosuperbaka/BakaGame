import { useEffect, useMemo, useRef, useState } from "react";
import { useMotionValue, type MotionValue } from "framer-motion";
import { clamp } from "@bakagame/shared/values";
import {
  buildReplayTrack,
  rebaseReplayPosition,
  replayStepAt,
  type ReplayChapter,
  type ReplayTrack,
} from "@/lib/replay/Timeline";

export const REPLAY_SPEEDS = [0.5, 1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/** 切走标签页再回来时，浏览器会把攒下的时间一次给出：一帧最多推进这么多，画面不会跳过去一大段。 */
const LONGEST_FRAME_MS = 100;

/**
 * 一章放完到自动进下一章之间等多久（毫秒）。揭晓那一页往往要翻着看，这段时间留给人决定走不走，
 * 按钟表走，不随倍速变快。
 */
export const NEXT_CHAPTER_WAIT_MS = 8_000;

/** 这一章放完了、后面还有：接着要放的那一章。 */
export const nextChapter = ({
  chapterDone,
  chapters,
  index,
}: Pick<ReplayPlayer, "chapterDone" | "chapters" | "index">) =>
  chapterDone ? chapters[index + 1] : undefined;

/** 从哪里开始放。结算画面直接从刚打完的那一回合进来。 */
export interface ReplayStart {
  chapter?: number;
  step?: number;
  playing?: boolean;
}

export interface ReplayPlayer {
  chapters: readonly ReplayChapter[];
  chapter: ReplayChapter;
  index: number;
  step: number;
  track: ReplayTrack;
  /** 播放轴上的位置（毫秒），逐帧变化，只给进度条与时钟订阅。 */
  position: MotionValue<number>;
  playing: boolean;
  /** 没有被按停：正在放，或自己停在了整场末尾，或有人在一章末尾翻看。 */
  running: boolean;
  /** 停在整场的末尾：再按播放就从这一回合开头重看。 */
  ended: boolean;
  /** 停在一章的末尾、后面还有：`playing` 时正在倒数，倒完自动进下一章；停着时按播放就进。 */
  chapterDone: boolean;
  /** 倒数已经等了多久（毫秒），逐帧变化。 */
  waited: MotionValue<number>;
  speed: ReplaySpeed;
  condensed: boolean;
  setSpeed: (speed: ReplaySpeed) => void;
  setCondensed: (condensed: boolean) => void;
  toggle: () => void;
  pause: () => void;
  resume: () => void;
  /** 一章的末尾有人在翻看，就不替他换章：停下倒数，由他自己点「接着看」。 */
  linger: () => void;
  seek: (position: number) => void;
  /** 逐步看会停下来，看完再自己按播放；走出本章就到相邻的一章。 */
  stepBy: (delta: 1 | -1) => void;
  goToStep: (step: number) => void;
  goToChapter: (index: number) => void;
  canStepBack: boolean;
  canStepForward: boolean;
}

/**
 * 放映的游标：第几章、第几步，以及播放、倍速与跳转。
 * 步骤只由位置算出来，帧循环只推进位置；步骤没变时不触发渲染，一局再长也只在有事发生时重画舞台。
 */
export function useReplayPlayer(
  chapters: readonly ReplayChapter[],
  start: ReplayStart = {}
): ReplayPlayer {
  const [condensed, setCondensedState] = useState(true);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const [playing, setPlaying] = useState(start.playing ?? true);
  const [lingering, setLingering] = useState(false);
  const [cursor, setCursor] = useState(() => ({
    index: clamp(start.chapter ?? 0, 0, Math.max(0, chapters.length - 1)),
    step: start.step ?? 0,
  }));
  const { index } = cursor;
  const chapter = chapters[index];
  const track = useMemo(() => buildReplayTrack(chapter, condensed), [chapter, condensed]);
  const lastStep = track.starts.length - 1;
  const step = Math.min(cursor.step, lastStep);
  const position = useMotionValue(track.starts[step]);
  const loaded = chapter.steps !== null;
  const hasNext = index + 1 < chapters.length;
  const [ended, setEnded] = useState(false);
  const waited = useMotionValue(0);
  const [waiting, setWaiting] = useState(false);

  const chapterDone = loaded && hasNext && step === lastStep && (waiting || !playing);

  // 从中途开始放、而这一章的内容后到时，进度要跟着步骤落到它该在的位置上。
  const landing = useRef(0);
  useEffect(() => {
    landing.current = track.starts[step];
  });
  useEffect(() => {
    if (loaded) position.set(landing.current);
  }, [loaded, index, position]);

  useEffect(() => {
    if (!playing || !loaded) return;
    let previous: number | null = null;
    let frame = requestAnimationFrame(function advance(now) {
      const elapsed = previous === null ? 0 : Math.min(now - previous, LONGEST_FRAME_MS);
      previous = now;
      const next = position.get() + elapsed * speed;
      if (next >= track.duration) {
        if (hasNext) {
          const wait = waited.get() + elapsed;
          if (wait < NEXT_CHAPTER_WAIT_MS) {
            waited.set(wait);
            position.set(track.duration);
            setCursor((current) =>
              current.step === lastStep ? current : { index, step: lastStep }
            );
            setWaiting(true);
            frame = requestAnimationFrame(advance);
            return;
          }
          waited.set(0);
          setWaiting(false);
          position.set(0);
          setCursor({ index: index + 1, step: 0 });
        } else {
          position.set(track.duration);
          setCursor({ index, step: lastStep });
          setPlaying(false);
          setEnded(true);
        }
        return;
      }
      position.set(next);
      const reached = replayStepAt(track, next);
      setCursor((current) => (current.step === reached ? current : { index, step: reached }));
      frame = requestAnimationFrame(advance);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, loaded, speed, track, index, lastStep, hasNext, position, waited]);

  const place = (chapterIndex: number, stepIndex: number, at: number) => {
    position.set(at);
    waited.set(0);
    setWaiting(false);
    setEnded(false);
    setLingering(false);
    setCursor({ index: chapterIndex, step: stepIndex });
  };
  const seek = (next: number) => {
    const target = clamp(next, 0, track.duration);
    place(index, replayStepAt(track, target), target);
  };
  const goToStep = (next: number) => {
    const target = clamp(next, 0, lastStep);
    place(index, target, track.starts[target]);
  };
  const goToChapter = (next: number) => {
    if (next >= 0 && next < chapters.length) place(next, 0, 0);
  };

  return {
    chapters,
    chapter,
    index,
    step,
    track,
    position,
    playing,
    running: playing || ended || lingering,
    ended,
    chapterDone,
    waited,
    speed,
    condensed,
    setSpeed,
    setCondensed: (next) => {
      position.set(rebaseReplayPosition(track, buildReplayTrack(chapter, next), position.get()));
      setCondensedState(next);
    },
    toggle: () => {
      if (ended) goToStep(0);
      // 停在一章末尾再按播放，意思就是这一章看够了。
      if (chapterDone && !playing) goToChapter(index + 1);
      setPlaying((value) => !value);
    },
    pause: () => {
      setPlaying(false);
      setLingering(false);
    },
    resume: () => setPlaying(true),
    linger: () => {
      if (!playing || !hasNext || step < lastStep) return;
      setPlaying(false);
      setLingering(true);
    },
    seek,
    stepBy: (delta) => {
      setPlaying(false);
      if (step + delta >= 0 && step + delta <= lastStep) return goToStep(step + delta);
      const neighbour = chapters[index + delta];
      if (!neighbour) return;
      if (delta > 0) return goToChapter(index + 1);
      const before = buildReplayTrack(neighbour, condensed);
      place(index - 1, before.starts.length - 1, before.starts.at(-1)!);
    },
    goToStep,
    goToChapter,
    canStepBack: step > 0 || index > 0,
    canStepForward: step < lastStep || hasNext,
  };
}
