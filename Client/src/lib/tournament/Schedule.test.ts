import { describe, expect, it } from "vitest";
import {
  batchWindows,
  MINUTE_MS,
  moveStart,
  nextStart,
  rankingOf,
  windowProblem,
} from "./Schedule";

describe("安排时间", () => {
  it("从下一个整点起；赛事还没开始的从开始那一刻起", () => {
    const now = new Date(2026, 5, 1, 9, 20).getTime();
    const nine = new Date(2026, 5, 1, 10).getTime();
    expect(nextStart(now, 0)).toBe(nine);
    expect(nextStart(now, nine + MINUTE_MS)).toBe(nine + MINUTE_MS);
  });

  it("挪开打时间时留的时长不变", () => {
    expect(moveStart({ startAt: 0, endAt: 90 * MINUTE_MS }, 1000)).toEqual({
      startAt: 1000,
      endAt: 1000 + 90 * MINUTE_MS,
    });
  });

  it("结束时间要晚于开打、也要晚于现在", () => {
    expect(windowProblem({ startAt: 5, endAt: 5 }, 0)).not.toBeNull();
    expect(windowProblem({ startAt: 1, endAt: 5 }, 5)).not.toBeNull();
    expect(windowProblem({ startAt: 1, endAt: 6 }, 5)).toBeNull();
  });

  it("一批对局按间隔依次开打，间隔为 0 就同时开打", () => {
    const spec = { startAt: 0, everyMinutes: 30, lastMinutes: 60 };
    expect(batchWindows(3, spec).map(({ startAt }) => startAt / MINUTE_MS)).toEqual([0, 30, 60]);
    expect(batchWindows(1, spec)[0]!.endAt).toBe(60 * MINUTE_MS);
    expect(
      new Set(batchWindows(3, { ...spec, everyMinutes: 0 }).map(({ startAt }) => startAt)).size
    ).toBe(1);
  });
});

describe("裁定名次", () => {
  it("并列的归进同一批，线上的仍分开", () => {
    const order = ["a", "b", "c", "d"];
    expect(rankingOf(order, new Set(["b", "c"]), [2])).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(rankingOf(order, new Set(["a"]), [])).toEqual([["a"], ["b"], ["c"], ["d"]]);
  });
});
