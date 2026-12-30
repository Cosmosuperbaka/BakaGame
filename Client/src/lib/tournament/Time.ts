// ==================== 赛事时间 ====================
// 一律按看的人所在的时区显示，并写明是哪个时区；`timeZone` 只有测试会传。

type Parts = Record<"year" | "month" | "day" | "hour" | "minute", string>;
const formatters = new Map<string, Intl.DateTimeFormat>();
function partsOf(at: number, timeZone: string | undefined): Parts {
  const key = timeZone ?? "";
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    });
    formatters.set(key, formatter);
  }
  return Object.fromEntries(
    formatter.formatToParts(at).map(({ type, value }) => [type, value])
  ) as Parts;
}
const dayOf = ({ year, month, day }: Parts) => `${year}-${month}-${day}`;

/** 「M月D日 HH:MM」，不在今年的带上年份。 */
export function formatTournamentTime(at: number, now = Date.now(), timeZone?: string): string {
  const parts = partsOf(at, timeZone);
  const year = parts.year === partsOf(now, timeZone).year ? "" : `${parts.year}年`;
  return `${year}${parts.month}月${parts.day}日 ${parts.hour}:${parts.minute}`;
}

export const formatTournamentYear = (at: number, timeZone?: string) =>
  `${partsOf(at, timeZone).year}年`;
/** 往届赛事按月份分段，行首只写日子。 */
export function formatTournamentMonth(at: number, timeZone?: string): string {
  const { year, month } = partsOf(at, timeZone);
  return `${year}年${month}月`;
}
export const formatTournamentDay = (at: number, timeZone?: string) =>
  `${partsOf(at, timeZone).day}日`;

/** 只写到日子的一段：同一个月的只写一次月份，同一年的只写一次年份，同一天的只写一次。 */
export function tournamentDays(startAt: number, endAt: number, timeZone?: string): string {
  const start = partsOf(startAt, timeZone);
  const end = partsOf(endAt, timeZone);
  const from = `${start.year}年${start.month}月${start.day}日`;
  if (dayOf(start) === dayOf(end)) return from;
  const year = start.year === end.year ? "" : `${end.year}年`;
  const month = !year && start.month === end.month ? "" : `${end.month}月`;
  return `${from} – ${year}${month}${end.day}日`;
}

/** 只比较当地日历的年月日，夏令时切换前后相邻两天不一定相隔 24 小时。 */
const calendarDay = ({ year, month, day }: Parts) =>
  Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86_400_000;
const NEAR_DAYS = [
  { offset: -1, label: "昨天" },
  { offset: 0, label: "今天" },
  { offset: 1, label: "明天" },
];
/** 对局卡片上的开赛时刻：昨天、今天、明天直接这样写，其余写日期。 */
export function formatMatchTime(at: number, now = Date.now(), timeZone?: string): string {
  const parts = partsOf(at, timeZone);
  const distance = calendarDay(parts) - calendarDay(partsOf(now, timeZone));
  const near = NEAR_DAYS.find(({ offset }) => offset === distance);
  return near
    ? `${near.label} ${parts.hour}:${parts.minute}`
    : formatTournamentTime(at, now, timeZone);
}

/** 接在「预定」「原定」后面的时刻：今天的只写钟点。 */
export function formatPlanned(
  prefix: "预定" | "原定",
  at: number,
  now: number,
  timeZone?: string
): string {
  const time = formatMatchTime(at, now, timeZone).replace(/^今天 /, "");
  return `${prefix}${/^\d/.test(time) ? " " : ""}${time}`;
}

/** 一段时间的两头：同一天的只写一次日期，同一年的只写一次年份。 */
export function tournamentSpan(
  startAt: number,
  endAt: number,
  now = Date.now(),
  timeZone?: string
): [from: string, until: string] {
  const start = partsOf(startAt, timeZone);
  const end = partsOf(endAt, timeZone);
  const until =
    dayOf(start) === dayOf(end)
      ? `${end.hour}:${end.minute}`
      : formatTournamentTime(endAt, start.year === end.year ? endAt : now, timeZone);
  return [formatTournamentTime(startAt, now, timeZone), until];
}

/** 上面这些时刻是按哪个时区写的。偏移取那一刻的，夏令时前后会不一样。 */
export function tournamentTimeZone(
  at: number,
  timeZone?: string
): { name: string; offset: string } {
  const read = (timeZoneName: "long" | "shortOffset") =>
    new Intl.DateTimeFormat("zh-CN", { timeZone, timeZoneName })
      .formatToParts(at)
      .find(({ type }) => type === "timeZoneName")!.value;
  const offset = read("shortOffset").replace("GMT", "UTC");
  const name = read("long").replace("GMT", "UTC");
  // 有的时区没有中文名，浏览器会拿偏移顶上，这时只写一次。
  return { offset, name: name.startsWith("UTC") ? "" : name };
}

/** 「3 天 4 小时」「2 小时 5 分」「8 分」：离某个时刻还有多久，不足一分钟按一分钟。 */
export function formatTournamentWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days) return hours ? `${days} 天 ${hours} 小时` : `${days} 天`;
  if (hours) return rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
  return `${rest} 分钟`;
}

/** 「HH:MM:SS」：画面停在哪一刻，要精确到秒才对得上直播。 */
export const formatTournamentMoment = (at: number, timeZone?: string): string =>
  new Intl.DateTimeFormat("zh-CN", { timeStyle: "medium", hourCycle: "h23", timeZone }).format(at);

const pad = (value: number) => String(value).padStart(2, "0");
/** 整秒读作 `m:ss`；超过一小时读作 `h:mm:ss`。 */
export function formatTournamentClock(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours
    ? `${hours}:${pad(minutes)}:${pad(seconds % 60)}`
    : `${minutes}:${pad(seconds % 60)}`;
}
