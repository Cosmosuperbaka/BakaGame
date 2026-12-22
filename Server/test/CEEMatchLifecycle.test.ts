import { expect, test } from "bun:test";
import {
  createCEEMatchLifecycle as create,
  getCEEMatchLifecycleView as view,
  openCEEMatchQuestion as open,
  settleCEEMatchQuestion as settle,
  cancelCEEMatchQuestion as cancel,
  resetCEEMatchBP as reset,
} from "../src/domain/CEEMatchLifecycle";
const fixture = (bpResetEvery?: number) =>
  create({
    matchId: "fixture",
    roomId: "1234",
    startAt: 100,
    endAt: 200,
    drainGraceMs: 20,
    bpResetEvery,
  });
test("inclusive start, exclusive end, active-only bounded drain and archive", () => {
  const seed = fixture();
  expect(view(seed, 99).phase).toBe("before");
  expect(() => open(seed, { questionId: "one", now: 99 })).toThrow();
  expect(view(seed, 100).canOpenQuestion).toBe(true);
  const active = open(seed, { questionId: "one", now: 199 });
  expect(view(active, 199).canResetBP).toBe(false);
  expect(view(active, 200)).toMatchObject({
    phase: "draining",
    activeQuestionId: "one",
    canOpenQuestion: false,
    canResetBP: false,
    drainUntil: 220,
  });
  expect(() => open(active, { questionId: "new", now: 200 })).toThrow();
  expect(() => reset(active, { now: 200 })).toThrow();
  expect(view(settle(active, { questionId: "one", now: 200 }), 200).phase).toBe("archive");
  expect(settle(active, { questionId: "one", now: 219 }).settledQuestions).toBe(1);
  expect(view(active, 220)).toMatchObject({ phase: "archive", activeQuestionId: null });
  expect(() => settle(active, { questionId: "one", now: 220 })).toThrow();
  expect(cancel(active, { questionId: "one", now: 220 }).settledQuestions).toBe(0);
  expect(view(seed, 200).phase).toBe("archive");
});
test("settlement-count interval, immutable idempotence, canceled IDs, and manual reset order", () => {
  const initial = fixture(2);
  const a = open(initial, { questionId: "a", now: 101 });
  const first = settle(a, { questionId: "a", now: 102 });
  expect(settle(first, { questionId: "a", now: 103 })).toBe(first);
  expect(() => cancel(first, { questionId: "a", now: 103 })).toThrow();
  expect(() => open(first, { questionId: "a", now: 103 })).toThrow();
  expect(() => reset(first, { now: 101 })).toThrow();
  const voided = cancel(open(first, { questionId: "void", now: 104 }), {
    questionId: "void",
    now: 105,
  });
  expect(() => open(voided, { questionId: "void", now: 106 })).toThrow();
  expect(view(voided, 105)).toMatchObject({
    settledQuestions: 1,
    settledSinceBPReset: 1,
    bpResetEpoch: 0,
  });
  const second = settle(open(voided, { questionId: "b", now: 106 }), { questionId: "b", now: 107 });
  expect(view(second, 107)).toMatchObject({
    settledQuestions: 2,
    settledSinceBPReset: 0,
    bpResetEpoch: 1,
  });
  const manual = reset(second, { now: 108 });
  expect(view(manual, 108)).toMatchObject({
    matchId: "fixture",
    roomId: "1234",
    startAt: 100,
    endAt: 200,
    settledQuestions: 2,
    bpResetEpoch: 2,
  });
  const defaults = fixture();
  expect(
    view(settle(open(defaults, { questionId: "a", now: 102 }), { questionId: "a", now: 103 }), 103)
  ).toMatchObject({ bpResetEvery: null, bpResetEpoch: 0 });
});
