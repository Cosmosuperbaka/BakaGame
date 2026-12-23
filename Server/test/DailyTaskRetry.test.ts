import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { DailyTaskRetry } from "../src/infrastructure/DailyTaskRetry";

const MINUTE = 60 * 1_000;
const HOUR = 60 * MINUTE;
/** 每日时刻按进程本地时区算，用例也用本地时间构造。 */
const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute).getTime();

let timers: Array<{ fire: () => void; delay: number }>;
let setTimer: ReturnType<typeof spyOn<typeof globalThis, "setTimeout">>;

beforeEach(() => {
  timers = [];
  setTimer = spyOn(globalThis, "setTimeout").mockImplementation(((
    fire: () => void,
    delay: number
  ) => {
    timers.push({ fire, delay });
    return 0;
  }) as unknown as typeof setTimeout);
});
afterEach(() => setTimer.mockRestore());

/** 按给定结果逐次收场的任务；时钟由用例拨动。 */
const harness = (results: boolean[], start: number) => {
  const state = { now: start, runs: 0 };
  const scheduled: number[] = [];
  const retry = new DailyTaskRetry({
    run: async () => {
      const ok = results[state.runs] ?? true;
      state.runs += 1;
      return ok;
    },
    onScheduled: (delay) => scheduled.push(delay),
    now: () => state.now,
  });
  /** 触发最近排下的那次补跑，等它收场。 */
  const fireLast = async () => {
    const timer = timers.at(-1)!;
    state.now += timer.delay;
    timer.fire();
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  };
  return { retry, state, scheduled, fireLast };
};

test("成功就不补跑", async () => {
  const { retry, state } = harness([true], at(4));
  await retry.runDaily();
  expect(state.runs).toBe(1);
  expect(timers).toEqual([]);
});

test("没成功就当天补跑，间隔逐次翻倍，成功后停下", async () => {
  const { retry, state, scheduled, fireLast } = harness([false, false, false, true], at(4));
  await retry.runDaily();
  await fireLast();
  await fireLast();
  await fireLast();
  expect(state.runs).toBe(4);
  expect(scheduled).toEqual([HOUR, 2 * HOUR, 4 * HOUR]);
});

test("一直没成功时补到下一次每日时刻为止，由每日任务接手并重新计间隔", async () => {
  const { retry, state, scheduled, fireLast } = harness(Array(20).fill(false), at(4));
  await retry.runDaily();
  for (let round = 0; round < 4; round += 1) await fireLast();
  // 1 + 2 + 4 + 8 = 15 小时后是最后一次；再等 16 小时就过了次日时刻，不排。
  expect(scheduled).toEqual([HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR]);
  expect(state.runs).toBe(5);

  state.now = at(4) + 24 * HOUR;
  await retry.runDaily();
  expect(scheduled.at(-1)).toBe(HOUR);
});

test("重启后接着补：离上次失败不足间隔就等满，早已过期也留出启动余量", () => {
  const recent = harness([], at(4, 30));
  recent.retry.resume(at(4));
  expect(recent.scheduled).toEqual([30 * MINUTE]);

  const overdue = harness([], at(19));
  overdue.retry.resume(at(4));
  expect(overdue.scheduled).toEqual([5 * MINUTE]);
});

test("补跑还没结束就到了每日时刻：不并行再跑一份", async () => {
  let finish: (ok: boolean) => void = () => {};
  let runs = 0;
  const retry = new DailyTaskRetry({
    run: () => {
      runs += 1;
      return new Promise<boolean>((resolve) => {
        finish = resolve;
      });
    },
    now: () => at(3, 50),
  });
  const first = retry.runDaily();
  await retry.runDaily();
  expect(runs).toBe(1);
  finish(true);
  await first;
});

test("停止后不再排补跑，已排下的到点也不执行", async () => {
  const { retry, state, fireLast } = harness([false, false], at(4));
  await retry.runDaily();
  retry.stop();
  await fireLast();
  expect(state.runs).toBe(1);

  retry.resume(at(4));
  expect(timers).toHaveLength(1);
});
