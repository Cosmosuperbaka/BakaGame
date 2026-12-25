import { snowman, snowFall } from "@/lib/motion/Snowfall";
import type { SnowGround } from "./SnowGround";
import type { BallStamp } from "./SnowSprites";

/** 雪人身上不是雪的部分，取自 Snow.css 的变量。 */
export interface SnowmanColors {
  carrot: string;
  carrotShade: string;
  twig: string;
  coal: string;
}

type Ctx = CanvasRenderingContext2D;

const TAU = Math.PI * 2;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** 冒出来时冲过头一点再收回来。 */
const spring = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

/** 五官与手臂按先后冒出来：眼睛、胡萝卜、手臂、扣子。 */
const ORDER = { eyes: 0, carrot: 1, arms: 2, buttons: 3 } as const;
const grownAt = (age: number, part: keyof typeof ORDER) =>
  spring(clamp01((age - snowman.settle - ORDER[part] * snowman.stagger) / snowman.sprout));

/** 每隔几秒眨一下眼：`blink` 是闭上又睁开的时长。 */
const BLINK = { every: 4.3, blink: 0.16 } as const;
const openness = (age: number) => {
  const moment = age % BLINK.every;
  return moment < BLINK.blink ? Math.abs(moment / BLINK.blink - 0.5) * 2 : 1;
};

const dot = (ctx: Ctx, x: number, y: number, radius: number, squeeze = 1) => {
  if (radius <= 0) return;
  ctx.beginPath();
  ctx.ellipse(x, y, radius, Math.max(0.35, radius * squeeze), 0, 0, TAU);
  ctx.fill();
};

/** 一根树枝：从原点伸向右上方，末端分叉，中间再岔出一小根。 */
function drawTwig(ctx: Ctx, length: number, thickness: number, color: string): void {
  if (length <= 0) return;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = thickness;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(length * 0.45, -length * 0.02, length * 0.72, -length * 0.2);
  ctx.lineTo(length, -length * 0.44);
  ctx.stroke();
  ctx.lineWidth = thickness * 0.72;
  ctx.beginPath();
  ctx.moveTo(length * 0.72, -length * 0.2);
  ctx.lineTo(length * 1.06, -length * 0.16);
  ctx.moveTo(length * 0.46, -length * 0.05);
  ctx.lineTo(length * 0.6, -length * 0.34);
  ctx.stroke();
}

/** 一根胡萝卜：粗的一头在原点，尖朝右；下半边暗一层，身上两道浅痕。 */
function drawCarrot(ctx: Ctx, length: number, half: number, colors: SnowmanColors): void {
  if (length <= 0) return;
  const outline = () => {
    ctx.beginPath();
    ctx.moveTo(0, -half);
    ctx.quadraticCurveTo(length * 0.5, -half * 0.86, length, half * 0.18);
    ctx.quadraticCurveTo(length * 0.5, half * 0.98, 0, half);
    ctx.quadraticCurveTo(-half * 0.7, 0, 0, -half);
    ctx.closePath();
  };
  ctx.fillStyle = colors.carrot;
  outline();
  ctx.fill();
  ctx.fillStyle = colors.carrotShade;
  ctx.beginPath();
  ctx.moveTo(-half * 0.3, half * 0.3);
  ctx.quadraticCurveTo(length * 0.5, half * 0.34, length, half * 0.18);
  ctx.quadraticCurveTo(length * 0.5, half * 0.98, 0, half);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = colors.carrotShade;
  ctx.lineWidth = Math.max(0.4, half * 0.2);
  ctx.beginPath();
  for (const [at, reach] of [
    [0.24, 0.25],
    [0.5, 0.1],
  ] as const) {
    ctx.moveTo(length * at, -half * (0.88 - at * 0.6));
    ctx.lineTo(length * (at + 0.03), -half * reach);
  }
  ctx.stroke();
}

/** 手臂从身子的哪里长出来、抬多高、多长，都以身子的半径计；两边不对称才像随手插上去的。 */
const ARMS = [
  { side: -1, lift: 0.36, raise: 0.12, length: 1.02 },
  { side: 1, lift: 0.3, raise: 0.34, length: 1.1 },
] as const;
const twigThickness = (radius: number) => Math.max(1.1, radius * 0.1);

interface SnowmanPose {
  /** 身子与头的半径，以及两个球心隔多远。 */
  radius: number;
  head: number;
  neck: number;
  age: number;
  facing: number;
  colors: SnowmanColors;
  shadow: string;
  paintBody: () => void;
  stamp: BallStamp;
}

