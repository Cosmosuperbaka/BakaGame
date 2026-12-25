/** 北京时间没有夏令时，偏移固定。 */
const BEIJING_OFFSET = "+08:00";
const BEIJING_OFFSET_MS = 8 * 3_600_000;

/** 年份固定四位：不设上限时浏览器允许继续往年份里打第五位，写完四位也不会跳到月份。 */
export const DATE_TIME_INPUT_MAX = "9999-12-31T23:59";

/**
 * `datetime-local` 输入框的值 ↔ epoch 毫秒；清空或写到一半时为 null。
 * 按北京时间读写，与全站的日期展示同一口径：填的是几点，别处看到的就是几点，不随设备时区变化。
 * 逐位键入年份时会先后得到 0002、0020 这样的年份，写回去必须原样补足四位，否则浏览器判为无效、把整格清空。
 */
export const toDateTimeInput = (at: number): string =>
  new Date(at + BEIJING_OFFSET_MS).toISOString().slice(0, DATE_TIME_INPUT_MAX.length);

export function fromDateTimeInput(value: string): number | null {
  const at = value ? Date.parse(value + BEIJING_OFFSET) : NaN;
  return Number.isFinite(at) ? at : null;
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");
/**
 * 同样的输入框，按填的人所在的时区读写：锦标赛的时刻一律按看的人的时区显示，填的时候也照这个来。
 * 用到的地方要写明是哪个时区。
 */
export function toLocalDateTimeInput(at: number): string {
  const date = new Date(at);
  const day = [pad(date.getFullYear(), 4), pad(date.getMonth() + 1), pad(date.getDate())];
  return `${day.join("-")}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalDateTimeInput(value: string): number | null {
  const at = value ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : null;
}
