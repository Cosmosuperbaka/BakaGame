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
  /** 铲起的雪有几成压进雪球；碎开时按同样的比例松回去。 */
  packing: 0.62,
  /** 雪球前后各铲多宽（相对半径），以及再往外多宽过渡到原来的厚度。 */
  bite: 0.7,
  edge: 8,
  /** 指针离雪球边缘多远以内算推着它，再远就另起一个。 */
  grab: 26,
  /**
   * 雪球有分量：朝指针加速，追不上就落在后面，不贴着指针走。
   * `thrust` 是推动它的加速度，半径每多一个 `heavy` 就再费一倍的劲；`follow` 是快到指针时收住的快慢。
   */
  thrust: 2600,
  heavy: 18,
  follow: 0.11,
  maxSpeed: 520,
  /** 指针停下多久算松手；松手后按这个减速度停下。 */
  release: 0.14,
  friction: 950,
  /** 松手后滚到边缘，不到这个速度就停在边上，不翻下去。 */
  tip: 170,
  /** 翻下去时至少带着多少横向速度，免得贴着卡片的边直直掉下去。 */
  topple: 60,
  /** 停下多久之后化掉：一点小雪团很快就化，滚成形的留着等人来堆，雪人留得最久。 */
  linger: { crumb: 5, ball: 45, snowman: 240 },
  melt: 1.6,
} as const;

/** 雪球离开边线之后，以及什么样的碰撞会让它碎开。速度单位是像素每秒。 */
export const snowFall = {
  gravity: 1500,
  /** 落地超过这个速度就碎，低于它只是闷闷地墩一下。 */
  floor: 640,
  /** 撞上画面两侧超过这个速度就碎，低于它弹回来一点。 */
  side: 240,
  rebound: 0.25,
} as const;

/** 指针竖着打中雪球：打得越快伤得越重，攒够了才碎。 */
export const snowStrike = {
  /** 比这还慢只是路过。 */
  least: 600,
  /** 一下打碎一个雪球要多快；雪人更结实，按倍数算。 */
  grit: 4600,
  snowman: 1.7,
  /** 多久之后伤痕全部长好。 */
  heal: 9,
  /** 同一下只算一次。 */
  cooldown: 0.2,
  /** 刚推完或刚放下的这段时间里不算：把指针从雪球上移开本身就是一下竖划。 */
  grace: 0.5,
  /** 没打碎时崩掉几成。 */
  chip: 0.05,
} as const;

/** 抓起雪球：跟手的快慢，以及松手时最多带着多快的速度飞出去。 */
export const snowGrab = { follow: 0.03, throwSpeed: 720 } as const;

/** 雪球落地、挨打、被堆上来时的一下颤动：压扁的幅度与来回的快慢。 */
export const snowWobble = { squash: 0.13, tilt: 0.1, rate: 24, damping: 9 } as const;

/** 雪人：两个雪球叠起来之后，五官与手臂先后冒出来。 */
export const snowman = {
  /** 头的半径是身子的几成；差得太远时雪会挪一挪，挪到这个范围里。 */
  head: { least: 0.6, most: 0.8 },
  reshape: 0.16,
  /** 头叠稳多久之后开始长，相邻两样隔多久，每一样长多久。 */
  settle: 0.22,
  stagger: 0.17,
  sprout: 0.42,
  /** 转头看向指针的快慢。 */
  turn: 0.16,
  /** 散架后，胡萝卜与树枝落在地上多久之后消失。 */
  relic: 2.6,
} as const;

/** 落回边线上的雪：堆成一个小坡，再慢慢塌平，融进原来的积雪。 */
export const snowPile = {
  /** 雪堆的坡度（高比宽）。 */
  slope: 0.5,
  /** 连同原来的积雪最高堆到多高：不压住上面的内容，堆不下的向两边摊开。 */
  ceiling: { card: 24, row: 13, line: 14, ground: 30 },
  /** 雪堆塌下来的快慢；一粒碎雪落地摊开多宽。 */
  slump: 0.07,
  speck: 24,
  /** 雪球碎在边线上时，直接塌成雪堆的几成，其余溅成碎雪再落下来。 */
  heap: 0.6,
  /** 雪堆多久塌掉三分之二左右，以及表面的疙瘩多久抹平。 */
  sink: 32,
  smooth: 0.9,
} as const;

/** 碎雪扬起来的样子：弹起与散开的初速度上限、最大一粒的半径、多久消散。 */
export interface SnowPuff {
  hop: number;
  scatter: number;
  grain: number;
  life: number;
}

/** 扫落的碎雪：先被弹起一点，顺着扫的方向散开，再加速下坠；落到下面的边线上就积在那里，落空的半路消散。 */
export const snowShed = {
  gravity: 520,
  hop: 46,
  scatter: 34,
  grain: 2.9,
  /** 碎雪沾上多少指针的横向速度，以及带起来的速度上限。 */
  carry: 0.22,
  maxCarry: 240,
  life: 1.3,
  /** 每扫掉多少平方像素的雪扬起一粒。 */
  areaPerBit: 24,
} as const;

/** 雪球散开：压实的雪碎成更大的块，溅得更开，也撑得到落地。 */
export const snowCrush: SnowPuff = { hop: 170, scatter: 120, grain: 5.2, life: 2.4 };
