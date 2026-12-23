import { describe, expect, it } from "vitest";
import {
  buildReplayTrack,
  rebaseReplayPosition,
  replayChapterWindow,
  replayClockAt,
  replayPace,
  replayStepAt,
  type ReplayChapter,
} from "./Timeline";

const START = 1_000_000;
const chapter = (ats: number[], holds: Record<number, number> = {}): ReplayChapter => ({
  id: "1",
  label: "第 1 回合",
  startedAt: START,
  endedAt: START + 600_000,
  steps: ats.map((at, index) => ({
    at: START + at,
    label: `第 ${index + 1} 步`,
    hold: holds[index],
  })),
});

describe("放映的时间轴", () => {
  it("长空档压到上限，挤在一起的几步停够下限，要读一会儿的步骤停够它自己的时长", () => {
    const { starts, duration } = buildReplayTrack(
      chapter([90_000, 90_010, 150_000, 152_000, 153_000], { 3: 5_000 }),
      true
    );
    const gaps = starts.slice(1).map((start, index) => start - starts[index]);
    expect(gaps).toEqual([
      replayPace.opening,
      replayPace.shortest,
      replayPace.longest,
      2_000,
      5_000,
    ]);
    expect(duration).toBe(starts.at(-1)! + replayPace.ending);
  });

  it("不压空白时按真实间隔走", () => {
    const { starts } = buildReplayTrack(chapter([90_000, 90_010, 150_000]), false);
    expect(starts).toEqual([0, 90_000, 91_100, 151_090]);
  });

  it("位置落在哪一步只看位置：来回跳与一路播过去得到同一步", () => {
    const track = buildReplayTrack(chapter([1_000, 4_000, 9_000]), true);
    const played: number[] = [];
    for (let position = 0; position <= track.duration; position += 50)
      played.push(replayStepAt(track, position));
    const jumped = [...played.keys()]
      .reverse()
      .map((index) => replayStepAt(track, index * 50))
      .reverse();
    expect(jumped).toEqual(played);
    expect(new Set(played)).toEqual(new Set([0, 1, 2, 3]));
    expect(replayStepAt(track, track.starts[2])).toBe(2);
    expect(replayStepAt(track, track.starts[2] - 1)).toBe(1);
  });

  it("时钟在两步之间连续走，停在末步时就是末步的时刻", () => {
    const one = chapter([60_000, 180_000]);
    const track = buildReplayTrack(one, true);
    expect(replayClockAt(one, track, 0)).toBe(START);
    const middle = (track.starts[1] + track.starts[2]) / 2;
    expect(replayClockAt(one, track, middle)).toBe(START + 120_000);
    expect(replayClockAt(one, track, track.duration)).toBe(START + 180_000);
  });

  it("开关「跳过空白」停在同一步的同一处", () => {
    const one = chapter([60_000, 180_000]);
    const condensed = buildReplayTrack(one, true);
    const full = buildReplayTrack(one, false);
    const position = condensed.starts[1] + (condensed.starts[2] - condensed.starts[1]) / 4;
    const moved = rebaseReplayPosition(condensed, full, position);
    expect(replayStepAt(full, moved)).toBe(1);
    expect(replayClockAt(one, full, moved)).toBeCloseTo(replayClockAt(one, condensed, position));
    expect(rebaseReplayPosition(full, condensed, moved)).toBeCloseTo(position);
  });

  it("章太多时进度条只画前后几章：总段数不超过放得下的，正在看的始终在里面，两头都走得到", () => {
    expect(replayChapterWindow(10, 4, 9)).toEqual({ from: 0, to: 9 });
    for (const slots of [2, 5, 9])
      for (let index = 0; index < 30; index += 1) {
        const { from, to } = replayChapterWindow(30, index, slots);
        const folds = Number(from > 0) + Number(to < 29);
        expect(from).toBeLessThanOrEqual(index);
        expect(to).toBeGreaterThanOrEqual(index);
        expect(to - from + folds).toBe(slots);
      }
  });

  it("没有事件或还没取到的一章只有开场", () => {
    for (const steps of [[], null]) {
      const track = buildReplayTrack({ ...chapter([]), steps }, true);
      expect(track).toEqual({ starts: [0], duration: replayPace.ending });
      expect(replayStepAt(track, track.duration)).toBe(0);
    }
  });
});
