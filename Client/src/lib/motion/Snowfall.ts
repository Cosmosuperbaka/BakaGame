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

/**
 * 指针从空中划过：附近的雪花顺着指针的方向被带走、向两侧让开，再慢慢回到原来的落速。
 * 力度按指针移动的距离给，与鼠标每秒上报多少次无关。
 */
export const flakeStir = {
  /** 指针两侧多远以内的雪花会动，越近动得越厉害。 */
  reach: 150,
  /** 指针每移动 1 像素，正中的雪花得到多少速度（像素每秒），以及这份速度的上限。 */
  drag: 2.8,
  maxSpeed: 380,
  /** 向两侧让开的份量，相对于顺着指针的那一份。 */
  part: 0.5,
  /** 最远的雪花受力是最近的几成。 */
  farShare: 0.4,
  /** 速度衰减到三分之一左右要多久。 */
  calm: 0.75,
} as const;

/** 积雪从无到厚的全程，以及扫空的地方重新积满的时长。 */
export const ledgeGrowth = { settle: 36, refill: 12 } as const;

/** 指针竖着划过：扫掉积雪。 */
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

/** 指针横着划过：沿着边线滚雪球。 */
export const snowRoll = {
  /** 雪球最大能滚到多大（半径），按边线上方空着多少来定：不压住上面的字与按钮。 */
  radius: { card: 20, row: 11, line: 12, ground: 24 },
  /** 铲起的雪有几成压进雪球。 */
  packing: 0.62,
  /** 雪球前后各铲多宽（相对半径），以及再往外多宽过渡到原来的厚度。 */
  bite: 0.7,
  edge: 8,
  /** 指针离雪球边缘多远以内算推着它，再远就另起一个。 */
  grab: 26,
  /** 雪球追上指针的快慢与最高速度。 */
  follow: 0.05,
  maxSpeed: 1800,
  /** 指针停下多久算松手；松手后靠惯性滚，按这个减速度停下。 */
  release: 0.14,
  friction: 620,
  /** 刚松手的这段时间里竖着划过不会打散它：把指针从雪球上移开本身就是一下竖划。 */
  grace: 0.4,
  /** 停在边上多久之后化掉，化掉用多久。 */
  linger: 8,
  melt: 0.9,
  /** 滚出边缘之后：下坠的加速度，以及至少带着多少横向速度，免得贴着卡片的边直直掉下去。 */
  gravity: 1500,
  tip: 70,
} as const;

/** 碎雪扬起来的样子：弹起与散开的初速度上限、最大一粒的半径。 */
export interface SnowPuff {
  hop: number;
  scatter: number;
  grain: number;
}

/** 扫落的碎雪：先被弹起一点，顺着扫的方向散开，再加速下坠并消散。 */
export const snowShed = {
  gravity: 520,
  hop: 46,
  scatter: 34,
  grain: 2.9,
  /** 碎雪沾上多少指针的横向速度，以及带起来的速度上限。 */
  carry: 0.22,
  maxCarry: 240,
  life: 0.95,
  /** 每扫掉多少平方像素的雪扬起一粒。 */
  areaPerBit: 24,
} as const;

/** 雪球散开：压实的雪碎成更大的块，溅得也更开。 */
export const snowCrush: SnowPuff = { hop: 170, scatter: 120, grain: 5.2 };
