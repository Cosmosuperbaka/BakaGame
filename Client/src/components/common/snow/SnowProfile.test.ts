import { expect, it } from "vitest";
import { ledgeGrowth, snowPile, snowSweep } from "@/lib/motion/Snowfall";
import {
  bodyPath,
  coveredProfile,
  crestPath,
  pileCover,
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

/** 轮廓下面的面积（平方像素）。 */
const areaUnder = (samples: readonly SnowSample[]) =>
  samples.slice(1).reduce((sum, { x, height }, index) => {
    const before = samples[index]!;
    return sum + ((x - before.x) * (height + before.height)) / 2;
  }, 0);

it("落下来的雪堆成中间高两边低的一堆，落多少就多出多少", () => {
  const samples = snowProfile(600, 5, "ground");
  const { cover } = sweepCover(samples, null, 0, 600);
  const heap = coveredProfile(
    samples,
    pileCover(samples, cover, { at: 300, area: 800, spread: 50 }, "ground")
  );
  expect(areaUnder(heap)).toBeCloseTo(800, -1);
  expect(heightAt(heap, 300)).toBeGreaterThan(heightAt(heap, 270));
  expect(heightAt(heap, 270)).toBeGreaterThan(heightAt(heap, 255));
  expect(heightAt(heap, 420)).toBe(0);
});

it("堆到上限就向两边摊开，靠着端点的一堆往里折，都不少雪", () => {
  const samples = snowProfile(600, 5, "ground");
  const { cover } = sweepCover(samples, null, 0, 600);
  for (const [at, area] of [
    [300, 4000],
    [598, 900],
    [0, 900],
  ] as const) {
    const heap = coveredProfile(
      samples,
      pileCover(samples, cover, { at, area, spread: 40 }, "ground")
    );
    expect(peak(heap)).toBeLessThanOrEqual(snowPile.ceiling.ground);
    expect(areaUnder(heap)).toBeGreaterThan(area * 0.95);
    expect(areaUnder(heap)).toBeLessThan(area * 1.05);
  }
});

it("堆在卡片上的雪到了圆角照样收薄；再扫一把连新落的一起扫走", () => {
  const samples = snowProfile(360, 5, "card");
  const piled = pileCover(samples, null, { at: 355, area: 900, spread: 40 }, "card");
  const heap = coveredProfile(samples, piled);
  expect(heap.at(-1)!.height).toBe(0);
  expect(areaUnder(heap)).toBeGreaterThan(areaUnder(samples) + 300);
  const swept = sweepCover(samples, piled, 250, 360);
  expect(swept.removed).toBeGreaterThan(sweepCover(samples, null, 250, 360).removed + 200);
  expect(heightAt(coveredProfile(samples, swept.cover), 300)).toBe(0);
});

it("雪堆慢慢塌平，表面的疙瘩先抹掉，最后完全融进原来的雪", () => {
  const samples = snowProfile(600, 5, "ground");
  let cover = pileCover(samples, null, { at: 300, area: 200, spread: 10 }, "ground");
  const before = peak(cover.piled.map((height) => ({ height })));
  for (let index = 0; index < 20; index += 1) cover = refillCover(cover, 0.08)!;
  expect(peak(cover.piled.map((height) => ({ height })))).toBeLessThan(before * 0.8);
  let rounds = 0;
  for (let left: typeof cover | null = cover; left && rounds < 1000; rounds += 1)
    left = refillCover(left, 0.5);
  expect(rounds).toBeGreaterThan(20);
  expect(rounds).toBeLessThan(400);
});
