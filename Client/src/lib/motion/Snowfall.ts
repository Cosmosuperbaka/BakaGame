/**
 * 节日落雪的动效令牌（见 components/common/snow/）。只被按需加载的落雪分片引用，
 * 不并进 CssTokens：那里的变量在首屏就要写进 :root。
 *
 * 距离单位是 CSS 像素，时间单位是秒。
 */

/** 雪花随远近变化的量：`far` 是最远最小的一粒，`near` 是最近最大的一粒，中间按远近插值。 */
export const flakeDepth = {
  radius: { far: 1.2, near: 4 },
  /** 下落速度：近处的看起来落得快。 */
  fall: { far: 15, near: 44 },
  /** 左右摆动的幅度与角速度。 */
  sway: { far: 5, near: 20 },
  swayRate: { slow: 0.35, fast: 1.05 },
} as const;

/** 贴着镜头飘过的几片：大、虚、快，只在首页出现。 */
export const closeFlake = {
  radius: { far: 4.5, near: 9 },
  fall: { far: 46, near: 78 },
  sway: { far: 18, near: 42 },
} as const;

/** 风：几个周期不成倍数的慢波叠加，方向与强弱一直在变，看不出循环。 */
export const wind = {
  /** 最近处的雪花被吹动的最大速度。 */
  strength: 26,
  waves: [
    { period: 23, share: 0.55 },
    { period: 9.7, share: 0.3 },
    { period: 4.1, share: 0.15 },
  ],
} as const;

/** 雪花数量变化时单片淡入淡出的时长：换页时雪是稀下来的，不是一下少掉一批。 */
export const flakeFade = 0.9;

/** 积雪从无到厚的全程，以及扫空的地方重新积满的时长。 */
export const ledgeGrowth = { settle: 150, refill: 36 } as const;

/** 指针扫雪。 */
export const snowSweep = {
  /** 边线以上、以下多少像素以内都算扫到：上面盖住最厚的雪再留一点余量，不必对准那一条边。 */
  above: 26,
  below: 14,
  /** 指针左右各扫净多宽，再往外多宽过渡到原来的厚度。 */
  core: 16,
  edge: 14,
  /** 扫净之后先空一会儿再积，占重新积满时长的比例。 */
  rest: 0.12,
} as const;

/** 扫落的碎雪：先被弹起一点，顺着扫的方向散开，再加速下坠并消散。 */
export const snowShed = {
  gravity: 520,
  /** 弹起与散开的初速度上限。 */
  hop: 46,
  scatter: 34,
  /** 碎雪沾上多少指针的横向速度，以及带起来的速度上限。 */
  carry: 0.22,
  maxCarry: 240,
  life: 0.95,
  /** 每扫掉多少平方像素的雪扬起一粒。 */
  areaPerBit: 24,
} as const;
