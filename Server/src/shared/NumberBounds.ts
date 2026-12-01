/** 将值限制在上下界内。上下界颠倒时取上界，任一输入为 NaN 时返回 NaN。 */
export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
