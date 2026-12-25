import type { SnowDensity } from "@/lib/Snowfall";
import { closeFlake, flakeDepth, flakeFade, snowShed, wind } from "@/lib/motion/Snowfall";

/** 雪花的两种颜色，取自画布元素的计算样式：芯子与冷色的边。 */
export interface SnowPalette {
  core: string;
  rim: string;
}

interface Flake {
  x: number;
  y: number;
  /** 0 最远、1 最近。 */
  depth: number;
  phase: number;
  swayRate: number;
  /** 不透明度的进度，1 为完全显出；负值是还没轮到它显出来。增减数量时单片淡入淡出，不整批出现或消失。 */
  presence: number;
}

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
}

/** 从一段边沿上扫落的雪。 */
export interface SnowBurst {
  /** 这一段的左端与边线的高度。 */
  x: number;
  y: number;
  width: number;
  /** 扫掉的面积（平方像素），决定扬起多少粒。 */
  area: number;
  /** 指针的横向速度（像素每秒）。 */
  speed: number;
}

/** 每多少平方像素一片雪，以及无论屏幕多大的上限。 */
const AREA_PER_FLAKE = 8_200;
const MAX_FLAKES = 170;
const MAX_CLOSE_FLAKES = 14;
/** 同时在空中的碎雪上限：沿着顶栏来回猛扫时也不拖慢画面。 */
const MAX_BITS = 220;
/** 窄屏（手机）再少一些：屏幕小、离眼睛近，同样的密度看着更挤，电也更金贵。 */
const NARROW_WIDTH = 768;
const NARROW_SHARE = 0.8;

const DENSITY: Record<SnowDensity, { back: number; close: number; alpha: number }> = {
  home: { back: 1, close: 0.085, alpha: 1 },
  lobby: { back: 0.8, close: 0, alpha: 1 },
  sparse: { back: 0.24, close: 0, alpha: 0.7 },
};

/** 新补的雪先后错开显出的跨度，以单片淡入时长为单位。 */
const EMERGE_SPREAD = 3;

/** 掉帧减量的每一档与下限。 */
const SLOW_STEP = 0.7;
const MIN_QUALITY = 0.25;

/** 预先画好的雪花贴图边长；运行时只做缩放贴图，不逐片算渐变。 */
const SPRITE_SIZE = 48;
const TAU = Math.PI * 2;

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** 一片雪的贴图：芯子亮、边上带冷色；`crisp` 越大边缘越实。 */
function paintSprite(palette: SnowPalette, crisp: number): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = SPRITE_SIZE;
  sprite.height = SPRITE_SIZE;
  const ctx = sprite.getContext("2d");
  if (!ctx) return sprite;
  const center = SPRITE_SIZE / 2;
  const tint = ctx.createRadialGradient(
    center * 0.86,
    center * 0.82,
    0,
    center,
    center,
    center * 0.96
  );
  tint.addColorStop(0, palette.core);
  tint.addColorStop(0.3, palette.core);
  tint.addColorStop(1, palette.rim);
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  // 只留下圆形的一团：颜色与透明度分开画，任意颜色写法都不必换算出带透明度的版本
  const mask = ctx.createRadialGradient(center, center, center * crisp, center, center, center);
  mask.addColorStop(0, "rgb(0 0 0 / 1)");
  mask.addColorStop(1, "rgb(0 0 0 / 0)");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return sprite;
}

/**
 * 落雪的模拟与绘制。两张画布：`back` 垫在页面内容背后（卡片与面板是实底，天然挡住雪），
 * `front` 在内容之上、弹窗之下，只画首页的几片近雪与扫落的碎雪。
 * 本类不碰时间与 DOM 事件：调度见 SnowLoop，挂载见 SnowScene。
 */
export class SnowEngine {
  private readonly flakes: Flake[] = [];
  private readonly closeFlakes: Flake[] = [];
  private bits: Bit[] = [];
  private width = 0;
  private height = 0;
  private time = 0;
  private quality = 1;
  private alpha = 1;
  private density: SnowDensity = "sparse";
  private sprites: { soft: HTMLCanvasElement; crisp: HTMLCanvasElement } | null = null;
  private frontDirty = false;

