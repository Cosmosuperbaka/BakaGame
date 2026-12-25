import type { SnowDensity } from "@/lib/Snowfall";
import { closeFlake, flakeDepth, flakeFade, flakeStir, wind } from "@/lib/motion/Snowfall";
import { SnowBalls } from "./SnowBalls";
import { SnowBits } from "./SnowBits";
import type { SnowGround } from "./SnowGround";
import type { SnowmanColors } from "./Snowman";
import {
  createBallSprites,
  paintFlake,
  stampFlake,
  type BallStamp,
  type SnowPalette,
} from "./SnowSprites";
import { awayFromStroke, type SnowPath } from "./SnowSweep";

interface Flake {
  x: number;
  y: number;
  /** 0 最远、1 最近。 */
  depth: number;
  phase: number;
  swayRate: number;
  /** 被指针带起来的速度，慢慢归零。 */
  driftX: number;
  driftY: number;
  /** 不透明度的进度，1 为完全显出；负值是还没轮到它显出来。增减数量时单片淡入淡出，不整批出现或消失。 */
  presence: number;
}

/** 每多少平方像素一片雪，以及无论屏幕多大的上限。 */
const AREA_PER_FLAKE = 8_200;
const MAX_FLAKES = 170;
const MAX_CLOSE_FLAKES = 14;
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

const TAU = Math.PI * 2;

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** 雪花此刻看得见的横坐标：左右摆动画在落点之外。 */
const swayedX = ({ x, phase, depth }: Flake, sway: { far: number; near: number }) =>
  x + Math.sin(phase) * lerp(sway.far, sway.near, depth);

interface Sprites {
  soft: HTMLCanvasElement;
  crisp: HTMLCanvasElement;
  crumb: HTMLCanvasElement;
  ball: BallStamp;
  shadow: string;
  snowman: SnowmanColors;
}

/**
 * 落雪的模拟与绘制。两张画布：`back` 垫在页面内容背后（卡片与面板是实底，天然挡住雪），
 * `front` 在内容之上、弹窗之下，只画首页的几片近雪、雪球、雪人与碎雪。
 * 本类不碰时间与 DOM 事件：调度见 SnowLoop，挂载见 SnowScene。
 */
export class SnowEngine {
  readonly bits: SnowBits;
  readonly balls: SnowBalls;
  private readonly flakes: Flake[] = [];
  private readonly closeFlakes: Flake[] = [];
  private width = 0;
  private height = 0;
  private time = 0;
  private quality = 1;
  private alpha = 1;
  private density: SnowDensity = "sparse";
  private sprites: Sprites | null = null;
  private frontDirty = false;

  private readonly back: CanvasRenderingContext2D;
  private readonly front: CanvasRenderingContext2D;
  private readonly ground: SnowGround;
  private readonly random: () => number;

  constructor(
    back: CanvasRenderingContext2D,
    front: CanvasRenderingContext2D,
    ground: SnowGround,
    random: () => number = Math.random
  ) {
    this.back = back;
    this.front = front;
    this.ground = ground;
    this.random = random;
    this.bits = new SnowBits(ground, random);
    this.balls = new SnowBalls(ground, (burst, puff) => this.bits.shed(burst, puff));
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

  resize(width: number, height: number, pixelRatio: number): void {
    // 拉宽窗口时把已有的雪按比例摊开，不让新露出的一侧空着
    const ratio = this.width ? width / this.width : 1;
    for (const flake of [...this.flakes, ...this.closeFlakes]) flake.x *= ratio;
    this.width = width;
    this.height = height;
    Object.assign(this.ground, { width, height });
    for (const ctx of [this.back, this.front]) {
      ctx.canvas.width = Math.round(width * pixelRatio);
      ctx.canvas.height = Math.round(height * pixelRatio);
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    }
  }

  setPalette(palette: SnowPalette): void {
    const { stamp, crumb } = createBallSprites(palette);
    this.sprites = {
      soft: paintFlake(palette, 0.05),
      crisp: paintFlake(palette, 0.4),
      crumb,
      ball: stamp,
      shadow: palette.shadow,
      snowman: palette,
    };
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

  /** 指针划过空中：近旁的雪花被带着走，并向两侧让开。 */
  stir(path: SnowPath): void {
    const dx = path.x - path.fromX;
    const dy = path.y - path.fromY;
    const length = Math.hypot(dx, dy);
    if (length === 0) return;
    // 一下甩出很远时，每片雪也只吃到从身边经过的那一截
    const push = Math.min(length, flakeStir.reach) * flakeStir.drag;
    const stirLayer = (flakes: Flake[], sway: { far: number; near: number }) => {
      for (const flake of flakes) {
        const away = awayFromStroke(path, swayedX(flake, sway), flake.y);
        if (away.distance >= flakeStir.reach) continue;
        const near = 1 - away.distance / flakeStir.reach;
        const force = push * near * near * lerp(flakeStir.farShare, 1, flake.depth);
        const part = away.distance > 0 ? flakeStir.part / away.distance : 0;
        const driftX = flake.driftX + (dx / length + away.x * part) * force;
        const driftY = flake.driftY + (dy / length + away.y * part) * force;
        const over = Math.max(1, Math.hypot(driftX, driftY) / flakeStir.maxSpeed);
        flake.driftX = driftX / over;
        flake.driftY = driftY / over;
      }
    };
    stirLayer(this.flakes, flakeDepth.sway);
    stirLayer(this.closeFlakes, closeFlake.sway);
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
    this.ground.renew();
    this.balls.step(seconds);
    this.bits.step(seconds);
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
    const calm = Math.exp(-seconds / flakeStir.calm);
    for (let index = flakes.length - 1; index >= 0; index -= 1) {
      const flake = flakes[index]!;
      const leaving = index >= target;
      flake.presence = Math.min(1, flake.presence + (leaving ? -fade : fade));
      if (leaving && flake.presence <= 0) {
        flakes.splice(index, 1);
        continue;
      }
      const fall = lerp(range.fall.far, range.fall.near, flake.depth);
      flake.y += (fall + flake.driftY) * seconds;
      flake.x += (breeze * wind.strength * (0.35 + 0.65 * flake.depth) + flake.driftX) * seconds;
      flake.driftX *= calm;
      flake.driftY *= calm;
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
      driftX: 0,
      driftY: 0,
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
      stampFlake(back, depth > 0.12 && depth < 0.72 ? sprites.crisp : sprites.soft, {
        x: swayedX(flake, flakeDepth.sway),
        y: flake.y,
        radius: lerp(flakeDepth.radius.far, flakeDepth.radius.near, depth),
        alpha: lerp(0.55, 0.95, depth) * flake.presence * this.alpha,
      });
    }
    back.globalAlpha = 1;

    // 前景大多数时候是空的：没有东西可画就不去清一整张画布
    const busy = this.closeFlakes.length > 0 || this.balls.count > 0 || this.bits.count > 0;
    if (busy || this.frontDirty) front.clearRect(0, 0, this.width, this.height);
    this.frontDirty = busy;
    this.balls.draw(front, {
      stamp: sprites.ball,
      shadow: sprites.shadow,
      snowman: sprites.snowman,
    });
    for (const flake of this.closeFlakes) {
      const { depth } = flake;
      stampFlake(front, sprites.soft, {
        x: swayedX(flake, closeFlake.sway),
        y: flake.y,
        radius: lerp(closeFlake.radius.far, closeFlake.radius.near, depth),
        alpha: lerp(0.6, 0.38, depth) * flake.presence * this.alpha,
      });
    }
    this.bits.draw(front, sprites.crumb);
    front.globalAlpha = 1;
  }
}
