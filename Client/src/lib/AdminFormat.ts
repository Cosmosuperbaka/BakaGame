import type { RecordedGameKind } from "@bakagame/shared";
import { formatRelativeTime } from "@/lib/Time";
import { serverNow } from "@/stores/UseServerClock";

/** 管理后台共用的文案与格式：游戏名、审计动作、北京时间。 */

export const GAME_LABELS: Record<RecordedGameKind, string> = {
  faker: "谁是卧底",
  song: "猜歌",
  cee: "那个游戏",
};

export const GAME_OPTIONS: Array<{ value: RecordedGameKind; label: string }> = [
  { value: "faker", label: GAME_LABELS.faker },
  { value: "song", label: GAME_LABELS.song },
  { value: "cee", label: GAME_LABELS.cee },
];

/** 按游戏筛选的选项；空字符串是不限。 */
export const GAME_FILTER: Array<{ value: RecordedGameKind | ""; label: string }> = [
  { value: "", label: "全部" },
  ...GAME_OPTIONS,
];

/** 审计动作名与服务端 `AdminService` 的写操作一一对应；未知动作原样显示。 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "user.ban": "封禁用户",
  "user.unban": "解封用户",
  "user.setRole": "修改角色",
  "user.revokeSessions": "强制下线",
  "user.grantBadge": "授予徽章",
  "user.revokeBadge": "撤销徽章",
  "feedback.reply": "回复反馈",
  "feedback.setStatus": "修改反馈状态",
  "room.close": "关闭房间",
  "room.kick": "移出玩家",
  "runtimeSetting.update": "修改运行期设置",
  "statusEvent.create": "发布状态事件",
  "statusEvent.update": "修改状态事件",
  "statusEvent.delete": "删除状态事件",
};

export const auditActionLabel = (action: string) => AUDIT_ACTION_LABELS[action] ?? action;

export const ROLE_LABELS = { user: "用户", admin: "管理员" } as const;

// 后台给运营看，时刻一律按北京时间写，不随浏览器所在时区漂移。h23：午夜写 00:00，不写 24:00。
const dateTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const shortDateTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const clock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const calendar = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

/** 北京时间的年、月、日。 */
const calendarOf = (date: Date) => {
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(calendar.formatToParts(date).find((part) => part.type === type)?.value);
  return { year: read("year"), month: read("month"), day: read("day") };
};

const parse = (value: string | number) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** `2026/10/13 08:05` */
export const formatDateTime = (value: string | number) => {
  const date = parse(value);
  return date ? dateTime.format(date) : String(value);
};

/** `10/13 08:05`，表格里省掉年份。 */
export const formatShortDateTime = (value: string | number) => {
  const date = parse(value);
  return date ? shortDateTime.format(date) : String(value);
};

/** `08:05` */
export const formatClock = (value: string | number) => {
  const date = parse(value);
  return date ? clock.format(date) : String(value);
};

/** `今天`、`昨天`、`12 月 20 日`；跨了年又隔得远才带年份。按北京时间的零点换日。 */
export const formatDay = (value: string | number) => {
  const date = parse(value);
  if (!date) return String(value);
  const then = calendarOf(date);
  const now = calendarOf(new Date(serverNow()));
  const ago =
    (Date.UTC(now.year, now.month - 1, now.day) - Date.UTC(then.year, then.month - 1, then.day)) /
    86_400_000;
  if (ago === 0) return "今天";
  if (ago === 1) return "昨天";
  const day = `${then.month} 月 ${then.day} 日`;
  // 元旦前后看上个月的事，不写年份也认得出是哪一天。
  return then.year === now.year || Math.abs(ago) < 300 ? day : `${then.year} 年 ${day}`;
};

/** `昨天 22:10`、`12 月 20 日 22:10`：列表与说明里的时刻都用它，完整写法留给悬停。 */
export const formatMoment = (value: string | number) =>
  parse(value) ? `${formatDay(value)} ${formatClock(value)}` : String(value);

/** `刚刚`、`8 分钟前`：数字两侧留空格，与后台其它数字同一写法。 */
export const formatAgo = (value: string | number) => {
  const date = parse(value);
  return date ? formatRelativeTime(date.toISOString()).replace(/^\d+/, "$& ") : String(value);
};

/** 时长只留最大的两档：`42 秒`、`3 分 05 秒`、`2 小时 03 分`、`1 天 4 小时`。 */
export const formatSpan = (milliseconds: number) => {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${String(seconds % 60).padStart(2, "0")} 秒`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时 ${String(minutes % 60).padStart(2, "0")} 分`;
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
};

/** 两个时刻之间的时长；有一头读不懂时给空串。 */
export const formatDuration = (from: string, to: string) => {
  const start = parse(from);
  const end = parse(to);
  return start && end ? formatSpan(end.getTime() - start.getTime()) : "";
};

export const formatNumber = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : value.toLocaleString("zh-CN");

/** 接口耗时：`84 毫秒`、`1.9 秒`。 */
export const formatMs = (value: number) =>
  value < 1000 ? `${Math.round(value)} 毫秒` : `${(value / 1000).toFixed(1)} 秒`;

/** 封禁时长选项（小时）；`0` 表示永久。 */
export const BAN_DURATIONS = [
  { value: "24", label: "1 天" },
  { value: "168", label: "7 天" },
  { value: "720", label: "30 天" },
  { value: "0", label: "永久" },
];
