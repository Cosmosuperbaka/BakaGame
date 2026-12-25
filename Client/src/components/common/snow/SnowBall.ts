import { snowFall, snowman, snowRoll, snowWobble } from "@/lib/motion/Snowfall";
import type { SnowEdge, SnowTrack } from "./SnowGround";

/** 被碰了一下之后来回颤几下、慢慢停住的量。 */
export interface Wobble {
  value: number;
  speed: number;
}

/** 雪人的头，叠在身子上的另一个雪球。 */
export interface SnowHead {
  area: number;
  /** 叠上来多久了：五官与手臂按它先后冒出来。 */
  age: number;
  /** 脸朝哪边：-1 向左，1 向右，中间是正对着人。 */
  facing: number;
}

export interface Ball {
  readonly id: number;
  /** 停靠的边线；被抓着或者正在下坠时为 null。 */
  track: SnowTrack | null;
  /** 球心（雪人是身子的球心），视口坐标。在边线上时每一帧按边线的位置重算，页面滚动时跟着走。 */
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
  /** 被抓着时要去的地方。 */
  hold: { x: number; y: number } | null;
  /** 有头就是雪人。 */
  head: SnowHead | null;
  /** 距上一次被推、被放下过了多久；距上一次被打中过了多久。 */
  idle: number;
  struck: number;
  /** 伤得多重，到 1 就碎。 */
  wear: number;
  /** 压扁的程度与歪斜的角度。 */
  squash: Wobble;
  tilt: Wobble;
  /** 已经碎了、化了或并进了别的雪球，这一帧末撤掉。 */
  gone: boolean;
}

/** 头陷进身子里多少，以头的半径计。 */
const SEAT = 0.72;

export const areaOf = (radius: number) => Math.PI * radius * radius;
export const radiusOf = ({ area }: { area: number }) => Math.sqrt(area / Math.PI);
export const within = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));

/** 叠在一起时，两个球心隔多远。 */
export const seatGap = (base: { area: number }, top: { area: number }) =>
  radiusOf(base) + radiusOf(top) * SEAT;

/** 最上面的那个球：雪人是头，雪球就是它自己。 */
export const crownOf = (ball: Ball) =>
  ball.head
    ? { x: ball.x, y: ball.y - seatGap(ball, ball.head), radius: radiusOf(ball.head) }
    : { x: ball.x, y: ball.y, radius: radiusOf(ball) };

export const createBall = (
  id: number,
  place: Pick<Ball, "track" | "x" | "y" | "along" | "area">
): Ball => ({
  ...place,
  id,
  vx: 0,
  vy: 0,
  angle: 0,
  aim: null,
  hold: null,
  head: null,
  idle: 0,
  struck: Infinity,
  wear: 0,
  squash: { value: 0, speed: 0 },
  tilt: { value: 0, speed: 0 },
  gone: false,
});

/** 让它颤一下：`amount` 是颤到多开。 */
export const nudge = (wobble: Wobble, amount: number) => {
  wobble.speed += amount * snowWobble.rate;
};

const settle = (wobble: Wobble, seconds: number) => {
  wobble.speed -=
    (wobble.value * snowWobble.rate ** 2 + wobble.speed * snowWobble.damping) * seconds;
  wobble.value += wobble.speed * seconds;
};

/** 不管在滚、在掉还是在手里都会变的部分：颤动、伤痕、雪人的模样。 */
export function ageBall(ball: Ball, seconds: number, heal: number, gaze: number | null): void {
  ball.idle += seconds;
  ball.struck += seconds;
  ball.wear = Math.max(0, ball.wear - seconds / heal);
  settle(ball.squash, seconds);
  settle(ball.tilt, seconds);
  const { head } = ball;
  if (!head) return;
  head.age += seconds;
  const side = gaze === null ? Math.sign(head.facing) || 1 : Math.sign(gaze - ball.x) || 1;
  head.facing += (side - head.facing) * (1 - Math.exp(-seconds / snowman.turn));
  // 头和身子差得太远时挪一挪雪，总量不变
  const total = ball.area + head.area;
  const ratio = radiusOf(head) / radiusOf(ball);
  const wanted = Math.min(snowman.head.most, Math.max(snowman.head.least, ratio)) ** 2;
  const moved = (total * wanted) / (1 + wanted) - head.area;
  head.area += moved * (1 - Math.exp(-seconds / snowman.reshape));
  ball.area = total - head.area;
}

