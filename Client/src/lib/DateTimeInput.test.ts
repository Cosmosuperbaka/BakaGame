import { describe, expect, it } from "vitest";
import {
  DATE_TIME_INPUT_MAX,
  fromDateTimeInput,
  fromLocalDateTimeInput,
  toDateTimeInput,
  toLocalDateTimeInput,
} from "./DateTimeInput";

describe("日期时间输入框的值", () => {
  it("按北京时间读写，与设备时区无关", () => {
    const newYear = Date.parse("2026-12-31T16:30:00Z");
    expect(toDateTimeInput(newYear)).toBe("2027-01-01T00:30");
    expect(fromDateTimeInput("2027-01-01T00:30")).toBe(newYear);
  });

  it.each(["0002-12-30T20:05", "0020-12-30T20:05", "0202-12-30T20:05", DATE_TIME_INPUT_MAX])(
    "年份逐位键入时先后得到的 %s 写回去仍是四位，不会被浏览器清空",
    (value) => {
      const at = fromDateTimeInput(value);
      expect(at).not.toBeNull();
      expect(toDateTimeInput(at!)).toBe(value);
    }
  );

  it("清空或没写完时浏览器给空串，当作没填", () => {
    expect(fromDateTimeInput("")).toBeNull();
    expect(fromLocalDateTimeInput("")).toBeNull();
  });

  it("按本机时区读写时，填的是几点，本机看到的就是几点", () => {
    const at = new Date(2027, 0, 3, 9, 5).getTime();
    expect(toLocalDateTimeInput(at)).toBe("2027-01-03T09:05");
    expect(fromLocalDateTimeInput("2027-01-03T09:05")).toBe(at);
  });

  it.each(["0002-12-30T20:05", "0202-12-30T20:05", DATE_TIME_INPUT_MAX])(
    "本机时区下逐位键入年份得到的 %s 也原样写回四位",
    (value) => {
      expect(toLocalDateTimeInput(fromLocalDateTimeInput(value)!)).toBe(value);
    }
  );
});
