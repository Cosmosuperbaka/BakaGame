import { clamp } from "@bakagame/shared/values";

/**
 * 放映的时间轴，与具体游戏无关。
 *
 * 一章是一回合，章里是按时间排好的步骤。播放位置是一条毫秒轴：第 n 步发生在 `starts[n]`，
 * 第 0 步是开场（什么都还没发生）。画面只由「第几章、第几步」决定，拖到哪里都与一步步播过去一样。
 */

/** 进度条上的刻度：猜中、出局、投票结果、揭晓，以及后面有一段没记下来。没有刻度的步骤照样能停、能看，只是不单独标出来。 */
export type ReplayMark = "hit" | "out" | "vote" | "reveal" | "gap";

export interface ReplayStep {
  /** 这件事发生的真实时刻。 */
  at: number;
  /** 一句话说清发生了什么。悬停与拖动时会提前看到，不要写出答案。 */
  label: string;
  mark?: ReplayMark;
  /** 播到这里至少停多久（毫秒），留给要读一会儿的内容。 */
  hold?: number;
}

export interface ReplayChapter {
  id: string;
  /** 章名，例如「第 3 回合」。 */
  label: string;
  /** 开场字卡与章节列表里的一句补充。 */
  note?: string;
  startedAt: number;
  endedAt: number;
  /** 还没取到时为 `null`：放映停在开场等它。 */
  steps: readonly ReplayStep[] | null;
}

/** 舞台要画的那一刻。 */
export interface ReplayView {
  chapter: ReplayChapter;
  index: number;
  /** 已经发生了几步；0 是开场。 */
  step: number;
  /** 看的人要求从头亮出答案；到了揭晓那一步，由舞台自己亮。 */
  revealed: boolean;
  /** 没有被按停：停在一章末尾翻看、整场放完都算。舞台上有声音的按它出声、收声。 */
  running: boolean;
}

/** 节奏（毫秒）：读得完一句话的下限、不至于干等的上限，以及开场与末尾的停留。 */
export const replayPace = {
  opening: 1_800,
  shortest: 1_100,
  longest: 2_600,
  ending: 4_200,
} as const;

/** 一段要读的内容至少停多久：按字数给，太短的也留一口气，太长的不至于把放映拖住。 */
export const readingTime = (characters: number): number =>
  clamp(1_400 + characters * 80, replayPace.shortest, 4_000);

/** 记录太长时末尾没有存全：在揭晓之前停一步说清楚，不让最后几次出手凭空跳到结果。 */
export const omittedSteps = (count: number, at: number): ReplayStep[] =>
  count > 0
    ? [{ at, label: `后面 ${count} 条没有记下来`, mark: "gap", hold: readingTime(16) }]
    : [];

export interface ReplayTrack {
  /** `starts[n]` 是第 n 步开始的位置；`starts[0]` 恒为 0。 */
  starts: number[];
  duration: number;
}

/** 某一步的真实时刻；开场取这一章的开始。 */
const momentOf = (chapter: ReplayChapter, step: number) =>
  step === 0 ? chapter.startedAt : (chapter.steps?.[step - 1]?.at ?? chapter.endedAt);

/**
 * 排出一章的播放轴。`condensed` 把长时间没动静的空档压到上限，否则按真实间隔走；
 * 同一刻接连发生的几件事都至少停够下限，不会一闪而过。
 */
export function buildReplayTrack(chapter: ReplayChapter, condensed: boolean): ReplayTrack {
  const steps = chapter.steps ?? [];
  const starts = [0];
  let position = 0;
  for (let step = 0; step < steps.length; step += 1) {
    const gap = Math.max(0, momentOf(chapter, step + 1) - momentOf(chapter, step));
    const shortest =
      step === 0 ? replayPace.opening : (steps[step - 1].hold ?? replayPace.shortest);
    const longest = condensed ? Math.max(shortest, replayPace.longest) : Number.POSITIVE_INFINITY;
    position += step === 0 && condensed ? shortest : clamp(gap, shortest, longest);
    starts.push(position);
  }
  const ending = steps.at(-1)?.hold ?? 0;
  return { starts, duration: position + Math.max(replayPace.ending, ending) };
}

/** 进度条上画出来的一段连续的章，首尾之外的收进「之前」「之后」。 */
export interface ReplayChapterWindow {
  from: number;
  to: number;
}

/**
 * 进度条排不下全部章时画哪几章：正在看的居中，靠近两头时往里补满。
 * `slots` 是除当前章外还放得下几段；「之前」「之后」各占其中一段。
 */
export function replayChapterWindow(
  count: number,
  index: number,
  slots: number
): ReplayChapterWindow {
  if (count - 1 <= slots) return { from: 0, to: count - 1 };
  const room = Math.max(2, slots);
  // 贴着一头时那一头不用收口，省下的一段给另一头。
  const half = Math.floor(room / 2);
  if (index <= half) return { from: 0, to: Math.max(index, room - 1) };
  if (index >= count - 1 - half) return { from: Math.min(index, count - room), to: count - 1 };
  const before = Math.floor((room - 2) / 2);
  return { from: index - before, to: index + (room - 2 - before) };
}

/** 位置落在第几步。 */
export function replayStepAt(track: ReplayTrack, position: number): number {
  let low = 0;
  let high = track.starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (track.starts[middle] <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** 位置对应的真实时刻：两步之间按比例走，时钟连续，不在步骤之间跳。 */
export function replayClockAt(
  chapter: ReplayChapter,
  track: ReplayTrack,
  position: number
): number {
  const step = replayStepAt(track, position);
  const from = momentOf(chapter, step);
  if (step + 1 >= track.starts.length) return from;
  const span = track.starts[step + 1] - track.starts[step];
  const progress = clamp((position - track.starts[step]) / span, 0, 1);
  return from + (momentOf(chapter, step + 1) - from) * progress;
}

/** 换一条轴（开关「跳过空白」）时留在同一步的同一比例处，画面与时钟都不跳。 */
export function rebaseReplayPosition(from: ReplayTrack, to: ReplayTrack, position: number): number {
  const step = replayStepAt(from, position);
  const lengthOf = (track: ReplayTrack) =>
    (track.starts[step + 1] ?? track.duration) - track.starts[step];
  const progress = clamp((position - from.starts[step]) / lengthOf(from), 0, 1);
  return to.starts[step] + lengthOf(to) * progress;
}
