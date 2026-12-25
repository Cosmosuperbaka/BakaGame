import { useMemo, useRef, useState, type PointerEvent } from "react";
import { AnimatePresence, motion, useReducedMotion, useTransform } from "framer-motion";
import { Ellipsis } from "lucide-react";
import { clamp } from "@bakagame/shared/values";
import { useMeasuredWidth } from "@/hooks/UseMeasuredHeight";
import type { ReplayPlayer } from "@/hooks/UseReplayPlayer";
import { fadeSwap, hoverMarkFade } from "@/lib/motion/NamedMoves";
import { popover } from "@/lib/motion/Choreography";
import { spring } from "@/lib/motion/Transitions";
import {
  replayChapterWindow,
  replayClockAt,
  replayStepAt,
  type ReplayChapter,
} from "@/lib/replay/Timeline";
import { cn } from "@/lib/Utils";
import { ReplayMarkGlyph } from "./ReplayMarkGlyph";

/** 一段最少占多宽（像素，含段间距）：再窄手指就点不准了，排不下的收进「之前」「之后」。 */
const SEGMENT_MIN = 20;

/** 指针停着的地方：哪一章、章内的比例，以及在整条上的比例（气泡按它贴边，不会伸出屏幕）。 */
interface Pointed {
  index: number;
  within: number;
  across: number;
  /** 指着「之前」「之后」时，里面收着几章。 */
  folded?: { side: "前面" | "后面"; count: number };
}

/** 正在看的这一章至少占一半：别的章只要点得到，这一章里的刻度要分得开。 */
const currentWeight = (others: number) => Math.max(3, others);

/** 进度条上画出来的几段，以及两头各收起了几章。还没量到宽度时全画。 */
function useSegments(chapters: readonly ReplayChapter[], index: number, width: number | null) {
  return useMemo(() => {
    const slots = width === null ? chapters.length : Math.floor(width / 2 / SEGMENT_MIN);
    const { from, to } = replayChapterWindow(chapters.length, index, slots);
    return {
      shown: chapters.slice(from, to + 1).map((chapter, offset) => ({
        chapter,
        segment: from + offset,
      })),
      before: from,
      after: chapters.length - 1 - to,
    };
  }, [chapters, index, width]);
}

/** 进度条上的字怎么写：一章叫什么、写不写各章的附注、钟点的写法。 */
interface Wording {
  unit: string;
  notes: boolean;
  formatClock: (at: number) => string;
}
/** 悬停、拖动时说清那一刻是什么：落在这一章里念那一步，落在别的章上念那一章。 */
function describe(player: ReplayPlayer, pointed: Pointed, { unit, notes, formatClock }: Wording) {
  const chapter = player.chapters[pointed.index];
  if (pointed.folded)
    return {
      time: `${pointed.folded.side}还有 ${pointed.folded.count} ${unit}`,
      label: `点一下到${chapter.label}`,
      mark: undefined,
    };
  if (pointed.index !== player.index)
    return { time: chapter.label, label: (notes && chapter.note) || "", mark: undefined };
  const position = pointed.within * player.track.duration;
  const step = replayStepAt(player.track, position);
  const current = chapter.steps?.[step - 1];
  return {
    time: formatClock(replayClockAt(chapter, player.track, position)),
    label: current?.label ?? "开场",
    mark: current?.mark,
  };
}

function Bubble({
  player,
  pointed,
  wording,
}: {
  player: ReplayPlayer;
  pointed: Pointed;
  wording: Wording;
}) {
  const { time, label, mark } = describe(player, pointed, wording);
  const percent = `${pointed.across * 100}%`;
  return (
    <div
      className="pointer-events-none absolute bottom-full z-popover mb-1 w-max max-w-60 sm:max-w-xs"
      style={{ left: percent, transform: `translateX(-${percent})` }}
    >
      <motion.div
        variants={popover}
        initial="initial"
        animate="animate"
        exit="exit"
        className="floating-surface flex origin-bottom items-center gap-2 px-2.5 py-1.5 text-xs shadow-md"
      >
        {mark ? (
          <span className="flex shrink-0 px-0.5">
            <ReplayMarkGlyph mark={mark} />
          </span>
        ) : null}
        <span className="shrink-0 tabular-nums text-muted-foreground">{time}</span>
        {label ? <span className="min-w-0 truncate">{label}</span> : null}
      </motion.div>
    </div>
  );
}

