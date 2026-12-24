import { expect, it } from "vitest";
import { ledgeGrowth, snowSweep } from "@/lib/motion/Snowfall";
import {
  bodyPath,
  coveredProfile,
  crestPath,
  refillCover,
  snowProfile,
  sweepCover,
  type SnowSample,
} from "./SnowProfile";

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

const heightAt = (samples: readonly SnowSample[], x: number) =>
  samples.find((sample) => sample.x >= x)!.height;

it("划过的一段扫净，远处原样不动；同一处再扫一次扫不出雪", () => {
  const samples = snowProfile(360, 5, "card");
  const first = sweepCover(samples, null, 100, 180);
  const swept = coveredProfile(samples, first.cover);
  for (const x of [100, 140, 175]) expect(heightAt(swept, x)).toBe(0);
  expect(heightAt(swept, 260)).toBe(heightAt(samples, 260));
  expect(first.removed).toBeGreaterThan(0);
  expect(bodyPath(swept, 5)).toMatch(/^M[^NaN]*Z$/);
  // 描边从扫净的一段断开，剩左右两截
  expect(crestPath(samples).match(/M/g)).toHaveLength(1);
  expect(crestPath(swept).match(/M/g)).toHaveLength(2);
  expect(sweepCover(samples, first.cover, 100, 180).removed).toBe(0);
  // 接着往旁边扫，只算新扫掉的那一截，之前扫净的不会长回来
  const second = sweepCover(samples, first.cover, 180, 230);
  expect(second.removed).toBeGreaterThan(0);
  expect(heightAt(coveredProfile(samples, second.cover), 140)).toBe(0);
});

it("扫净后先空一会儿，再积回原来的厚度", () => {
  const samples = snowProfile(360, 5, "card");
  const { cover } = sweepCover(samples, null, 100, 180);
  const resting = refillCover(cover, ledgeGrowth.refill * snowSweep.rest * 0.9)!;
  expect(heightAt(coveredProfile(samples, resting), 140)).toBe(0);
  const half = refillCover(cover, ledgeGrowth.refill * 0.6)!;
  const height = heightAt(coveredProfile(samples, half), 140);
  expect(height).toBeGreaterThan(0);
  expect(height).toBeLessThan(heightAt(samples, 140));
  expect(refillCover(cover, ledgeGrowth.refill * 1.2)).toBeNull();
});
