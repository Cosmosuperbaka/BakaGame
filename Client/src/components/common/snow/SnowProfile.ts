import type { SnowLedgeKind } from "@/lib/Snowfall";

/** 积雪轮廓上的一个采样点：`x` 自左缘起，`height` 是高出边线多少像素。 */
export interface SnowSample {
  x: number;
  height: number;
}

/** 被抖落的一处缺口：以 `x` 为中心、`spread` 为半宽的一段雪少了大半。 */
export interface SnowDent {
  id: number;
  x: number;
  spread: number;
}

/** 采样间距：再密看不出差别，再疏曲线会把小起伏抹平。 */
const SAMPLE_STEP = 7;
/** 两端另外加密的采样点（离端点多远）：雪边在这几像素里从零鼓起来，只按间距取会削成一个尖角。 */
const TIP_SAMPLES = [0.6, 1.8, 3.8];
/** 缺口中心还剩多少雪。 */
const DENT_FLOOR = 0.12;
/** 雪檐盖过边线往下搭多少：没有这一截，雪和卡片之间会露出一条缝。 */
const LIP = { base: 0.7, drip: 3.4 } as const;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (t: number) => t * t * (3 - 2 * t);

/** 整数格点上的伪随机值（0–1）：同一颗种子在任何宽度下都给出同一段起伏，拉宽窗口时雪不会重新洗牌。 */
function lattice(index: number, seed: number): number {
  const value = Math.sin(index * 127.1 + seed * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/** 一维平滑噪声（0–1）。`period` 是两个起伏之间的大致像素距离。 */
function noise(x: number, period: number, seed: number): number {
  const position = x / period;
  const index = Math.floor(position);
  const mix = smooth(position - index);
  return lattice(index, seed) * (1 - mix) + lattice(index + 1, seed) * mix;
}

/** 卡片越宽雪可以越厚，但有上限：再厚就要压到上一行的内容。 */
const cardThickness = (width: number) => Math.min(15, Math.max(7, 4 + width * 0.032));
/** 横贯整页的两种边：顶栏的字离分隔线近，只能薄；页脚上方是空的，可以堆高。 */
const DRIFT_THICKNESS = { line: 7.5, ground: 17 } as const;

/**
 * 生成一段积雪的轮廓。
 * 卡片：两端顺着圆角收薄，中间鼓起一两个雪包，厚薄偏向一侧，不是一条等宽的带子。
 * 横线：雪被风归拢成一段一段的，两段之间露出原来的分隔线。
 */
export function snowProfile(width: number, seed: number, kind: SnowLedgeKind): SnowSample[] {
  const count = Math.max(2, Math.ceil(width / SAMPLE_STEP));
  const taper = Math.min(34, width / 3);
  const inner = Array.from({ length: count - 1 }, (_, index) => (width * (index + 1)) / count);
  const tips = TIP_SAMPLES.flatMap((offset) => [offset, width - offset]);
  const positions = [0, ...inner, ...tips, width].sort((a, b) => a - b);
  return positions.map((x) => {
    const lump = noise(x, 38, seed + 7);
    const grain = noise(x, 15, seed + 19);
    if (kind !== "card") {
      const drift = smooth(clamp01((noise(x, 210, seed) - 0.3) / 0.62));
      const shape = drift * (0.62 + 0.28 * lump + 0.1 * grain);
      return { x, height: DRIFT_THICKNESS[kind] * shape };
    }
    const swell = smooth(noise(x, 104, seed));
    const lean = noise(x, width * 0.9, seed + 3);
    // 四分之一圆弧：两端贴着卡片圆角起，很快鼓成一个饱满的边
    const rise = 1 - clamp01(Math.min(x, width - x) / taper);
    const edge = Math.sqrt(1 - rise * rise);
    const shape = 0.25 + 0.42 * swell + 0.16 * lean + 0.13 * lump + 0.04 * grain;
    return { x, height: cardThickness(width) * shape * edge };
  });
}

/** 扣掉缺口之后的轮廓。 */
export function dentProfile(
  samples: readonly SnowSample[],
  dents: readonly SnowDent[]
): SnowSample[] {
  return samples.map(({ x, height }) => {
    const left = dents.reduce((rest, dent) => {
      const distance = (x - dent.x) / dent.spread;
      return rest * (1 - (1 - DENT_FLOOR) * Math.exp(-distance * distance * 1.6));
    }, 1);
    return { x, height: height * left };
  });
}

const fixed = (value: number) => Number(value.toFixed(2));

/** 过一串点的平滑曲线：以相邻两点的中点为端点、原点为控制点的二次曲线，没有折角。 */
function curveThrough(points: ReadonlyArray<readonly [number, number]>): string {
  const parts: string[] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const [x, y] = points[index]!;
    const [nextX, nextY] = points[index + 1]!;
    parts.push(`Q${fixed(x)} ${fixed(y)} ${fixed((x + nextX) / 2)} ${fixed((y + nextY) / 2)}`);
  }
  const [lastX, lastY] = points.at(-1)!;
  parts.push(`L${fixed(lastX)} ${fixed(lastY)}`);
  return parts.join("");
}

/** 雪檐下缘：贴着边线，厚的地方有几处垂下来一小团。边线在 y = 0，向上为负。 */
const lipOf = ({ x, height }: SnowSample, seed: number) =>
  LIP.base * clamp01(height / 2) + LIP.drip * clamp01(height / 8) * noise(x, 27, seed + 41) ** 2;

/** 雪的上缘：只描这一条，用来画迎光的边。 */
export function crestPath(samples: readonly SnowSample[]): string {
  const crest = samples.map(({ x, height }) => [x, -height] as const);
  return `M${fixed(crest[0]![0])} ${fixed(crest[0]![1])}${curveThrough(crest)}`;
}

/** 整块雪的闭合轮廓：上缘自左向右，下缘自右向左。 */
export function bodyPath(samples: readonly SnowSample[], seed: number): string {
  const lip = [...samples].reverse().map((sample) => [sample.x, lipOf(sample, seed)] as const);
  return `${crestPath(samples)}L${fixed(lip[0]![0])} ${fixed(lip[0]![1])}${curveThrough(lip)}Z`;
}

/** 缺口所在的那一段完整轮廓：从边线重新长起来，把缺口填平。 */
export function patchProfile(samples: readonly SnowSample[], dent: SnowDent): SnowSample[] {
  const reach = dent.spread * 2;
  return samples.filter(({ x }) => Math.abs(x - dent.x) <= reach);
}
