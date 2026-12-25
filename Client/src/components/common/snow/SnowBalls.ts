import {
  snowCrush,
  snowFall,
  snowGrab,
  snowPile,
  snowRoll,
  snowShed,
  snowStrike,
  snowWobble,
  type SnowPuff,
} from "@/lib/motion/Snowfall";
import {
  ageBall,
  areaOf,
  bumpBalls,
  createBall,
  crownOf,
  driveBall,
  lingerOf,
  nudge,
  radiusOf,
  rollRange,
  seatGap,
  within,
  type Ball,
} from "./SnowBall";
import type { SnowBurst } from "./SnowBits";
import type { Landing, SnowEdge, SnowGround, SnowTrack } from "./SnowGround";
import { SnowRelics, drawSnowman, type SnowmanColors } from "./Snowman";
import type { BallStamp } from "./SnowSprites";
import { awayFromStroke, type SnowPath } from "./SnowSweep";

/** 抓得住的一处：一个雪球，或者雪人的头。`key` 在抓起时交回来认人。 */
export interface SnowHandle {
  key: string;
  x: number;
  y: number;
  radius: number;
}

/** 正在塌成雪堆的一团。 */
interface Slump {
  track: SnowTrack;
  at: number;
  area: number;
  spread: number;
}

/** 同时存在的雪球上限，超出时最早的一个散掉。 */
const MAX_BALLS = 8;
/** 比这还小的不成球：松手后直接撤掉。 */
const MIN_RADIUS = 1.5;
/** 小到这个程度就捏不起来，也当不了雪人的头或身子，碰到别的雪球只会被沾上去。 */
const MIN_GRIP = 4;
/** 刚起头、还没有半径时也要能铲到雪。 */
const MIN_BITE = 4;
/** 一帧里挪动不到这么多就当它停着，不去铲雪。 */
const STILL = 0.05;
/** 指针在雪球顶上多高以内也算碰着它。 */
const HEADROOM = 8;
/** 滚到最大之后再铲起的雪，有几成从雪球上掉下来看得见。 */
const SPILL = 0.4;
/** 落地判定往上放宽一点：在边线上抓起又原地放下，不会从边线前面漏下去。 */
const FOOTING = 2;
/** 松手前最近一小会儿的平均速度，才是扔出去的速度。 */
const THROW_SPAN = 0.05;
/** 落下来的雪球离另一个的头顶多正才算叠上去（相对两个半径之和），偏了就从旁边滑下去。 */
const ATOP = 0.5;
/** 手里的雪球离另一个的头顶多近就吸上去：横向与高度各按两个半径之和的几成算，再多让几个像素，小雪球也对得准。 */
const SNAP = { side: 0.6, low: 0.35, high: 1.7, slack: 10, lift: 24 } as const;

const HEAD_KEY = "/head";

/**
 * 雪球：在边线上推着走、沾雪变大，掉下来落在下面的边线上，撞得狠了才碎，碎了又化回那里的积雪。
 * 能抓起来，放到另一个头顶就成了雪人。
 */
export class SnowBalls {
  private balls: Ball[] = [];
  private slumps: Slump[] = [];
  private nextId = 1;
  /** 指针最近在哪里：雪人看向它。 */
  private gaze: number | null = null;
  private readonly relics: SnowRelics;
  private readonly ground: SnowGround;
  private readonly shed: (burst: SnowBurst, puff?: SnowPuff) => void;

  constructor(ground: SnowGround, shed: (burst: SnowBurst, puff?: SnowPuff) => void) {
    this.ground = ground;
    this.shed = shed;
    this.relics = new SnowRelics(ground);
  }

  /** 要画的东西有多少：雪球、雪人，加上散架后留在地上的胡萝卜与树枝。 */
  get count(): number {
    return this.balls.length + this.relics.count;
  }

  /** 正抓着一个：这时指针划过哪里都不算扫雪或滚雪球。 */
  get holding(): boolean {
    return this.balls.some((ball) => ball.hold);
  }

