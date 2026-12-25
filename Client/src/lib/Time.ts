import { serverNow } from "@/stores/UseServerClock";

const rtf = new Intl.RelativeTimeFormat("zh-CN", { numeric: "always" });

/** 解析时间串；非法输入返回 null，调用方原样回退。 */
function parseInstant(dateStr: string): Date | null {
  const raw = dateStr.trim();
  // 纯日期缺时区，补零点按本地时间解析，避免被当成 UTC 而偏移一天。
  const then = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw);
  return Number.isNaN(then.getTime()) ? null : then;
}

/**
 * 格式化相对时间。
 * 基于原生 Intl.RelativeTimeFormat 实现自然中文表达，消除手写日历除法偏差。
 */
export function formatRelativeTime(dateStr: string): string {
  const then = parseInstant(dateStr);
  if (!then) return dateStr;

  const seconds = Math.floor((serverNow() - then.getTime()) / 1000);
  // 时钟偏差或未来时间戳，显示刚刚。
  if (seconds <= 0) return "刚刚";

  if (seconds < 60) return rtf.format(-seconds, "second");

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return rtf.format(-minutes, "minute");

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, "hour");

  const days = Math.floor(hours / 24);
  if (days < 30) return rtf.format(-days, "day");

  const months = Math.floor(days / 30);
  if (months < 12) return rtf.format(-months, "month");

  return rtf.format(-Math.floor(months / 12), "year");
}

/**
 * 粗略的时长：`45 分钟`、`2 小时`、`1 小时 30 分`、`7 天`、`1 天 12 小时`。
 * 只留最大的两档，为零的那档不写；不足一分钟按一分钟算。
 */
export function formatRoughSpan(milliseconds: number): string {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} 小时 ${minutes % 60} 分` : `${hours} 小时`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} 天 ${hours % 24} 小时` : `${days} 天`;
}

/** 绝对时间一律按北京时间写（与后台、构建时间同口径），格式器建一次复用，不随系统时区变化。 */
const ABSOLUTE_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  // h23：午夜写 00:00，不写 24:00。
  hourCycle: "h23",
});

const CLOCK_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** 当天的钟点，到秒：回放里一件事发生的时刻。 */
export const formatClockTime = (timestamp: number): string => CLOCK_FORMAT.format(timestamp);

const DAY_TIME_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** 哪天的几点几分：对局列表与回放标题。 */
export const formatDayTime = (timestamp: number): string => {
  const parts = Object.fromEntries(
    DAY_TIME_FORMAT.formatToParts(timestamp).map((part) => [part.type, part.value])
  );
  return `${parts.month} 月 ${parts.day} 日 ${parts.hour}:${parts.minute}`;
};

/**
 * 格式化绝对时间，用相对时间的悬停提示。
 * 「3 天前」说不出到底是哪一天，排查「我这边是不是旧版本」时需要确切时刻。
 */
export function formatAbsoluteTime(dateStr: string): string {
  const then = parseInstant(dateStr);
  if (!then) return dateStr;

  return ABSOLUTE_FORMAT.format(then);
}