/** 朝指针加速，快到时提前收住；没人推就被雪拖着停下。雪人推不动。 */
export function driveBall(ball: Ball, seconds: number): void {
  if (ball.aim === null || ball.head) {
    const slowed = Math.max(0, Math.abs(ball.vx) - snowRoll.friction * seconds);
    ball.vx = Math.sign(ball.vx) * slowed;
    return;
  }
  const thrust = snowRoll.thrust / (1 + radiusOf(ball) / snowRoll.heavy);
  const gap = ball.aim - ball.along;
  const speed = Math.min(
    snowRoll.maxSpeed,
    Math.abs(gap) / snowRoll.follow,
    Math.sqrt(2 * thrust * Math.abs(gap))
  );
  ball.vx += within(Math.sign(gap) * speed - ball.vx, thrust * seconds);
}

/** 停多久之后开始化：小雪团很快，成形的雪球久一些，雪人最久。 */
export function lingerOf(ball: Ball): number {
  const { crumb, ball: full, snowman: standing } = snowRoll.linger;
  if (ball.head) return standing;
  const grown = Math.min(1, radiusOf(ball) / snowRoll.radius.row);
  return crumb + (full - crumb) * grown ** 2;
}

/** 离画面左右两边多近的端点就当它通到边上：再往外没有地方可掉。 */
const SIDE = 20;

/** 边线上球心能到的范围；端点悬空的一头不设限。 */
export function rollRange({ left, right }: SnowEdge, radius: number, width: number) {
  return {
    low: left < SIDE ? Math.max(0, left) + radius - left : -Infinity,
    high: right > width - SIDE ? Math.min(width, right) - radius - left : Infinity,
  };
}

/** 两个雪球碰上时，小的不到大的几成（半径）就被沾上去，否则互相顶开。 */
const ABSORB = 0.45;
/** 雪人在同一条边上当它有几倍重：别的雪球撞上来，挪开的是对方。 */
const SNOWMAN_MASS = 12;
const massOf = (ball: Ball) => Math.max(1, ball.area) * (ball.head ? SNOWMAN_MASS : 1);

/** 同一条边上碰到一起的两个雪球：小得多的被沾上去，差不多大的互相顶开，雪人被撞得晃一下。 */
export function bumpBalls(one: Ball, two: Ball): void {
  const gap = two.along - one.along;
  const overlap = radiusOf(one) + radiusOf(two) - Math.abs(gap);
  if (overlap <= 0) return;
  const [small, large] = one.area < two.area ? [one, two] : [two, one];
  if (!small.head && !large.head && radiusOf(small) < radiusOf(large) * ABSORB) {
    const most = Math.max(large.area, areaOf(large.track!.maxRadius));
    large.area = Math.min(most, large.area + small.area);
    large.aim ??= small.aim;
    large.idle = Math.min(large.idle, small.idle);
    small.gone = true;
    return;
  }
  const share = massOf(two) / (massOf(one) + massOf(two));
  const outward = Math.sign(gap) || 1;
  one.along -= outward * overlap * share;
  two.along += outward * overlap * (1 - share);
  const closing = (one.vx - two.vx) * outward;
  if (closing <= 0) return;
  const swap = closing * (1 + snowFall.rebound);
  one.vx -= outward * swap * share;
  two.vx += outward * swap * (1 - share);
  for (const ball of [one, two])
    if (ball.head && closing > snowRoll.topple)
      nudge(ball.tilt, (ball === two ? 1 : -1) * outward * snowWobble.tilt);
}
