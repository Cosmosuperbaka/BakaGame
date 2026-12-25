import { ledgeGrowth, snowPile, snowSweep } from "@/lib/motion/Snowfall";
import type { SnowLedgeKind } from "@/lib/Snowfall";

/** 积雪轮廓上的一个采样点：`x` 自左缘起，`height` 是高出边线多少像素。 */
export interface SnowSample {
  x: number;
  height: number;
}

/** 积雪被动过之后的样子，两份都与采样点一一对应。 */
export interface SnowCover {
  /** 原来的雪还剩几成：1 是完整，0 是扫净，负值是扫净后还要空一会儿才重新积。 */
  kept: readonly number[];
  /** 后来落上去的雪又堆了多高（像素）。 */
  piled: readonly number[];
}

/** 采样间距：再密看不出差别，再疏曲线会把小起伏抹平。 */
const SAMPLE_STEP = 7;
/** 两端另外加密的采样点（离端点多远）：雪边在这几像素里从零鼓起来，只按间距取会削成一个尖角。 */
const TIP_SAMPLES = [0.6, 1.8, 3.8];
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
    if (kind === "line" || kind === "ground") {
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

/** 采样点各自代表多宽的一段。 */
const spanAt = (samples: readonly SnowSample[], index: number) => {
  const { x } = samples[index]!;
  return ((samples[index + 1]?.x ?? x) - (samples[index - 1]?.x ?? x)) / 2;
};

/** 算上扫掉的与后来堆上的之后的轮廓。窗口拉宽后采样点变多，多出来的按没动过的雪算。 */
export function coveredProfile(
  samples: readonly SnowSample[],
  cover: SnowCover | null
): SnowSample[] {
  return samples.map(({ x, height }, index) => ({
    x,
    height: height * Math.max(0, cover?.kept[index] ?? 1) + (cover?.piled[index] ?? 0),
  }));
}

/**
 * 扫过 `from` 到 `to` 这一段：中间扫净，两侧缓坡接回原来的厚度。`removed` 是扫掉的面积（平方像素）。
 * `brush` 是两头各多扫多宽、再往外多宽是缓坡。
 */
export function sweepCover(
  samples: readonly SnowSample[],
  cover: SnowCover | null,
  from: number,
  to: number,
  brush: { core: number; edge: number } = snowSweep
): { cover: SnowCover; removed: number } {
  let removed = 0;
  const kept: number[] = [];
  const piled: number[] = [];
  samples.forEach(({ x, height }, index) => {
    const before = cover?.kept[index] ?? 1;
    const heap = cover?.piled[index] ?? 0;
    const distance = Math.max(from - x, x - to, 0);
    const slope = smooth(clamp01((distance - brush.core) / brush.edge));
    const after = Math.min(before, distance <= brush.core ? -snowSweep.rest : slope);
    kept.push(after);
    piled.push(heap * slope);
    const lost = (Math.max(0, before) - Math.max(0, after)) * height + heap * (1 - slope);
    removed += lost * spanAt(samples, index);
  });
  return { cover: { kept, piled }, removed };
}

/** 落在一处的雪：离左端多远、多大面积（平方像素）、向两边各摊开多宽。 */
export interface SnowHeap {
  at: number;
  area: number;
  spread: number;
}

/** 卡片两端留出的一截：雪堆到这里跟着圆角收薄，不在端点立成一堵墙。 */
const HEAP_TAPER = 20;
/** 堆不下时向两边摊开几轮，每轮宽多少。 */
const HEAP_ROUNDS = 7;
const HEAP_WIDEN = 1.6;

/** 把雪堆到边线上：中间高两边低，到了高度上限就向两边摊开；两端像有挡板，雪折回来，不凭空少掉。 */
export function pileCover(
  samples: readonly SnowSample[],
  cover: SnowCover | null,
  { at, area, spread }: SnowHeap,
  kind: SnowLedgeKind
): SnowCover {
  const width = samples.at(-1)!.x;
  const heights = coveredProfile(samples, cover).map(({ height }) => height);
  const piled = samples.map((_, index) => cover?.piled[index] ?? 0);
  const tapered = kind === "card" || kind === "row";
  const ceilings = samples.map(({ x }) => {
    const inset = clamp01(Math.min(x, width - x) / HEAP_TAPER);
    // 上限自己有起伏：雪堆满时顶上不是一块平台
    const uneven = 0.72 + 0.28 * noise(x, 46, 5);
    return snowPile.ceiling[kind] * uneven * (tapered ? Math.sqrt(inset * (2 - inset)) : 1);
  });
  let rest = area;
  let reach = spread;
  for (let round = 0; round < HEAP_ROUNDS && rest > 0.5; round += 1) {
    const hump = (offset: number) => smooth(clamp01(1 - Math.abs(offset) / reach));
    const shares = samples.map(({ x }, index) =>
      heights[index]! < ceilings[index]!
        ? hump(x - at) + hump(x + at) + hump(2 * width - x - at)
        : 0
    );
    const total = shares.reduce((sum, share, index) => sum + share * spanAt(samples, index), 0);
    const lift = total > 0 ? rest / total : 0;
    shares.forEach((share, index) => {
      const added = Math.min(lift * share, Math.max(0, ceilings[index]! - heights[index]!));
      heights[index]! += added;
      piled[index]! += added;
      rest -= added * spanAt(samples, index);
    });
    reach *= HEAP_WIDEN;
  }
  return { kept: samples.map((_, index) => cover?.kept[index] ?? 1), piled };
}

/** 雪堆矮到这个高度就当它平了：指数衰减自己到不了零。 */
const HEAP_FLAT = 0.15;

/** 过了 `seconds` 秒之后的样子：扫空的地方重新积，堆起来的抹平疙瘩、慢慢塌下去。全部复原时返回 null。 */
export function refillCover({ kept, piled }: SnowCover, seconds: number): SnowCover | null {
  const sunk = Math.exp(-seconds / snowPile.sink);
  const blend = (1 - Math.exp(-seconds / snowPile.smooth)) / 2;
  const next = {
    kept: kept.map((left) => Math.min(1, left + seconds / ledgeGrowth.refill)),
    piled: piled.map((height, index) => {
      const around = ((piled[index - 1] ?? height) + (piled[index + 1] ?? height)) / 2;
      const eased = (height + (around - height) * blend) * sunk;
      return eased < HEAP_FLAT ? 0 : eased;
    }),
  };
  const restored = next.kept.every((left) => left === 1) && next.piled.every((height) => !height);
  return restored ? null : next;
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

const crestCurve = (samples: readonly SnowSample[]) => {
  const crest = samples.map(({ x, height }) => [x, -height] as const);
  return `M${fixed(crest[0]![0])} ${fixed(crest[0]![1])}${curveThrough(crest)}`;
};

/** 雪的上缘：只描这一条，用来画迎光的边。没有雪的地方断开，扫净的边线上不留一道细线。 */
export function crestPath(samples: readonly SnowSample[]): string {
  const runs: SnowSample[][] = [];
  samples.forEach((sample, index) => {
    // 有雪的一段连同两头落到边线上的那一点
    const near = [samples[index - 1], sample, samples[index + 1]];
    if (!near.some((item) => item && item.height > 0)) return;
    if (index === 0 || runs.length === 0 || runs.at(-1)!.at(-1) !== samples[index - 1])
      runs.push([]);
    runs.at(-1)!.push(sample);
  });
  return runs.map(crestCurve).join("");
}

/** 整块雪的闭合轮廓：上缘自左向右，下缘自右向左。 */
export function bodyPath(samples: readonly SnowSample[], seed: number): string {
  const lip = [...samples].reverse().map((sample) => [sample.x, lipOf(sample, seed)] as const);
  return `${crestCurve(samples)}L${fixed(lip[0]![0])} ${fixed(lip[0]![1])}${curveThrough(lip)}Z`;
}
