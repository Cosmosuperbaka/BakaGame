import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runSnowLoop } from "./SnowLoop";

let frames = new Map<number, FrameRequestCallback>();
let nextHandle = 0;
let clock = 0;

const advance = (interval: number, count = 1) => {
  for (let index = 0; index < count; index += 1) {
    clock += interval;
    const due = [...frames.values()];
    frames.clear();
    for (const frame of due) frame(clock);
  }
};
const setVisibility = (state: DocumentVisibilityState) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  frames = new Map();
  clock = 0;
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
    nextHandle += 1;
    frames.set(nextHandle, frame);
    return nextHandle;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => frames.delete(handle));
  setVisibility("visible");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("标签页藏起来就停，回来接着下，不把离开的时间补成一大步", () => {
  const onFrame = vi.fn<(seconds: number) => void>();
  const stop = runSnowLoop({ onFrame, onSlow: vi.fn() });
  advance(16, 3);
  expect(onFrame).toHaveBeenCalledTimes(3);
  setVisibility("hidden");
  expect(frames.size).toBe(0);
  clock += 60_000;
  setVisibility("visible");
  advance(16, 2);
  expect(onFrame).toHaveBeenCalledTimes(5);
  expect(Math.max(...onFrame.mock.calls.map(([seconds]) => seconds))).toBeLessThan(0.07);
  stop();
});

it("停止之后不再排帧，也不再理会可见性变化", () => {
  const onFrame = vi.fn();
  const stop = runSnowLoop({ onFrame, onSlow: vi.fn() });
  advance(16);
  stop();
  expect(frames.size).toBe(0);
  setVisibility("visible");
  expect(frames.size).toBe(0);
});

it("高刷新率屏幕上隔帧绘制", () => {
  const onFrame = vi.fn();
  const stop = runSnowLoop({ onFrame, onSlow: vi.fn() });
  advance(7, 100);
  expect(onFrame.mock.calls.length).toBeLessThanOrEqual(51);
  stop();
});

it("持续掉帧才减量，偶尔一次卡顿不算", () => {
  const onSlow = vi.fn();
  const stop = runSnowLoop({ onFrame: vi.fn(), onSlow });
  advance(16, 200);
  advance(400, 1);
  advance(16, 200);
  expect(onSlow).not.toHaveBeenCalled();
  advance(40, 140);
  expect(onSlow).toHaveBeenCalled();
  stop();
});