  private readonly back: CanvasRenderingContext2D;
  private readonly front: CanvasRenderingContext2D;
  private readonly random: () => number;

  constructor(
    back: CanvasRenderingContext2D,
    front: CanvasRenderingContext2D,
    random: () => number = Math.random
  ) {
    this.back = back;
    this.front = front;
    this.random = random;
  }

  /** 目标雪花数：随画布面积、场景与机器快慢变化。 */
  get targetCount(): number {
    const share = this.width < NARROW_WIDTH ? NARROW_SHARE : 1;
    const full = Math.min(MAX_FLAKES, ((this.width * this.height) / AREA_PER_FLAKE) * share);
    return Math.round(full * DENSITY[this.density].back * this.quality);
  }

  get targetCloseCount(): number {
    const ratio = DENSITY[this.density].close;
    if (!ratio) return 0;
    const full = (this.width * this.height) / AREA_PER_FLAKE;
    return Math.min(MAX_CLOSE_FLAKES, Math.max(3, Math.round(full * ratio * this.quality)));
  }

  get flakeCount(): number {
    return this.flakes.length;
  }

  get bitCount(): number {
    return this.bits.length;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    // 拉宽窗口时把已有的雪按比例摊开，不让新露出的一侧空着
    const ratio = this.width ? width / this.width : 1;
    for (const flake of [...this.flakes, ...this.closeFlakes]) flake.x *= ratio;
    this.width = width;
    this.height = height;
    for (const ctx of [this.back, this.front]) {
      ctx.canvas.width = Math.round(width * pixelRatio);
      ctx.canvas.height = Math.round(height * pixelRatio);
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    }
  }

  setPalette(palette: SnowPalette): void {
    this.sprites = { soft: paintSprite(palette, 0.05), crisp: paintSprite(palette, 0.4) };
  }

  setDensity(density: SnowDensity): void {
    this.density = density;
  }

  /** 连续掉帧时减量；已到下限返回 false。 */
  reduce(): boolean {
    if (this.quality <= MIN_QUALITY) return false;
    this.quality = Math.max(MIN_QUALITY, this.quality * SLOW_STEP);
    return true;
  }

  /** 扬起刚扫落的碎雪。 */
  shed({ x, y, width, area, speed }: SnowBurst): void {
    // 慢慢挪动时每一下只扫掉不到一粒的量：零头按概率进位，累计起来不多不少
    const wanted = Math.floor(area / snowShed.areaPerBit + this.random());
    const count = Math.min(wanted, MAX_BITS - this.bits.length);
    const thickness = width > 0 ? area / width : 0;
    const carry = Math.min(snowShed.maxCarry, Math.max(-snowShed.maxCarry, speed * snowShed.carry));
    for (let index = 0; index < count; index += 1) {
      this.bits.push({
        x: x + this.random() * width,
        y: y - this.random() * thickness,
        vx: (this.random() * 2 - 1) * snowShed.scatter + carry * lerp(0.3, 1, this.random()),
        vy: -this.random() * snowShed.hop,
        radius: lerp(0.9, 2.9, this.random() ** 2),
        age: 0,
      });
    }
  }

  step(seconds: number): void {
    this.time += seconds;
    this.alpha += (DENSITY[this.density].alpha - this.alpha) * Math.min(1, seconds * 2);
    const breeze = wind.waves.reduce(
      (sum, { period, share }, index) =>
        sum + Math.sin((this.time / period) * TAU + index * 1.7) * share,
      0
    );
    this.advance(this.flakes, this.targetCount, seconds, breeze, flakeDepth);
    this.advance(this.closeFlakes, this.targetCloseCount, seconds, breeze, closeFlake);
    for (const bit of this.bits) {
      bit.age += seconds;
      bit.vy += snowShed.gravity * seconds;
      bit.x += bit.vx * seconds;
      bit.y += bit.vy * seconds;
    }
    this.bits = this.bits.filter((bit) => bit.age < snowShed.life);
  }

