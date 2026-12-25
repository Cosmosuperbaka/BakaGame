import { snowCrush, snowRoll, type SnowPuff } from "@/lib/motion/Snowfall";
import type { SnowBurst } from "./SnowBits";
import type { BallStamp } from "./SnowSprites";
import { awayFromStroke, type SnowPath } from "./SnowSweep";

/** 雪球滚在上面的一条积雪边线。 */
export interface SnowTrack {
  /** 边线此刻在视口里的两端与高度；已经不在页面上时为 null。 */
  edge: () => { left: number; right: number; y: number } | null;
  /** 铲起离左端 `from` 到 `to` 这一段的雪，两头各多铲 `core`；返回铲到的面积（平方像素）。 */
  scoop: (from: number, to: number, core: number) => number;
  /** 这条边上的雪球最大能滚到多大。 */
  maxRadius: number;
}

interface Ball {
  /** 停靠的边线；滚出边缘、正在下坠时为 null。 */
  track: SnowTrack | null;
  /** 球心，视口坐标。在边线上时每一帧按边线的位置重算，页面滚动时跟着走。 */
  x: number;
  y: number;
  /** 离边线左端多远。 */
  along: number;
  vx: number;
  vy: number;
  area: number;
  angle: number;
  /** 指针要把它推到离左端多远的地方；松手后为 null。 */
  aim: number | null;
  /** 距上一次被推过了多久。 */
  idle: number;
}

type Edge = NonNullable<ReturnType<SnowTrack["edge"]>>;

/** 同时存在的雪球上限，超出时最早的一个散掉。 */
const MAX_BALLS = 6;
/** 比这还小的不成球：松手后直接撤掉。 */
const MIN_RADIUS = 1.5;
/** 刚起头、还没有半径时也要能铲到雪。 */
const MIN_BITE = 4;
/** 一帧里挪动不到这么多就当它停着，不去铲雪。 */
const STILL = 0.05;
/** 指针在雪球顶上多高以内也算碰着它。 */
const HEADROOM = 8;
/** 竖着划过时，离雪球表面多近算打中。 */
const SMASH_MARGIN = 4;
/** 滚到最大之后再铲起的雪，有几成从雪球上掉下来看得见。 */
const SPILL = 0.4;

const areaOf = (radius: number) => Math.PI * radius * radius;
const radiusOf = ({ area }: Ball) => Math.sqrt(area / Math.PI);
const within = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));

/** 沿边线滚的雪球：推着走、沾雪变大，松手后靠惯性滚一段，滚出边缘就掉下去摔碎。 */
export class SnowBalls {
  private balls: Ball[] = [];
  private readonly shed: (burst: SnowBurst, puff?: SnowPuff) => void;

  constructor(shed: (burst: SnowBurst, puff?: SnowPuff) => void) {
    this.shed = shed;
  }

  get count(): number {
    return this.balls.length;
  }

  /** 这条边上最高的雪球连同一点余量有多高；没有雪球时为 0。 */
  heightOn(track: SnowTrack): number {
    const heights = this.balls
      .filter((ball) => ball.track === track)
      .map((ball) => radiusOf(ball) * 2 + HEADROOM);
    return Math.max(0, ...heights);
  }

  /** 指针顺着边线从 `from` 划到 `to`（视口横坐标）：推着手边的雪球走，手边没有就从这里滚起一个。 */
  push(track: SnowTrack, from: number, to: number): void {
    const edge = track.edge();
    if (!edge) return;
    const ball = this.reach(track, from) ?? this.start(track, edge, from, to);
    if (!ball) return;
    ball.aim = to - edge.left;
    ball.idle = 0;
  }

  /** 指针离开了这条边：雪球带着现在的速度自己滚。 */
  release(track: SnowTrack): void {
    for (const ball of this.balls) if (ball.track === track) ball.aim = null;
  }

  /** 竖着划过的一笔：碰到的雪球散成碎雪。 */
  smash(path: SnowPath): void {
    this.balls = this.balls.filter((ball) => {
      if (ball.track && ball.idle < snowRoll.grace) return true;
      const { distance } = awayFromStroke(path, ball.x, ball.y);
      if (distance > radiusOf(ball) + SMASH_MARGIN) return true;
      this.crush(ball);
      return false;
    });
  }

  step(seconds: number, width: number, height: number): void {
    for (const ball of this.balls) {
      ball.idle += seconds;
      const edge = ball.track?.edge();
      if (ball.track && edge) this.roll(ball, ball.track, edge, seconds);
      else this.fall(ball, seconds);
    }
    this.merge();
    this.balls = this.balls.filter((ball) => {
      const radius = radiusOf(ball);
      if (ball.track) return ball.aim !== null || radius >= MIN_RADIUS;
      if (ball.y + radius < height) return ball.x > -radius && ball.x < width + radius;
      this.crush(ball);
      return false;
    });
  }

