import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatClock, formatDay, formatDuration, formatMoment, formatSpan } from "./AdminFormat";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-02T12:00:00+08:00") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("时刻", () => {
  it("今天与昨天按北京时间的零点换日", () => {
    expect(formatMoment("2027-01-02T00:05:00+08:00")).toBe("今天 00:05");
    expect(formatMoment("2027-01-01T23:59:00+08:00")).toBe("昨天 23:59");
    // 协调世界时还在 1 号，北京已经是 2 号。
    expect(formatDay("2027-01-01T16:30:00.000Z")).toBe("今天");
  });

  it("更早的写月日；跨了年但还认得出是哪天时不写年份，隔远了才写", () => {
    vi.setSystemTime(new Date("2027-01-05T12:00:00+08:00"));
    expect(formatDay("2027-01-03T08:00:00+08:00")).toBe("1 月 3 日");
    expect(formatMoment("2026-12-20T22:10:00+08:00")).toBe("12 月 20 日 22:10");
    expect(formatDay("2026-02-01T08:00:00+08:00")).toBe("2026 年 2 月 1 日");
    // 同一年里隔得再远也不必写年份。
    vi.setSystemTime(new Date("2027-12-30T12:00:00+08:00"));
    expect(formatDay("2027-01-03T08:00:00+08:00")).toBe("1 月 3 日");
  });

  it("午夜写 00:00", () => {
    expect(formatClock("2027-01-02T00:00:00+08:00")).toBe("00:00");
  });

  it("读不懂的时间原样给出，不写成 Invalid Date", () => {
    expect(formatMoment("很久以前")).toBe("很久以前");
    expect(formatClock("很久以前")).toBe("很久以前");
  });
});

describe("时长", () => {
  it.each([
    [0, "0 秒"],
    [42_000, "42 秒"],
    [185_000, "3 分 05 秒"],
    [7_380_000, "2 小时 03 分"],
    [100_800_000, "1 天 4 小时"],
    [-5_000, "0 秒"],
  ])("%i 毫秒写成 %s", (milliseconds, text) => {
    expect(formatSpan(milliseconds)).toBe(text);
  });

  it("有一头读不懂时不写时长", () => {
    expect(formatDuration("2027-01-01T00:00:00Z", "2027-01-01T00:01:30Z")).toBe("1 分 30 秒");
    expect(formatDuration("", "2027-01-01T00:01:30Z")).toBe("");
  });
});