  private advance(
    flakes: Flake[],
    target: number,
    seconds: number,
    breeze: number,
    range: Pick<typeof flakeDepth, "fall"> | Pick<typeof closeFlake, "fall">
  ): void {
    // 补进来的雪散在整个画面里、一片片先后显出来：等它们全从顶上落满一屏要一分多钟
    while (flakes.length < target)
      flakes.push({
        ...this.spawn(),
        y: this.random() * this.height,
        presence: -this.random() * EMERGE_SPREAD,
      });
    const fade = seconds / flakeFade;
    for (let index = flakes.length - 1; index >= 0; index -= 1) {
      const flake = flakes[index]!;
      const leaving = index >= target;
      flake.presence = Math.min(1, flake.presence + (leaving ? -fade : fade));
      if (leaving && flake.presence <= 0) {
        flakes.splice(index, 1);
        continue;
      }
      flake.y += lerp(range.fall.far, range.fall.near, flake.depth) * seconds;
      flake.x += breeze * wind.strength * (0.35 + 0.65 * flake.depth) * seconds;
      flake.phase += flake.swayRate * seconds;
      if (flake.y > this.height + 12) Object.assign(flake, this.spawn());
      // 被风吹出一侧就从另一侧接上，左右两边始终有雪
      if (flake.x < -30) flake.x += this.width + 60;
      else if (flake.x > this.width + 30) flake.x -= this.width + 60;
    }
  }

  /** 一片从画面上沿之外落进来的雪。 */
  private spawn(): Flake {
    return {
      x: this.random() * this.width,
      y: -12,
      // 远处的多、近处的少，才有纵深
      depth: this.random() ** 2.1,
      phase: this.random() * TAU,
      swayRate: lerp(flakeDepth.swayRate.slow, flakeDepth.swayRate.fast, this.random()),
      presence: 1,
    };
  }

  draw(): void {
    const { back, front, sprites } = this;
    if (!sprites) return;
    back.clearRect(0, 0, this.width, this.height);
    for (const flake of this.flakes) {
      const { depth } = flake;
      // 中段最实，最远与最近都略虚：像有一个焦平面
      const sprite = depth > 0.12 && depth < 0.72 ? sprites.crisp : sprites.soft;
      const radius = lerp(flakeDepth.radius.far, flakeDepth.radius.near, depth);
      const x =
        flake.x + Math.sin(flake.phase) * lerp(flakeDepth.sway.far, flakeDepth.sway.near, depth);
      this.stamp(back, sprite, x, flake.y, radius, lerp(0.55, 0.95, depth) * flake.presence);
    }

    // 前景大多数时候是空的：没有东西可画就不去清一整张画布
    const busy = this.closeFlakes.length > 0 || this.bits.length > 0;
    if (busy || this.frontDirty) front.clearRect(0, 0, this.width, this.height);
    this.frontDirty = busy;
    for (const flake of this.closeFlakes) {
      const { depth } = flake;
      const radius = lerp(closeFlake.radius.far, closeFlake.radius.near, depth);
      const x =
        flake.x + Math.sin(flake.phase) * lerp(closeFlake.sway.far, closeFlake.sway.near, depth);
      this.stamp(front, sprites.soft, x, flake.y, radius, lerp(0.6, 0.38, depth) * flake.presence);
    }
    for (const bit of this.bits) {
      const left = 1 - bit.age / snowShed.life;
      this.stamp(front, sprites.crisp, bit.x, bit.y, bit.radius, Math.min(1, left * 2));
    }
    front.globalAlpha = 1;
    back.globalAlpha = 1;
  }

  private stamp(
    ctx: CanvasRenderingContext2D,
    sprite: HTMLCanvasElement,
    x: number,
    y: number,
    radius: number,
    alpha: number
  ): void {
    if (alpha <= 0) return;
    ctx.globalAlpha = alpha * this.alpha;
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  }
}
