import { expect, it } from "vitest";
import { bodyPath, dentProfile, patchProfile, snowProfile } from "./SnowProfile";

const SEEDS = Array.from({ length: 40 }, (_, index) => index * 13.7);
const peak = (samples: readonly { height: number }[]) =>
  Math.max(...samples.map(({ height }) => height));

it("积雪不高过卡片之间与顶栏留白，手机上的卡片更薄", () => {
  for (const seed of SEEDS) {
    expect(peak(snowProfile(360, seed, "card"))).toBeLessThanOrEqual(15);
    // 手机海报间距只有十几像素
    expect(peak(snowProfile(170, seed, "card"))).toBeLessThanOrEqual(10);
    // 顶栏的字离分隔线近
    expect(peak(snowProfile(1440, seed, "line"))).toBeLessThanOrEqual(7.5);
  }
});

it("卡片两端收到零，厚薄有起伏；同一颗种子每次都是同一段雪", () => {
  const samples = snowProfile(360, 5, "card");
  expect(samples[0]?.height).toBe(0);
  expect(samples.at(-1)?.height).toBe(0);
  const middle = samples.filter(({ x }) => x > 40 && x < 320).map(({ height }) => height);
  expect(Math.max(...middle) - Math.min(...middle)).toBeGreaterThan(1);
  expect(snowProfile(360, 5, "card")).toEqual(samples);
});

it("缺口只少掉指针附近的雪，补丁覆盖整个缺口", () => {
  const samples = snowProfile(360, 5, "card");
  const dent = { id: 1, x: 120, spread: 24 };
  const dented = dentProfile(samples, [dent]);
  const lossAt = (x: number) => {
    const index = samples.findIndex((sample) => sample.x >= x);
    return 1 - dented[index]!.height / samples[index]!.height;
  };
  expect(lossAt(120)).toBeGreaterThan(0.7);
  expect(lossAt(260)).toBeLessThan(0.01);
  const patch = patchProfile(samples, dent);
  expect(patch[0]!.x).toBeLessThan(100);
  expect(patch.at(-1)!.x).toBeGreaterThan(140);
  expect(bodyPath(dented, 5)).toMatch(/^M[^NaN]*Z$/);
});
