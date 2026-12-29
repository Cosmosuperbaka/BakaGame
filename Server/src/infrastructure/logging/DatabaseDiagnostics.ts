import { isRecord } from "../../shared/Json";

/** Drizzle 把 SQL 和位置参数同时拼进 message 与 stack，mysql2 的消息也可能回显数据。 */
const FAILED_QUERY = /\bFailed query:/i;
const OPERATION = /^[\s(]*(select|insert|update|delete|replace|begin|commit|rollback)\b/i;
export const DATABASE_FAILURE = "数据库语句失败";

export const hasQueryText = (text: string): boolean => FAILED_QUERY.test(text);

/** 同时识别 Error 本体与 SDK 已展开的普通对象，不依赖 Error.name（Drizzle 默认是 Error）。 */
export const isDatabaseError = (value: unknown): boolean => {
  if (!isRecord(value)) return false;
  if (typeof value.query === "string" && Array.isArray(value.params)) return true;
  if (typeof value.sqlMessage === "string" || typeof value.sql === "string") return true;
  const message = value.message ?? value.errorMessage;
  return typeof message === "string" && hasQueryText(message);
};

const databaseCode = (value: unknown): string | undefined =>
  typeof value === "string" && /^[A-Z0-9_]{1,64}$/.test(value) ? value : undefined;

/** SDK 将 cause 拆成多条 exception，统一用同一份安全摘要标记这条异常链。 */
export const databaseFailureSummary = (error: unknown): string | undefined => {
  let database = false;
  for (let depth = 0; depth < 6 && isRecord(error); depth += 1) {
    database ||= isDatabaseError(error);
    const code = databaseCode(error.code);
    if (database && code) return `${DATABASE_FAILURE} (${code})`;
    error = error.cause;
  }
  return database ? DATABASE_FAILURE : undefined;
};

/** 调用帧只能从完整原始消息之后截取，绑定值自身也可能有换行或长得像帧。 */
const stackFrames = (value: Record<string, unknown>): string | undefined => {
  const message = value.message ?? value.errorMessage;
  if (typeof message !== "string" || !message || typeof value.stack !== "string") return;
  const offset = value.stack.indexOf(message);
  if (offset < 0) return;
  const frames = value.stack.slice(offset + message.length);
  return /^\r?\n\s+at /.test(frames) ? frames : undefined;
};

/** 只复制诊断字段。cause 由调用方沿用同一份深度和循环引用保护。 */
export const databaseErrorFields = (value: object): Record<string, unknown> => {
  const source = value as Record<string, unknown>;
  const query = source.query ?? source.sql;
  const operation =
    typeof query === "string" ? OPERATION.exec(query)?.[1].toUpperCase() : undefined;
  const errorMessage = operation ? `${DATABASE_FAILURE} (${operation})` : DATABASE_FAILURE;
  const name = source.name ?? source.errorName;
  const errorName =
    Array.isArray(source.params) && typeof source.query === "string"
      ? "DrizzleQueryError"
      : typeof name === "string"
        ? name
        : "Error";
  const frames = stackFrames(source);
  return {
    errorName,
    errorMessage,
    ...(frames && { stack: `${errorName}: ${errorMessage}${frames}` }),
    ...(databaseCode(source.code) && { code: source.code }),
    ...(typeof source.errno === "number" && { errno: source.errno }),
    ...(typeof source.sqlState === "string" &&
      /^[A-Z0-9]{5}$/.test(source.sqlState) && { sqlState: source.sqlState }),
    ...(typeof source.fatal === "boolean" && { fatal: source.fatal }),
    ...(typeof source.timeoutMs === "number" && { timeoutMs: source.timeoutMs }),
    ...("cause" in source && { cause: source.cause }),
  };
};