  /** 指针划过的这一段里最高的雪球连同一点余量有多高；没有雪球时为 0。 */
  heightNear(track: SnowTrack, from: number, to: number): number {
    const heights = this.balls
      .filter((ball) => ball.track === track && !ball.head)
      .filter((ball) => ball.x + radiusOf(ball) >= from && ball.x - radiusOf(ball) <= to)
      .map((ball) => radiusOf(ball) * 2 + HEADROOM);
    return Math.max(0, ...heights);
  }

  /**
   * 指针顺着边线从 `from` 慢慢挪到 `to`（视口横坐标）：推着手边的雪球走。
   * 手边没有就从这里滚起一个；`fresh` 为假时指针离雪太高，只推已有的。
   */
  push(track: SnowTrack, from: number, to: number, fresh = true): void {
    const edge = track.edge();
    if (!edge) return;
    const ball = this.reach(track, from) ?? (fresh ? this.start(track, edge, from, to) : undefined);
    if (!ball) return;
    ball.aim = to - edge.left;
    ball.idle = 0;
  }

  /** 指针离开了这条边：雪球带着现在的速度自己滚。 */
  release(track: SnowTrack): void {
    for (const ball of this.balls) if (ball.track === track) ball.aim = null;
  }

  /** 扫过去的一笔打中雪球：崩掉一点、晃几下；够狠或者连着挨几下才碎。 */
  strike(path: SnowPath, pace: number): void {
    if (pace < snowStrike.least) return;
    for (const ball of this.balls) {
      if (ball.hold || ball.idle < snowStrike.grace || ball.struck < snowStrike.cooldown) continue;
      const crown = crownOf(ball);
      const hit =
        awayFromStroke(path, ball.x, ball.y).distance < radiusOf(ball) ||
        awayFromStroke(path, crown.x, crown.y).distance < crown.radius;
      if (!hit) continue;
      ball.struck = 0;
      ball.wear += pace / (snowStrike.grit * (ball.head ? snowStrike.snowman : 1));
      if (ball.wear >= 1) this.crush(ball);
      else this.chip(ball, Math.sign(path.x - path.fromX) || 1);
    }
    this.sweepAway();
  }

  /** 雪人看向指针所在的一侧。 */
  watch(x: number): void {
    this.gaze = x;
  }

  /** 此刻抓得住的雪球与雪人的头，后画的排在后面。 */
  handles(): SnowHandle[] {
    return this.balls.flatMap((ball) => {
      const radius = radiusOf(ball);
      // 拿在手里的不看大小：把手中途没了，这个雪球就再也放不下来
      if (radius < MIN_GRIP && !ball.hold) return [];
      const body = { key: `${ball.id}`, x: ball.x, y: ball.y, radius };
      if (!ball.head) return [body];
      return [body, { key: `${ball.id}${HEAD_KEY}`, ...crownOf(ball) }];
    });
  }

  /** 抓起一处，返回拿在手里的那个的 `key`：抓雪人的头是把头摘下来，抓身子是整个搬走。 */
  grab(key: string): string | null {
    const found = this.balls.find(({ id }) => `${id}` === key.replace(HEAD_KEY, ""));
    if (!found) return null;
    const ball = found.head && key.endsWith(HEAD_KEY) ? this.behead(found) : found;
    Object.assign(ball, { track: null, aim: null, vx: 0, vy: 0, idle: 0 });
    ball.hold = { x: ball.x, y: ball.y };
    // 拿在手里的画在最上面
    this.balls = [...this.balls.filter((other) => other !== ball), ball];
    return `${ball.id}`;
  }

  /** 拿在手里的雪球要去的地方。 */
  carry(key: string, x: number, y: number): void {
    const ball = this.balls.find(({ id }) => `${id}` === key);
    if (ball?.hold) ball.hold = { x, y };
  }

