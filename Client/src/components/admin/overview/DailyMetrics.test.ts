import { describe, expect, it } from "vitest";
import { METRICS, axisTicks, dayName, dayTitle, summarize, type Day } from "./DailyMetrics";

const dayOf = (day: string, visitors: number, patch: Partial<Day> = {}): Day => ({
  day,
  visitors,
  signedInVisitors: 1_200,
  views: visitors * 4,
  newUsers: 0,
  games: { faker: 2, song: 5, cee: 1 },
  roundPlayers: 1_030,
  ...patch,
});

const DAILY = [dayOf("2026-12-30", 100), dayOf("2026-12-31", 200), dayOf("2027-01-01", 40)];

describe("每日走势的数字", () => {
  it("平均不含今天；昨天单独给出", () => {
    expect(summarize(DAILY, METRICS.visitors.read)).toEqual({
      today: 40,
      yesterday: 200,
      average: 150,
      days: 2,
    });
  });

  it("只有今天一天时没有昨天，也没有平均", () => {
    expect(summarize(DAILY.slice(-1), METRICS.visitors.read)).toEqual({
      today: 40,
      yesterday: null,
      average: null,
      days: 0,
    });
  });

  it("数目很小时平均留一位小数，不会写成每天 0", () => {
    const daily = [0, 1, 0, 9].map((value, index) => dayOf(`2026-12-0${index + 1}`, value));
    expect(summarize(daily, METRICS.visitors.read).average).toBe(0.3);
  });

  it("对局把三款加起来，说明里各写各的", () => {
    expect(METRICS.games.read(DAILY[0])).toBe(8);
    expect(METRICS.games.detail?.(DAILY[0])).toBe("谁是卧底 2，猜歌 5，那个游戏 1；1,030 人次参加");
  });

  it("日子按位置称呼，跨年也不出错", () => {
    expect(DAILY.map((_, index) => dayName(DAILY, index))).toEqual(["12 月 30 日", "昨天", "今天"]);
    expect(dayTitle(DAILY, 0)).toBe("12 月 30 日 周三");
    expect(dayTitle(DAILY, 2)).toBe("今天 周五");
  });
});

describe("纵轴刻度", () => {
  it.each([
    [0, [0]],
    [1, [0, 1]],
    [3, [0, 1, 2, 3]],
    [4, [0, 2, 4]],
    [21, [0, 10, 20, 30]],
    [312, [0, 200, 400]],
    [3_269, [0, 2_000, 4_000]],
    [17_000, [0, 10_000, 20_000]],
  ])("最大值 %i → %j", (max, ticks) => {
    expect(axisTicks(max)).toEqual(ticks);
  });

  it("最高一条永远盖得住最大值，横线不超过四条", () => {
    for (let max = 1; max < 200_000; max = Math.ceil(max * 1.07)) {
      const ticks = axisTicks(max);
      expect(ticks.at(-1), String(max)).toBeGreaterThanOrEqual(max);
      expect(ticks.length, String(max)).toBeLessThanOrEqual(4);
    }
  });
});
