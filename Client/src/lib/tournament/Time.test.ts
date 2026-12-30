import { describe, expect, it } from "vitest";
import {
  formatMatchTime,
  formatPlanned,
  formatTournamentClock,
  formatTournamentDay,
  formatTournamentMonth,
  formatTournamentTime,
  formatTournamentWait,
  tournamentDays,
  tournamentSpan,
  tournamentTimeZone,
} from "./Time";

/** 上海 2026-12-24 20:00，东京 21:00，纽约 07:00。 */
const EVENING = Date.UTC(2026, 11, 24, 12);
const HOUR = 3_600_000;
const SHANGHAI = "Asia/Shanghai";
const NEW_YORK = "America/New_York";

describe("赛事时间", () => {
  it("同一时刻按各自的时区写", () => {
    expect(formatTournamentTime(EVENING, EVENING, SHANGHAI)).toBe("12月24日 20:00");
    expect(formatTournamentTime(EVENING, EVENING, NEW_YORK)).toBe("12月24日 07:00");
    expect(formatTournamentTime(EVENING, Date.UTC(2027, 5), SHANGHAI)).toBe("2026年12月24日 20:00");
  });

  it("往届赛事的月份与日子也按各自的时区算", () => {
    const midnight = Date.UTC(2026, 11, 31, 17);
    expect(formatTournamentMonth(midnight, SHANGHAI)).toBe("2027年1月");
    expect(formatTournamentDay(midnight, SHANGHAI)).toBe("1日");
    expect(formatTournamentMonth(midnight, NEW_YORK)).toBe("2026年12月");
    expect(formatTournamentDay(midnight, NEW_YORK)).toBe("31日");
  });

  it("写明是哪个时区；偏移随夏令时变", () => {
    expect(tournamentTimeZone(EVENING, SHANGHAI)).toEqual({
      name: "中国标准时间",
      offset: "UTC+8",
    });
    expect(tournamentTimeZone(EVENING, NEW_YORK).offset).toBe("UTC-5");
    expect(tournamentTimeZone(Date.UTC(2026, 6), NEW_YORK).offset).toBe("UTC-4");
  });

  it("一段时间里重复的日期与年份只写一次", () => {
    const span = (hours: number) =>
      tournamentSpan(EVENING, EVENING + hours * HOUR, EVENING, SHANGHAI);
    expect(span(2)).toEqual(["12月24日 20:00", "22:00"]);
    expect(span(26)).toEqual(["12月24日 20:00", "12月25日 22:00"]);
    expect(span(24 * 10)).toEqual(["12月24日 20:00", "2027年1月3日 20:00"]);
  });

  it("只写日子的一段：重复的年月只写一次，同一天的只写一次", () => {
    const days = (hours: number) => tournamentDays(EVENING, EVENING + hours * HOUR, SHANGHAI);
    expect(days(2)).toBe("2026年12月24日");
    expect(days(26)).toBe("2026年12月24日 – 25日");
    expect(days(24 * 10)).toBe("2026年12月24日 – 2027年1月3日");
    expect(tournamentDays(EVENING - 720 * HOUR, EVENING, NEW_YORK)).toBe(
      "2026年11月24日 – 12月24日"
    );
  });

  it("开赛时刻离得近时直接说昨天、今天、明天，按看的人的日界", () => {
    expect(formatMatchTime(EVENING + 3 * HOUR, EVENING, SHANGHAI)).toBe("今天 23:00");
    expect(formatMatchTime(EVENING + 5 * HOUR, EVENING, SHANGHAI)).toBe("明天 01:00");
    expect(formatMatchTime(EVENING + 5 * HOUR, EVENING, NEW_YORK)).toBe("今天 12:00");
    expect(formatMatchTime(EVENING - 21 * HOUR, EVENING, SHANGHAI)).toBe("昨天 23:00");
    expect(formatMatchTime(EVENING + 72 * HOUR, EVENING, SHANGHAI)).toBe("12月27日 20:00");
  });

  it("预定与原定的时刻：今天的只写钟点", () => {
    expect(formatPlanned("预定", EVENING + 3 * HOUR, EVENING, SHANGHAI)).toBe("预定 23:00");
    expect(formatPlanned("原定", EVENING - 21 * HOUR, EVENING, SHANGHAI)).toBe("原定昨天 23:00");
  });

  it("夏令时切换时按当地日历认昨天、今天和明天", () => {
    const at = (local: string, now: string) =>
      formatMatchTime(Date.parse(local), Date.parse(now), NEW_YORK);
    const spring = "2026-03-07T23:30:00-05:00";
    expect(at("2026-03-08T23:00:00-04:00", spring)).toBe("明天 23:00");
    expect(at("2026-03-09T02:00:00-04:00", spring)).toBe("3月9日 02:00");
    const fall = "2026-11-01T23:30:00-05:00";
    expect(at("2026-11-01T12:00:00-05:00", fall)).toBe("今天 12:00");
    expect(at("2026-10-31T23:45:00-04:00", fall)).toBe("昨天 23:45");
  });

  it("还有多久只写最大的两档", () => {
    expect(formatTournamentWait(30_000)).toBe("1 分钟");
    expect(formatTournamentWait(125 * 60_000)).toBe("2 小时 5 分");
    expect(formatTournamentWait(2 * HOUR)).toBe("2 小时");
    expect(formatTournamentWait(76 * HOUR + 60_000)).toBe("3 天 4 小时");
  });

  it("读秒超过一小时才带小时", () => {
    expect(formatTournamentClock(65)).toBe("1:05");
    expect(formatTournamentClock(3665)).toBe("1:01:05");
  });
});