  /** 松手：悬在另一个雪球头顶就叠上去，否则带着手上的速度掉下去。 */
  drop(key: string): void {
    const ball = this.balls.find(({ id }) => `${id}` === key);
    if (!ball?.hold) return;
    const base = this.seatUnder(ball);
    ball.hold = null;
    ball.idle = 0;
    if (base) this.stack(base, ball);
    const over = Math.max(1, Math.hypot(ball.vx, ball.vy) / snowGrab.throwSpeed);
    ball.vx /= over;
    ball.vy /= over;
    this.sweepAway();
  }

  step(seconds: number): void {
    for (const ball of this.balls) {
      ageBall(ball, seconds, snowStrike.heal, this.gaze);
      const edge = ball.track?.edge();
      if (ball.hold) this.follow(ball, ball.hold, seconds);
      else if (ball.track && edge) this.roll(ball, ball.track, edge, seconds);
      else this.fall(ball, seconds);
    }
    this.collide();
    this.settle(seconds);
    this.relics.step(seconds);
    this.sweepAway();
  }

  draw(
    ctx: CanvasRenderingContext2D,
    { stamp, shadow, snowman }: { stamp: BallStamp; shadow: string; snowman: SnowmanColors }
  ): void {
    this.relics.draw(ctx, snowman);
    for (const ball of this.balls) {
      const radius = radiusOf(ball);
      ctx.save();
      // 以着地的一点为原点：压扁与歪斜都不离地
      ctx.translate(ball.x, ball.y + radius);
      if (ball.track) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = shadow;
        ctx.beginPath();
        ctx.ellipse(radius * 0.14, 0, radius * 0.86, 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.rotate(ball.tilt.value);
      ctx.scale(1 + ball.squash.value, 1 - ball.squash.value);
      const paintBody = () => stamp(ctx, { x: 0, y: -radius, radius, angle: ball.angle });
      if (ball.head)
        drawSnowman(ctx, {
          radius,
          head: radiusOf(ball.head),
          neck: seatGap(ball, ball.head),
          age: ball.head.age,
          facing: ball.head.facing,
          colors: snowman,
          shadow,
          paintBody,
          stamp,
        });
      else paintBody();
      ctx.restore();
    }
  }

  private sweepAway(): void {
    if (this.balls.some(({ gone }) => gone)) this.balls = this.balls.filter(({ gone }) => !gone);
  }

  private reach(track: SnowTrack, x: number): Ball | undefined {
    const here = this.balls.filter((ball) => ball.track === track && !ball.head);
    // 雪球有分量，会落在指针后面：正推着的那个不看远近
    return (
      here.find((ball) => ball.aim !== null) ??
      here.find((ball) => Math.abs(ball.x - x) <= radiusOf(ball) + snowRoll.grab)
    );
  }

  private start(track: SnowTrack, edge: SnowEdge, from: number, to: number): Ball | undefined {
    // 还没划到边线上，或者正要划出去：不凭空在端点冒一个出来
    if (to < edge.left || to > edge.right) return undefined;
    const x = Math.min(edge.right, Math.max(edge.left, from));
    if (this.balls.length >= MAX_BALLS) {
      const oldest = this.balls.find((ball) => !ball.head && !ball.hold);
      if (!oldest) return undefined;
      this.crush(oldest);
      this.sweepAway();
    }
    const ball = createBall(this.nextId, { track, x, y: edge.y, along: x - edge.left, area: 0 });
    this.nextId += 1;
    this.balls.push(ball);
    return ball;
  }

  private roll(ball: Ball, track: SnowTrack, edge: SnowEdge, seconds: number): void {
    if (ball.idle > snowRoll.release) ball.aim = null;
    driveBall(ball, seconds);
    const from = ball.along;
    ball.along += ball.vx * seconds;
    this.meetSide(ball, edge);
    if (ball.gone) return;
    const moved = ball.along - from;
    if (Math.abs(moved) > STILL && !ball.head) this.gather(ball, track, edge, from);
    if (ball.idle > lingerOf(ball)) this.melt(ball, track, seconds);
    const radius = radiusOf(ball);
    ball.angle += moved / Math.max(MIN_BITE, radius);
    this.tip(ball, edge);
    ball.x = edge.left + ball.along;
    ball.y = edge.y - radius;
    if (ball.aim === null && radius < MIN_RADIUS) ball.gone = true;
  }

  /** 边线通到画面两侧时，雪球滚到头会撞上去：撞得狠就碎在那里，轻的弹回来一点。 */
  private meetSide(ball: Ball, edge: SnowEdge): void {
    const { low, high } = rollRange(edge, radiusOf(ball), this.ground.width);
    if (ball.along >= low && ball.along <= high) return;
    const speed = Math.abs(ball.vx);
    ball.along = ball.along < low ? low : high;
    ball.x = edge.left + ball.along;
    if (ball.aim !== null) ball.aim = Math.min(high, Math.max(low, ball.aim));
    if (speed > snowFall.side) this.crush(ball);
    else ball.vx *= -snowFall.rebound;
  }

  /** 球心越过悬空的端点就翻下去；没人推又滚得慢的，停在边上。 */
  private tip(ball: Ball, edge: SnowEdge): void {
    const span = edge.right - edge.left;
    const end = Math.min(span, Math.max(0, ball.along));
    if (ball.along === end) return;
    const outward = Math.sign(ball.along - end);
    const pushed = ball.aim !== null && (ball.aim - end) * outward > 0;
    if (!pushed && Math.abs(ball.vx) < snowRoll.tip) {
      ball.along = end;
      ball.vx = 0;
      return;
    }
    ball.track = null;
    ball.aim = null;
    ball.vx = outward * Math.max(snowRoll.topple, Math.abs(ball.vx));
  }

  /** 铲起从 `from` 到现在这一段的雪，沾到身上；滚到最大之后，多出来的从身上掉下来。 */
  private gather(ball: Ball, track: SnowTrack, edge: SnowEdge, from: number): void {
    const bite = Math.max(MIN_BITE, radiusOf(ball) * snowRoll.bite);
    const start = Math.min(from, ball.along);
    const end = Math.max(from, ball.along);
    const total = ball.area + track.scoop(start, end, bite) * snowRoll.packing;
    // 从别处搬来的雪球可能本来就比这条边上能滚出来的大
    ball.area = Math.min(Math.max(ball.area, areaOf(track.maxRadius)), total);
    const radius = radiusOf(ball);
    this.shed({
      x: edge.left + ball.along - radius,
      y: edge.y,
      width: radius * 2,
      area: (total - ball.area) * SPILL,
      speed: ball.vx,
      past: track,
    });
  }

  /** 停久了慢慢化开，雪留在原地。 */
  private melt(ball: Ball, track: SnowTrack, seconds: number): void {
    const left = Math.exp((-3 * seconds) / snowRoll.melt);
    const lost = (ball.area + (ball.head?.area ?? 0)) * (1 - left);
    ball.area *= left;
    if (ball.head) {
      ball.head.area *= left;
      if (radiusOf(ball.head) < MIN_GRIP) this.unmake(ball);
    }
    track.pile(ball.along, lost / snowRoll.packing, radiusOf(ball) + snowPile.speck);
  }

  private follow(ball: Ball, hold: { x: number; y: number }, seconds: number): void {
    ball.track = null;
    const base = this.seatUnder(ball);
    if (base) base.idle = 0;
    const goal = base ? { x: base.x, y: base.y - seatGap(base, ball) } : hold;
    const share = 1 - Math.exp(-seconds / snowGrab.follow);
    const dx = (goal.x - ball.x) * share;
    const dy = (goal.y - ball.y) * share;
    ball.x += dx;
    ball.y += dy;
    ball.idle = 0;
    if (seconds <= 0) return;
    const recent = 1 - Math.exp(-seconds / THROW_SPAN);
    ball.vx += (dx / seconds - ball.vx) * recent;
    ball.vy += (dy / seconds - ball.vy) * recent;
    if (ball.head) nudge(ball.tilt, within(-dx * 0.004, snowWobble.tilt));
    else ball.angle += dx * 0.012;
  }

  /** 手里的雪球正悬在谁的头顶：看指针的位置，不看雪球自己，挪开就能离开。 */
  private seatUnder(ball: Ball): Ball | undefined {
    const { hold } = ball;
    const radius = radiusOf(ball);
    if (!hold || ball.head || radius < MIN_GRIP) return undefined;
    return this.balls.find((base) => {
      if (base === ball || !base.track || base.head || radiusOf(base) < MIN_GRIP) return false;
      const reach = radiusOf(base) + radius;
      const above = base.y - hold.y;
      return (
        Math.abs(hold.x - base.x) < reach * SNAP.side + SNAP.slack &&
        above > reach * SNAP.low &&
        above < reach * SNAP.high + SNAP.lift
      );
    });
  }

  private fall(ball: Ball, seconds: number): void {
    // 边线随页面一起换掉了：上面的雪球就地落下
    ball.track = null;
    ball.aim = null;
    const radius = radiusOf(ball);
    const fromY = ball.y + radius - FOOTING;
    ball.vy += snowFall.gravity * seconds;
    ball.x += ball.vx * seconds;
    ball.y += ball.vy * seconds;
    ball.angle += (ball.vx * seconds) / Math.max(MIN_BITE, radius);
    const inside = Math.min(this.ground.width - radius, Math.max(radius, ball.x));
    if (inside !== ball.x) {
      ball.x = inside;
      if (Math.abs(ball.vx) > snowFall.side) this.crush(ball);
      ball.vx *= -snowFall.rebound;
    }
    if (ball.gone || this.fallOnBall(ball)) return;
    const landing = ball.vy > 0 ? this.ground.catchAt(ball.x, fromY, ball.y + radius) : null;
    if (landing) this.land(ball, landing);
    else if (ball.y + radius >= this.ground.height && ball.vy > 0) this.crush(ball);
  }

  private land(ball: Ball, { track, edge }: Landing): void {
    const radius = radiusOf(ball);
    ball.track = track;
    ball.along = ball.x - edge.left;
    ball.y = edge.y - radius;
    if (ball.vy > snowFall.floor) {
      this.crush(ball);
      return;
    }
    const force = ball.vy / snowFall.floor;
    nudge(ball.squash, snowWobble.squash * force);
    if (ball.head) nudge(ball.tilt, within(ball.vx / 2000, snowWobble.tilt));
    this.shed({
      x: ball.x - radius,
      y: edge.y,
      width: radius * 2,
      area: snowShed.areaPerBit * 4 * force,
      load: 0,
      speed: ball.vx,
    });
    ball.vy = 0;
    ball.vx *= 0.5;
    ball.idle = 0;
  }

  /** 掉到另一个雪球上：正落在头顶就叠住，偏了从旁边滑下去，砸得太狠自己先碎。 */
  private fallOnBall(ball: Ball): boolean {
    for (const base of this.balls) {
      if (base === ball || base.gone || !base.track) continue;
      const crown = crownOf(base);
      const reach = crown.radius + radiusOf(ball);
      const dx = ball.x - crown.x;
      const dy = ball.y - crown.y;
      if (Math.hypot(dx, dy) >= reach) continue;
      nudge(base.squash, snowWobble.squash);
      if (ball.vy > snowFall.floor) {
        this.crush(ball);
        return true;
      }
      if (dy < 0 && Math.abs(dx) < reach * ATOP) {
        this.stack(base, ball);
        return true;
      }
      const side = Math.sign(dx) || 1;
      ball.x = crown.x + side * Math.sqrt(Math.max(0, reach * reach - dy * dy));
      ball.vx = side * Math.max(snowRoll.topple, Math.abs(ball.vx) * snowFall.rebound);
    }
    return false;
  }

  /** 两个都够大就叠成雪人；太小的、或者底下已经是雪人的，把雪添上去。 */
  private stack(base: Ball, ball: Ball): void {
    if (ball.head) {
      this.crush(ball);
      return;
    }
    ball.gone = true;
    base.idle = 0;
    nudge(base.squash, snowWobble.squash);
    if (base.head || radiusOf(base) < MIN_GRIP || radiusOf(ball) < MIN_GRIP) {
      const most = areaOf(base.track?.maxRadius ?? 0);
      base.area = Math.max(base.area, Math.min(most, base.area + ball.area));
      return;
    }
    base.head = { area: ball.area, age: 0, facing: 1 };
    base.vx = 0;
    base.aim = null;
    const crown = crownOf(base);
    this.shed({
      x: crown.x - crown.radius,
      y: crown.y + crown.radius,
      width: crown.radius * 2,
      area: snowShed.areaPerBit * 6,
      load: 0,
      speed: 0,
    });
  }

  /** 把头摘下来，单独成一个雪球；胡萝卜与树枝掉在地上。 */
  private behead(ball: Ball): Ball {
    const crown = crownOf(ball);
    const { area } = ball.head!;
    this.unmake(ball);
    nudge(ball.squash, -snowWobble.squash);
    const head = createBall(this.nextId, { track: null, x: crown.x, y: crown.y, along: 0, area });
    this.nextId += 1;
    this.balls.push(head);
    return head;
  }

  /** 不再是雪人：头没了，长出来的东西掉下来。 */
  private unmake(ball: Ball): void {
    if (!ball.head) return;
    const { age, facing } = ball.head;
    const crown = crownOf(ball);
    this.relics.scatter({
      crown,
      body: { x: ball.x, y: ball.y, radius: radiusOf(ball) },
      age,
      facing,
    });
    ball.head = null;
  }

  private collide(): void {
    for (const [index, ball] of this.balls.entries())
      for (const other of this.balls.slice(index + 1))
        if (ball.track && ball.track === other.track && !ball.gone && !other.gone)
          bumpBalls(ball, other);
  }

  /** 挨了一下没碎：崩掉一点雪，晃一晃，顺着打的方向挪一点。 */
  private chip(ball: Ball, side: number): void {
    const lost = ball.area * snowStrike.chip;
    ball.area -= lost;
    nudge(ball.squash, snowWobble.squash);
    if (ball.head) nudge(ball.tilt, side * snowWobble.tilt);
    else ball.vx += side * snowRoll.topple;
    const radius = radiusOf(ball);
    this.shed(
      {
        x: ball.x - radius,
        y: ball.y + radius * 0.5,
        width: radius * 2,
        area: snowShed.areaPerBit * 6,
        load: lost / snowRoll.packing,
        speed: side * snowRoll.maxSpeed,
      },
      snowCrush
    );
  }

  /** 碎开：压实的雪松回原来的体积。碎在边线上的大半就地塌成一堆，其余溅开，落到哪里积在哪里。 */
  private crush(ball: Ball): void {
    const crown = ball.head ? crownOf(ball) : null;
    const parts = [{ x: ball.x, y: ball.y, radius: radiusOf(ball) }, ...(crown ? [crown] : [])];
    this.unmake(ball);
    ball.gone = true;
    const heap = ball.track ? snowPile.heap : 0;
    for (const { x, y, radius } of parts) {
      const loose = areaOf(radius) / snowRoll.packing;
      if (ball.track)
        this.slumps.push({
          track: ball.track,
          at: ball.along,
          area: loose * heap,
          spread: Math.sqrt(loose / snowPile.slope),
        });
      this.shed(
        {
          x: x - radius,
          y: y + radius,
          width: radius * 2,
          area: areaOf(radius),
          load: loose * (1 - heap),
          speed: ball.vx,
        },
        snowCrush
      );
    }
  }

  /** 碎在边线上的雪几帧之内塌成一堆，不是凭空冒出来的。 */
  private settle(seconds: number): void {
    const share = 1 - Math.exp(-seconds / snowPile.slump);
    this.slumps = this.slumps.filter((slump) => {
      const last = slump.area < snowShed.areaPerBit;
      const fallen = last ? slump.area : slump.area * share;
      if (fallen > 0) slump.track.pile(slump.at, fallen, slump.spread);
      slump.area -= fallen;
      return !last;
    });
  }
}
