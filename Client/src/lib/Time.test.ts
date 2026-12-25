import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordClockSample, resetClockSample } from "@/stores/UseServerClock";
import { formatAbsoluteTime, formatRelativeTime, formatRoughSpan } from "./Time";

/** 固定「现在」，否则跨秒的用例会在测试机慢时抖成上一档。 */
const NOW = new Date("2026-10-06T09:00:00Z");

function ago(milliseconds: number) {
  return new Date(NOW.getTime() - milliseconds).toISOString();
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  resetClockSample();
  vi.useRealTimers();
});

describe("formatRelativeTime 本机时钟不准", () => {
  it("本机时钟快 10 分钟：服务端 5 分钟前的时刻仍读作 5 分钟前", () => {
    recordClockSample(NOW.getTime() - 10 * MINUTE, NOW.getTime(), NOW.getTime());
    expect(formatRelativeTime(ago(15 * MINUTE))).toBe("5分钟前");
  });

  it("本机时钟慢 2 小时：不会把刚发生的事读成「刚刚」", () => {
    recordClockSample(NOW.getTime() + 2 * HOUR, NOW.getTime(), NOW.getTime());
    expect(formatRelativeTime(NOW.toISOString())).toBe("2小时前");
  });
});

describe("formatRelativeTime", () => {
  it("clamps future timestamps and clock skew to 刚刚", () => {
    expect(formatRelativeTime(ago(-5 * SECOND))).toBe("刚刚");
    expect(formatRelativeTime(NOW.toISOString())).toBe("刚刚");
  });

  it("counts seconds, minutes and hours before falling back to days", () => {
    expect(formatRelativeTime(ago(30 * SECOND))).toBe("30秒钟前");
    expect(formatRelativeTime(ago(5 * MINUTE))).toBe("5分钟前");
    expect(formatRelativeTime(ago(3 * HOUR))).toBe("3小时前");
    expect(formatRelativeTime(ago(2 * DAY))).toBe("2天前");
  });

  it("rolls days into months and months into years", () => {
    expect(formatRelativeTime(ago(40 * DAY))).toBe("1个月前");
    expect(formatRelativeTime(ago(400 * DAY))).toBe("1年前");
  });

  it("treats a plain date as local midnight instead of utc", () => {
    expect(formatRelativeTime("2026-10-06")).toMatch(/前$/);
  });

  it("returns the input untouched when it is not a date", () => {
    expect(formatRelativeTime("不是时间")).toBe("不是时间");
  });
});

describe("formatAbsoluteTime", () => {
  it("formats to the minute so a stale version can be dated exactly", () => {
    expect(formatAbsoluteTime(ago(3 * DAY))).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
  });

  it("锁定北京时间：同一时刻在任何系统时区下都写成同一个字符串，午夜写 00 而不是 24", () => {
    const originalZone = process.env.TZ;
    // 把进程时区切到美西：旧实现跟随系统时区，输出就会变成前一天的下午。
    process.env.TZ = "America/Los_Angeles";
    try {
      expect(formatAbsoluteTime("2026-10-06T16:00:00Z")).toBe("2026/10/07 00:00");
      expect(formatAbsoluteTime("2026-10-06T07:30:00+00:00")).toBe("2026/10/06 15:30");
    } finally {
      if (originalZone === undefined) delete process.env.TZ;
      else process.env.TZ = originalZone;
    }
  });

  it("accepts the plain-date form used by changelog entries", () => {
    expect(formatAbsoluteTime("2026-10-06")).toMatch(/^2026\/10\/06 \d{2}:\d{2}$/);
  });

  it("returns the input untouched when it is not a date", () => {
    expect(formatAbsoluteTime("不是时间")).toBe("不是时间");
  });
});

describe("formatRoughSpan", () => {
  it.each([
    [45 * MINUTE, "45 分钟"],
    [2 * HOUR, "2 小时"],
    [90 * MINUTE, "1 小时 30 分"],
    [7 * DAY, "7 天"],
    [36 * HOUR, "1 天 12 小时"],
    [20_000, "1 分钟"],
  ])("%d 毫秒写成「%s」", (milliseconds, text) => {
    expect(formatRoughSpan(milliseconds)).toBe(text);
  });
});