  draw(ctx: CanvasRenderingContext2D, stamp: BallStamp, shadow: string): void {
    for (const ball of this.balls) {
      const radius = radiusOf(ball);
      if (ball.track) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = shadow;
        ctx.beginPath();
        ctx.ellipse(ball.x + radius * 0.14, ball.y + radius, radius * 0.86, 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      stamp(ctx, { x: ball.x, y: ball.y, radius, angle: ball.angle });
    }
  }

  private reach(track: SnowTrack, x: number): Ball | undefined {
    const here = this.balls.filter((ball) => ball.track === track);
    // 推得快时雪球落在指针后面：正推着的那个不看远近
    return (
      here.find((ball) => ball.aim !== null) ??
      here.find((ball) => Math.abs(ball.x - x) <= radiusOf(ball) + snowRoll.grab)
    );
  }

  private start(track: SnowTrack, edge: Edge, from: number, to: number): Ball | undefined {
    // 还没划到边线上，或者正要划出去：不凭空在端点冒一个出来
    if (to < edge.left || to > edge.right) return undefined;
    const x = Math.min(edge.right, Math.max(edge.left, from));
    const ball: Ball = {
      track,
      x,
      y: edge.y,
      along: x - edge.left,
      vx: 0,
      vy: 0,
      area: 0,
      angle: 0,
      aim: null,
      idle: 0,
    };
    if (this.balls.length >= MAX_BALLS) this.crush(this.balls.shift()!);
    this.balls.push(ball);
    return ball;
  }

  private roll(ball: Ball, track: SnowTrack, edge: Edge, seconds: number): void {
    if (ball.idle > snowRoll.release) ball.aim = null;
    let moved: number;
    if (ball.aim === null) {
      const slowed = Math.max(0, Math.abs(ball.vx) - snowRoll.friction * seconds);
      ball.vx = Math.sign(ball.vx) * slowed;
      moved = ball.vx * seconds;
    } else {
      const closing = (ball.aim - ball.along) * (1 - Math.exp(-seconds / snowRoll.follow));
      moved = within(closing, snowRoll.maxSpeed * seconds);
      if (seconds > 0) ball.vx = moved / seconds;
    }
    const from = ball.along;
    ball.along += moved;
    if (Math.abs(moved) > STILL) this.gather(ball, track, edge, from);
    if (ball.idle > snowRoll.linger) ball.area *= Math.exp((-3 * seconds) / snowRoll.melt);

    const radius = radiusOf(ball);
    ball.angle += moved / Math.max(MIN_BITE, radius);
    ball.x = edge.left + ball.along;
    ball.y = edge.y - radius;
    if (ball.along >= 0 && ball.x <= edge.right) return;
    // 球心越过端点就翻下去
    ball.track = null;
    ball.aim = null;
    ball.vx = Math.sign(ball.along) * Math.max(snowRoll.tip, Math.abs(ball.vx));
  }

  /** 铲起从 `from` 到现在这一段的雪，沾到身上；滚到最大之后，多出来的从身上掉下来。 */
  private gather(ball: Ball, track: SnowTrack, edge: Edge, from: number): void {
    const bite = Math.max(MIN_BITE, radiusOf(ball) * snowRoll.bite);
    const start = Math.min(from, ball.along);
    const end = Math.max(from, ball.along);
    const total = ball.area + track.scoop(start, end, bite) * snowRoll.packing;
    ball.area = Math.min(areaOf(track.maxRadius), total);
    const radius = radiusOf(ball);
    this.shed({
      x: edge.left + ball.along - radius,
      y: edge.y,
      width: radius * 2,
      area: (total - ball.area) * SPILL,
      speed: ball.vx,
    });
  }

  private fall(ball: Ball, seconds: number): void {
    // 边线随页面一起换掉了：上面的雪球就地落下
    ball.track = null;
    ball.vy += snowRoll.gravity * seconds;
    ball.x += ball.vx * seconds;
    ball.y += ball.vy * seconds;
    ball.angle += (ball.vx * seconds) / Math.max(MIN_BITE, radiusOf(ball));
  }

  /** 同一条边上碰到一起的两个雪球并成一个：正推着的那个、或者大的那个留下。 */
  private merge(): void {
    for (const ball of this.balls) {
      for (const other of this.balls) {
        if (ball === other || !ball.track || ball.track !== other.track) continue;
        const wins = ball.aim !== null || (other.aim === null && ball.area >= other.area);
        const gap = Math.abs(ball.along - other.along) - radiusOf(ball) - radiusOf(other);
        if (!wins || other.area === 0 || gap > 0) continue;
        ball.area = Math.min(areaOf(ball.track.maxRadius), ball.area + other.area);
        other.area = 0;
        other.aim = null;
      }
    }
  }

  private crush(ball: Ball): void {
    const radius = radiusOf(ball);
    this.shed(
      {
        x: ball.x - radius,
        y: ball.y + radius,
        width: radius * 2,
        area: ball.area,
        speed: ball.vx,
      },
      snowCrush
    );
  }
}
