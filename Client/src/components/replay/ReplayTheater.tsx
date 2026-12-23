import { useEffect, useRef, useState, type ReactNode } from "react";
import { useReplayPlayer, type ReplayPlayer, type ReplayStart } from "@/hooks/UseReplayPlayer";
import type { ReplayChapter, ReplayView } from "@/lib/replay/Timeline";
import { ReplaySeekBar } from "./ReplaySeekBar";
import { ReplayTransport } from "./ReplayTransport";

export interface ReplayTheaterProps {
  /** 一回合一章，按先后排好。还没取到的章 `steps` 给 `null`，放映会停在开场等它。 */
  chapters: readonly ReplayChapter[];
  /** 一章叫什么，写在换章的键上：「回合」「局」。 */
  unit?: string;
  /** 从哪里开始放；不给就从第一章开头自动播放。 */
  start?: ReplayStart;
  /** 「看答案」开关的名字；不给就没有这个开关，`view.revealed` 恒为假。 */
  spoilerLabel?: string;
  /** 走到某一章时调用，用来取这一章与相邻章的内容。 */
  onChapterChange?: (index: number) => void;
  /** 按「第几章、第几步」画出那一刻。画面只能由这两个数推出来，不能靠上一步的画面往下累加。 */
  children: (view: ReplayView) => ReactNode;
}

/** 焦点在能打字、能选的控件上，或在盖住放映的浮层里时，按键归它们。 */
const TYPING = "input, textarea, select, [contenteditable='true'], [role='combobox']";
const LAYER = "[role='dialog'], [role='alertdialog'], [role='listbox'], [role='menu']";
const PRESSABLE = "button, a[href], summary, [role='tab'], [role='switch']";

function keyAction(event: KeyboardEvent, root: HTMLElement, player: ReplayPlayer) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return null;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(TYPING)) return null;
  const layer = target?.closest(LAYER);
  if (layer && !layer.contains(root)) return null;
  switch (event.key) {
    case " ":
      // 焦点在按钮上时空格就是按下那枚按钮。
      return target?.closest(PRESSABLE) ? null : player.toggle;
    case "ArrowLeft":
      return () => (event.shiftKey ? player.goToChapter(player.index - 1) : player.stepBy(-1));
    case "ArrowRight":
      return () => (event.shiftKey ? player.goToChapter(player.index + 1) : player.stepBy(1));
    case "Home":
      return () => player.goToStep(0);
    case "End":
      return () => player.goToStep(player.track.starts.length - 1);
    default:
      return null;
  }
}

/**
 * 放映外壳：上面是舞台，下面是放映条，占满父级高度。
 *
 * 外壳只认「章节、步骤、给定步骤画出画面」，不知道放的是哪款游戏：时间轴、播放、倍速、拖动、换回合、
 * 键盘与触屏都在这里；舞台长什么样、何时揭晓答案，由 `children` 按 `view` 决定。
 */
export function ReplayTheater({
  chapters,
  unit = "回合",
  start,
  spoilerLabel,
  onChapterChange,
  children,
}: ReplayTheaterProps) {
  const player = useReplayPlayer(chapters, start);
  const [revealed, setRevealed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { chapter, index, step } = player;

  const notify = useRef(onChapterChange);
  const latest = useRef(player);
  useEffect(() => {
    notify.current = onChapterChange;
    latest.current = player;
  });
  useEffect(() => {
    notify.current?.(index);
  }, [index]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const action = rootRef.current && keyAction(event, rootRef.current, latest.current);
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">{children({ chapter, index, step, revealed })}</div>
      <section
        aria-label="放映控制"
        className="shrink-0 border-t bg-background px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 md:px-4"
      >
        <ReplaySeekBar player={player} />
        <ReplayTransport
          player={player}
          unit={unit}
          spoiler={
            spoilerLabel
              ? { revealed, onRevealedChange: setRevealed, label: spoilerLabel }
              : undefined
          }
        />
      </section>
    </div>
  );
}
