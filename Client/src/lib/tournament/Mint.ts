// ==================== 硬币与奖章的画法 ====================
// 都画在 96 见方的格子里，圆心在正中。

export type MintPoint = readonly [x: number, y: number];
export const MINT_CENTER = 48;
export const mintPolar = (radius: number, degrees: number): MintPoint => {
  const angle = (degrees * Math.PI) / 180;
  return [MINT_CENTER + radius * Math.cos(angle), MINT_CENTER + radius * Math.sin(angle)];
};
export const mintPoints = (...list: MintPoint[]) =>
  list.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
