import { expect, test } from "bun:test";
import { clamp } from "../src/shared/NumberBounds";

test("数值限幅保留区间内的值，超出时取对应的边界", () => {
  expect(clamp(2, 1, 3)).toBe(2);
  expect(clamp(0, 1, 3)).toBe(1);
  expect(clamp(4, 1, 3)).toBe(3);
});

test("数值限幅在边界颠倒时取上界，并保留非数值结果", () => {
  expect(clamp(2, 3, 1)).toBe(1);
  expect(clamp(NaN, 1, 3)).toBeNaN();
});
