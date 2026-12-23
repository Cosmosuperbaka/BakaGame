import { useRef, useState, type PointerEvent } from "react";
import { AnimatePresence, motion, useReducedMotion, useTransform } from "framer-motion";
import { clamp } from "@bakagame/shared/values";
import type { ReplayPlayer } from "@/hooks/UseReplayPlayer";
import { fadeSwap, hoverMarkFade } from "@/lib/motion/NamedMoves";
import { popover } from "@/lib/motion/Choreography";
import { spring } from "@/lib/motion/Transitions";
import {
  replayClockAt,
  replayStepAt,
  type ReplayChapter,
  type ReplayMark,
} from "@/lib/replay/Timeline";
import { formatClockTime } from "@/lib/Time";
import { cn } from "@/lib/Utils";

const MARK_CLASS: Record<ReplayMark, string> = {
  hit: "bg-success",
  out: "bg-destructive",
  vote: "bg-foreground/60",
  reveal: "bg-primary",
};

/** 指针停着的地方：哪一章、章内的比例，以及在整条上的比例（气泡按它贴边，不会伸出屏幕）。 */
interface Pointed {
  index: number;
  within: number;
  across: number;
}

/** 正在看的这一章至少占一半：别的章只要点得到，这一章里的刻度要分得开。 */
const currentWeight = (chapterCount: number) => Math.max(3, chapterCount - 1);

/** 悬停、拖动时说清那一刻是什么：落在这一章里念那一步，落在别的章上念那一章。 */
function describe(player: ReplayPlayer, pointed: Pointed) {
  const chapter = player.chapters[pointed.index];
  if (pointed.index !== player.index)
    return { time: chapter.label, label: chapter.note ?? "", mark: undefined };
  const position = pointed.within * player.track.duration;
  const step = replayStepAt(player.track, position);
  const current = chapter.steps?.[step - 1];
  return {
    time: formatClockTime(replayClockAt(chapter, player.track, position)),
    label: current?.label ?? "开场",
    mark: current?.mark,
  };
}

function Bubble({ player, pointed }: { player: ReplayPlayer; pointed: Pointed }) {
  const { time, label, mark } = describe(player, pointed);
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
        {mark ? <span className={cn("size-2 shrink-0 rounded-full", MARK_CLASS[mark])} /> : null}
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
            className={cn(
              "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background",
              step.mark === "reveal" ? "size-2" : "h-2.5 w-1",
              MARK_CLASS[step.mark]
            )}
            style={{ left: `${(track.starts[index + 1] / track.duration) * 100}%` }}
          />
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

const readout = (chapter: ReplayChapter, step: number) =>
  `${formatClockTime(chapter.steps?.[step - 1]?.at ?? chapter.startedAt)}，${
    chapter.steps?.[step - 1]?.label ?? "开场"
  }`;

/**
 * 分段进度条：一回合一段，正在看的那段撑开并带刻度，其余收窄。
 * 拖动只在当前这一段里走，拖到头也不会滑进别的回合；点别的段就跳到那一回合开头。
 * 方向键由放映外壳统一处理，焦点在不在这里都一样。
 */
export function ReplaySeekBar({ player }: { player: ReplayPlayer }) {
  const { chapters, index, step, track } = player;
  const barRef = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [scrubbing, setScrubbing] = useState<{ resume: boolean } | null>(null);
  const weight = currentWeight(chapters.length);

  const pointAt = (event: PointerEvent<HTMLElement>, segment: number) => {
    const bar = barRef.current!.getBoundingClientRect();
    const part = event.currentTarget.getBoundingClientRect();
    const next = {
      index: segment,
      within: clamp((event.clientX - part.left) / part.width, 0, 1),
      across: clamp((event.clientX - bar.left) / bar.width, 0, 1),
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

  return (
    <div ref={barRef} className="relative flex h-6 touch-none select-none items-stretch gap-0.5">
      {chapters.map((chapter, segment) => {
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
                  "aria-valuetext": readout(chapter, step),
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
              {pointed?.index === segment && !current ? (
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
      <AnimatePresence>
        {pointed ? <Bubble key="bubble" player={player} pointed={pointed} /> : null}
      </AnimatePresence>
    </div>
  );
}
