import type { AdminOverview } from "@bakagame/shared";
import { formatNumber } from "@/lib/AdminFormat";
import { GAME_OPTIONS } from "@/lib/GameLabels";

export type Day = AdminOverview["daily"][number];

export type MetricKey = "visitors" | "views" | "newUsers" | "games";

export interface Metric {
  label: string;
  unit: string;
  read: (day: Day) => number;
  /** 看某一天时跟在总数后面的一句。 */
  detail?: (day: Day) => string;
}

const gamesOf = (day: Day) =>
  GAME_OPTIONS.reduce((total, { value }) => total + day.games[value], 0);

export const METRICS: Record<MetricKey, Metric> = {
  visitors: {
    label: "访客",
    unit: "人",
    read: (day) => day.visitors,
    detail: (day) => `其中登录了的 ${formatNumber(day.signedInVisitors)} 人`,
  },
  views: { label: "浏览", unit: "次", read: (day) => day.views },
  newUsers: { label: "注册", unit: "人", read: (day) => day.newUsers },
  games: {
    label: "对局",
    unit: "局",
    read: gamesOf,
    detail: (day) =>
      `${GAME_OPTIONS.map(({ value, label }) => `${label} ${formatNumber(day.games[value])}`).join("，")}；${formatNumber(day.roundPlayers)} 人次参加`,
  },
};

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/**
 * 一天怎么称呼：最后一根是今天，前一根是昨天，其余写月日。
 * 按位置认而不看本机时钟：接口给到哪天就是哪天，页面开过零点也不会把旧的那根叫成今天。
 */
export const dayName = (daily: readonly Day[], index: number): string => {
  if (index === daily.length - 1) return "今天";
  if (index === daily.length - 2) return "昨天";
  const [, month, day] = (daily[index]?.day ?? "").split("-").map(Number);
  return `${month} 月 ${day} 日`;
};

/** `12 月 18 日 周五`；今天、昨天也带上星期，看得出周末效应。 */
export const dayTitle = (daily: readonly Day[], index: number): string => {
  const weekday = WEEKDAYS[new Date(`${daily[index]?.day}T00:00:00Z`).getUTCDay()];
  return weekday ? `${dayName(daily, index)} ${weekday}` : dayName(daily, index);
};

/** 今天还没过完，不算进平均。小数只在数目很小时留一位，免得「平均每天 0」。 */
export const summarize = (daily: readonly Day[], read: Metric["read"]) => {
  const values = daily.map(read);
  const today = values.at(-1) ?? 0;
  const before = values.slice(0, -1);
  const mean = before.reduce((sum, value) => sum + value, 0) / Math.max(1, before.length);
  return {
    today,
    yesterday: before.at(-1) ?? null,
    average: before.length ? (mean < 10 ? Math.round(mean * 10) / 10 : Math.round(mean)) : null,
    days: before.length,
  };
};

/** 最多分成几格：两三条横线足够读数，再多就成了格子纸。 */
const MAX_STEPS = 3;

/** 从 0 起的整齐刻度，最高一条不低于最大值；全是 0 时只有底线。 */
export const axisTicks = (max: number): number[] => {
  if (max <= 0) return [0];
  let step = 1;
  while (Math.ceil(max / step) > MAX_STEPS) {
    // 1、2、5、10、20、50……
    step *= String(step).startsWith("2") ? 2.5 : 2;
  }
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step);
};