/** 这一章里的刻度；换章时随新的一章一起显出来。 */
function Marks({ player }: { player: ReplayPlayer }) {
  const { chapter, track } = player;
  return (
    <motion.div
      key={chapter.id}
      variants={fadeSwap}
      initial="initial"
      animate="animate"
      className="pointer-events-none absolute inset-0"
    >
      {chapter.steps?.map((step, index) =>
        step.mark ? (
          <span
            key={index}
            data-mark={step.mark}
            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${(track.starts[index + 1] / track.duration) * 100}%` }}
          >
            <ReplayMarkGlyph mark={step.mark} />
          </span>
        ) : null
      )}
    </motion.div>
  );
}

/** 正在放的这一章：走过的部分、刻度与播放头。减弱动效时播放头按步落位，不连续滑动。 */
function CurrentSegment({ player, lifted }: { player: ReplayPlayer; lifted: boolean }) {
  const { track, position, step } = player;
  const reducedMotion = useReducedMotion();
  const played = useTransform(() =>
    clamp((reducedMotion ? track.starts[step] : position.get()) / track.duration, 0, 1)
  );
  const head = useTransform(() => `${played.get() * 100}%`);
  return (
    <>
      <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full">
        <motion.span className="block h-full origin-left bg-primary" style={{ scaleX: played }} />
      </span>
      <Marks player={player} />
      <motion.span
        className="pointer-events-none absolute inset-0 flex items-center"
        style={{ x: head }}
      >
        <motion.span
          animate={{ scale: lifted ? 1.25 : 1 }}
          transition={spring.snap}
          className="absolute left-0 -ml-1.5 size-3 rounded-full bg-primary shadow-sm ring-2 ring-background"
        />
      </motion.span>
    </>
  );
}

const readout = (chapter: ReplayChapter, step: number, formatClock: Wording["formatClock"]) =>
  `${formatClock(chapter.steps?.[step - 1]?.at ?? chapter.startedAt)}，${
    chapter.steps?.[step - 1]?.label ?? "开场"
  }`;

/**
 * 分段进度条：一回合一段，正在看的那段撑开并带刻度，其余收窄；回合多到排不下时只画前后几段。
 * 拖动只在当前这一段里走，拖到头也不会滑进别的回合；点别的段就跳到那一回合开头。
 * 方向键由放映外壳统一处理，焦点在不在这里都一样。
 */
export function ReplaySeekBar({ player, ...wording }: { player: ReplayPlayer } & Wording) {
  const { chapters, index, step, track } = player;
  const barRef = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [scrubbing, setScrubbing] = useState<{ resume: boolean } | null>(null);
  const { shown, before, after } = useSegments(chapters, index, useMeasuredWidth(barRef));
  const weight = currentWeight(shown.length - 1 + Number(before > 0) + Number(after > 0));

  const pointAt = (
    event: PointerEvent<HTMLElement>,
    segment: number,
    folded?: Pointed["folded"]
  ) => {
    const bar = barRef.current!.getBoundingClientRect();
    const part = event.currentTarget.getBoundingClientRect();
    const next = {
      index: segment,
      within: clamp((event.clientX - part.left) / part.width, 0, 1),
      across: clamp((event.clientX - bar.left) / bar.width, 0, 1),
      folded,
    };
    setPointed(next);
    return next;
  };
  const release = () => {
    if (!scrubbing) return;
    setScrubbing(null);
    setPointed(null);
    if (scrubbing.resume) player.resume();
  };

  /** 排不下的几章收成一枚省略号，点下去到紧挨着的那一章，窗口随之往那头挪。 */
  const fold = (side: "前面" | "后面", count: number, segment: number) =>
    count > 0 ? (
      <div
        data-folded={count}
        aria-hidden="true"
        className="flex min-w-0 flex-1 cursor-pointer items-center justify-center text-muted-foreground"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          setPointed(null);
          player.goToChapter(segment);
        }}
        onPointerMove={(event) => pointAt(event, segment, { side, count })}
        onPointerLeave={() => setPointed(null)}
      >
        <Ellipsis className="size-4 shrink-0" />
      </div>
    ) : null;

  return (
    <div ref={barRef} className="relative flex h-6 touch-none select-none items-stretch gap-0.5">
      {fold("前面", before, before - 1)}
      {shown.map(({ chapter, segment }) => {
        const current = segment === index;
        return (
          <div
            key={chapter.id}
            data-segment={segment}
            // 线条都是绝对定位，竖直方向靠这里的 items-center 居中：布局动画会改写 transform，不能用位移居中
            className="relative flex min-w-0 cursor-pointer items-center rounded-sm"
            style={{ flex: `${current ? weight : 1} 1 0` }}
            {...(current
              ? {
                  role: "slider",
                  tabIndex: 0,
                  "aria-label": "回放进度",
                  "aria-valuemin": 0,
                  "aria-valuemax": track.starts.length - 1,
                  "aria-valuenow": step,
                  "aria-valuetext": readout(chapter, step, wording.formatClock),
                }
              : { "aria-hidden": true })}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              const { within } = pointAt(event, segment);
              if (!current) return player.goToChapter(segment);
              event.currentTarget.setPointerCapture(event.pointerId);
              setScrubbing({ resume: player.playing });
              player.pause();
              player.seek(within * track.duration);
            }}
            onPointerMove={(event) => {
              const { within } = pointAt(event, segment);
              if (scrubbing && current) player.seek(within * track.duration);
            }}
            onPointerUp={release}
            onPointerCancel={release}
            onPointerLeave={() => {
              if (!scrubbing) setPointed(null);
            }}
          >
            <motion.span
              layout
              layoutDependency={index}
              transition={spring.settle}
              style={{ borderRadius: 999 }}
              className={cn(
                "absolute inset-x-0 h-1",
                segment < index ? "bg-primary opacity-50" : "bg-foreground/12"
              )}
            />
            <AnimatePresence>
              {pointed?.index === segment && !pointed.folded && !current ? (
                <motion.span
                  key="hover"
                  variants={hoverMarkFade}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  className="absolute inset-x-0 h-2 rounded-full bg-primary/70"
                />
              ) : null}
            </AnimatePresence>
            {current ? (
              <CurrentSegment player={player} lifted={pointed?.index === segment} />
            ) : null}
          </div>
        );
      })}
      {fold("后面", after, chapters.length - after)}
      <AnimatePresence>
        {pointed ? (
          <Bubble key="bubble" player={player} pointed={pointed} wording={wording} />
        ) : null}
      </AnimatePresence>
    </div>
  );
}
