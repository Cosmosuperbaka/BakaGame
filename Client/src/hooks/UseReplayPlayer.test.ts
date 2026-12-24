import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildReplayTrack, type ReplayChapter } from "@/lib/replay/Timeline";
import { NEXT_CHAPTER_WAIT_MS, useReplayPlayer } from "./UseReplayPlayer";

const chapter = (id: number): ReplayChapter => ({
  id: String(id),
  label: `第 ${id} 局`,
  startedAt: 0,
  endedAt: 10_000,
  steps: [
    { at: 1_000, label: "开始" },
    { at: 10_000, label: "揭晓", mark: "reveal" },
  ],
});
const chapters = [chapter(1), chapter(2)];
const track = buildReplayTrack(chapters[0], true);
/** 揭晓那一步从露面到放完。 */
const ENDING = track.duration - track.starts[2];

const mount = (step: number, playing: boolean) =>
  renderHook(() => useReplayPlayer(chapters, { step, playing })).result;
const run = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout"],
  });
});
afterEach(() => vi.useRealTimers());

it("一章放完先倒数，倒完才进下一章", () => {
  const player = mount(2, true);
  run(ENDING - 200);
  expect(player.current).toMatchObject({ index: 0, step: 2, chapterDone: false });
  run(400);
  expect(player.current).toMatchObject({ index: 0, step: 2, chapterDone: true, playing: true });
  run(NEXT_CHAPTER_WAIT_MS - 1_000);
  expect(player.current.index).toBe(0);
  run(1_200);
  expect(player.current).toMatchObject({ index: 1, step: 0, chapterDone: false, playing: true });
});

it("倍速只加快放映，不缩短揭晓之后留给人的时间", () => {
  const player = mount(2, true);
  act(() => player.current.setSpeed(4));
  run(ENDING / 4 + NEXT_CHAPTER_WAIT_MS - 500);
  expect(player.current).toMatchObject({ index: 0, chapterDone: true });
  run(1_000);
  expect(player.current.index).toBe(1);
});

it("倒数时停下就一直留在这一章，再按播放接着看下一章", () => {
  const player = mount(2, true);
  run(ENDING + 1_000);
  act(() => player.current.pause());
  run(NEXT_CHAPTER_WAIT_MS * 3);
  expect(player.current).toMatchObject({ index: 0, step: 2, chapterDone: true, playing: false });
  act(() => player.current.toggle());
  expect(player.current).toMatchObject({ index: 1, step: 0, playing: true });
});

it("有人在一章末尾翻看时停下倒数，但不算按了暂停；没到末尾时翻看不影响", () => {
  const player = mount(1, true);
  act(() => player.current.linger());
  expect(player.current).toMatchObject({ playing: true, running: true });
  act(() => player.current.goToStep(2));
  run(ENDING + 1_000);
  act(() => player.current.linger());
  expect(player.current).toMatchObject({ chapterDone: true, playing: false, running: true });
  act(() => player.current.pause());
  expect(player.current).toMatchObject({ playing: false, running: false });
  act(() => player.current.toggle());
  expect(player.current).toMatchObject({ index: 1, playing: true, running: true });
});

it("离开末尾后倒数从头算", () => {
  const player = mount(2, true);
  run(ENDING + NEXT_CHAPTER_WAIT_MS - 1_000);
  act(() => player.current.goToStep(2));
  expect(player.current.chapterDone).toBe(false);
  run(ENDING + NEXT_CHAPTER_WAIT_MS - 1_000);
  expect(player.current.index).toBe(0);
});

it("最后一章放完就停住，不倒数；再按播放从这一章开头重看", () => {
  const player = renderHook(() => useReplayPlayer(chapters, { chapter: 1, step: 2 })).result;
  run(ENDING + 200);
  expect(player.current).toMatchObject({
    playing: false,
    running: true,
    ended: true,
    chapterDone: false,
  });
  act(() => player.current.toggle());
  expect(player.current).toMatchObject({ index: 1, step: 0, playing: true, ended: false });
});
