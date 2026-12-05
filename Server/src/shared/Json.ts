/** 收窄可能来自 JSON 的值，排除数组和空值。 */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