/** 画一个雪人，原点在它着地的一点。手臂在最后面，头压在身子上，五官随脸的朝向挪动。 */
export function drawSnowman(ctx: Ctx, pose: SnowmanPose): void {
  const { radius, head, neck, age, facing, colors } = pose;
  const arms = grownAt(age, "arms");
  for (const { side, lift, raise, length } of ARMS) {
    ctx.save();
    ctx.translate(side * radius * 0.72, -radius * (1 + lift));
    ctx.scale(side, 1);
    ctx.rotate(-raise * arms);
    drawTwig(ctx, radius * length * arms, twigThickness(radius), colors.twig);
    ctx.restore();
  }
  pose.paintBody();
  ctx.globalAlpha = 1;
  // 头投在肩上的影子：没有它，两个球像贴在一起的两张圆片
  ctx.fillStyle = pose.shadow;
  ctx.beginPath();
  ctx.ellipse(head * 0.08, -radius * 1.9, head * 0.72, radius * 0.17, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = colors.coal;
  const button = Math.max(0.8, radius * 0.08) * grownAt(age, "buttons");
  // 上面被头挡住一截：扣子排在露出来的胸口
  for (const height of [1.22, 0.8])
    dot(ctx, facing * radius * (height > 1 ? 0.2 : 0.24), -radius * height, button);

  ctx.save();
  ctx.translate(0, -radius - neck);
  pose.stamp(ctx, { x: 0, y: 0, radius: head, angle: 0 });
  ctx.globalAlpha = 1;
  ctx.fillStyle = colors.coal;
  const eye = Math.max(0.95, head * 0.125) * grownAt(age, "eyes");
  for (const side of [-1, 1])
    dot(ctx, head * (facing * 0.24 + side * 0.32), -head * 0.2, eye, openness(age));
  const carrot = grownAt(age, "carrot");
  ctx.translate(facing * head * 0.2, head * 0.16);
  // 正转过来的一刻胡萝卜对着人，看着就短
  ctx.scale(Math.sign(facing) || 1, 1);
  ctx.rotate(0.1);
  drawCarrot(ctx, head * 1.15 * carrot * Math.max(0.3, Math.abs(facing)), head * 0.23, colors);
  ctx.restore();
}

interface Relic {
  kind: "carrot" | "twig";
  /** 多大：胡萝卜与树枝的长度。 */
  size: number;
  thickness: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  age: number;
  resting: boolean;
}

/** 最后这么久淡出。 */
const RELIC_FADE = 0.6;

/** 雪人散架后掉下来的胡萝卜与树枝：落在边线上躺一会儿，再消失。 */
export class SnowRelics {
  private relics: Relic[] = [];
  private readonly ground: SnowGround;

  constructor(ground: SnowGround) {
    this.ground = ground;
  }

  get count(): number {
    return this.relics.length;
  }

  scatter({
    crown,
    body,
    age,
    facing,
  }: {
    crown: { x: number; y: number; radius: number };
    body: { x: number; y: number; radius: number };
    age: number;
    facing: number;
  }): void {
    const side = Math.sign(facing) || 1;
    if (grownAt(age, "carrot") > 0.5)
      this.relics.push({
        kind: "carrot",
        size: crown.radius * 1.15,
        thickness: crown.radius * 0.23,
        x: crown.x + side * crown.radius * 0.6,
        y: crown.y,
        vx: side * 70,
        vy: -150,
        angle: side > 0 ? 0.1 : Math.PI - 0.1,
        spin: side * 7,
        age: 0,
        resting: false,
      });
    if (grownAt(age, "arms") <= 0.5) return;
    for (const { side: arm, lift, length } of ARMS)
      this.relics.push({
        kind: "twig",
        size: body.radius * length,
        thickness: twigThickness(body.radius),
        x: body.x + arm * body.radius,
        y: body.y - body.radius * lift,
        vx: arm * 90,
        vy: -110,
        angle: arm > 0 ? -0.3 : Math.PI + 0.3,
        spin: arm * 4,
        age: 0,
        resting: false,
      });
  }

  step(seconds: number): void {
    for (const relic of this.relics) {
      relic.age += seconds;
      if (relic.resting) continue;
      const fromY = relic.y;
      relic.vy += snowFall.gravity * 0.6 * seconds;
      relic.x += relic.vx * seconds;
      relic.y += relic.vy * seconds;
      relic.angle += relic.spin * seconds;
      const landing = relic.vy > 0 ? this.ground.catchAt(relic.x, fromY, relic.y) : null;
      if (!landing) continue;
      relic.y = landing.edge.y - relic.thickness;
      // 躺平：转到最近的水平方向
      relic.angle = Math.round(relic.angle / Math.PI) * Math.PI;
      relic.resting = true;
    }
    this.relics = this.relics.filter(
      ({ age, y }) => age < snowman.relic && y < this.ground.height + 40
    );
  }

  draw(ctx: Ctx, colors: SnowmanColors): void {
    for (const { kind, size, thickness, x, y, angle, age } of this.relics) {
      ctx.save();
      ctx.globalAlpha = clamp01((snowman.relic - age) / RELIC_FADE);
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.translate(-size / 2, 0);
      if (kind === "carrot") drawCarrot(ctx, size, thickness, colors);
      else drawTwig(ctx, size, thickness, colors.twig);
      ctx.restore();
    }
  }
}
