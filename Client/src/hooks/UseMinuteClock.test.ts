import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMinuteClock } from "./UseMinuteClock";

const START = new Date(2026, 11, 24, 11, 0, 40).getTime();
beforeEach(() => vi.useFakeTimers({ now: START }));
afterEach(() => vi.useRealTimers());

it("对准整分往前走，几处一起用也只有一个定时器，都不用了就停下", () => {
  const first = renderHook(() => useMinuteClock());
  const second = renderHook(() => useMinuteClock());
  expect(vi.getTimerCount()).toBe(1);
  const minute = START - 40_000;
  expect(first.result.current).toBe(minute);
  act(() => void vi.advanceTimersByTime(20_000));
  expect([first.result.current, second.result.current]).toEqual([minute + 60_000, minute + 60_000]);
  act(() => void vi.advanceTimersByTime(60_000));
  expect(first.result.current).toBe(minute + 120_000);
  first.unmount();
  expect(vi.getTimerCount()).toBe(1);
  second.unmount();
  expect(vi.getTimerCount()).toBe(0);
});
