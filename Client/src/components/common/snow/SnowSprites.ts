import type { SnowmanColors } from "./Snowman";

/** 雪球和雪人沿用积雪的样式，雪花贴图只取明暗档。 */
export interface SnowPalette extends SnowmanColors {
  dark: boolean;
  core: string;
  foot: string;
  edge: string;
  shadow: string;
}

/** 把一个雪球画到画布上：`angle` 是它滚过的角度（弧度）。 */
export type BallStamp = (
  ctx: CanvasRenderingContext2D,
  ball: { x: number; y: number; radius: number; angle: number }
) => void;

/** 预先画好的雪花贴图边长；运行时只做缩放贴图，不逐片算渐变。 */
const FLAKE_SIZE = 48;
/** 雪球贴图的边长：最大的雪球在画布的最高像素密度下也不必放大。 */
const BALL_SIZE = 96;
const TAU = Math.PI * 2;

function createSheet(size: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const sheet = document.createElement("canvas");
  sheet.width = size;
  sheet.height = size;
  const ctx = sheet.getContext("2d");
  if (ctx) paint(ctx);
  return sheet;
}

// 渐变不能接收空串，旧画布也未必支持新色彩空间。贴图随脚本携带 sRGB 色标，独立于样式加载。
const FLAKE_TINTS = {
  light: { core: "#d6e7f7", rim: "#8db2d5" },
  dark: { core: "#e4e8ed", rim: "#afc0d1" },
};

/** 一片雪的贴图：芯子亮、边上带冷色；`crisp` 越大边缘越实。 */
export function paintFlake({ dark }: SnowPalette, crisp: number): HTMLCanvasElement {
  const { core, rim } = dark ? FLAKE_TINTS.dark : FLAKE_TINTS.light;
  return createSheet(FLAKE_SIZE, (ctx) => {
    const center = FLAKE_SIZE / 2;
    const tint = ctx.createRadialGradient(
      center * 0.86,
      center * 0.82,
      0,
      center,
      center,
      center * 0.96
    );
    tint.addColorStop(0, core);
    tint.addColorStop(0.3, core);
    tint.addColorStop(1, rim);
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, FLAKE_SIZE, FLAKE_SIZE);
    // 只留下圆形的一团：颜色与透明度分开画，任意颜色写法都不必换算出带透明度的版本
    const mask = ctx.createRadialGradient(center, center, center * crisp, center, center, center);
    mask.addColorStop(0, "#000");
    mask.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, FLAKE_SIZE, FLAKE_SIZE);
  });
}

export function stampFlake(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLCanvasElement,
  { x, y, radius, alpha }: { x: number; y: number; radius: number; alpha: number }
): void {
  if (alpha <= 0) return;
  ctx.globalAlpha = alpha;
  ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
}

/** 看着随意、每次又都一样的值（0–1）。 */
const pick = (index: number, salt: number) => {
  const value = Math.sin(index * 91.7 + salt * 47.3) * 9631.7;
  return value - Math.floor(value);
};

const disc = (ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) => {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
};

/** 手团出来的轮廓：几个不成倍数的起伏叠在一起，大体是圆的，又没有规律。 */
function lumpyDisc(ctx: CanvasRenderingContext2D, radius: number): void {
  ctx.beginPath();
  for (let step = 0; step < 72; step += 1) {
    const turn = (step / 72) * TAU;
    const bump =
      Math.sin(turn * 2 + 0.7) * 0.022 +
      Math.sin(turn * 5 + 2.1) * 0.011 +
      Math.sin(turn * 11 + 4.4) * 0.01;
    const out = radius * (1 + bump);
    ctx.lineTo(Math.cos(turn) * out, Math.sin(turn) * out);
  }
  ctx.closePath();
  ctx.fill();
}

/** 雪球的表面，随滚动旋转：几片柔和的深浅，加上一层细碎的雪粒。 */
function paintSkin({ core, foot, edge }: SnowPalette): HTMLCanvasElement {
  return createSheet(BALL_SIZE, (ctx) => {
    const half = BALL_SIZE / 2;
    ctx.translate(half, half);
    ctx.fillStyle = edge;
    lumpyDisc(ctx, half * 0.94);
    ctx.fillStyle = core;
    lumpyDisc(ctx, half * 0.94 - 1.6);
    ctx.globalCompositeOperation = "source-atop";
    const scatterDiscs = (
      count: number,
      salt: number,
      paint: (x: number, y: number, vary: number) => void
    ) => {
      for (let index = 0; index < count; index += 1) {
        const turn = pick(index, salt) * TAU;
        const out = half * 0.92 * Math.sqrt(pick(index, salt + 1));
        paint(Math.cos(turn) * out, Math.sin(turn) * out, pick(index, salt + 2));
      }
    };
    ctx.fillStyle = foot;
    ctx.globalAlpha = 0.075;
    scatterDiscs(8, 1, (x, y, vary) => {
      // 由大到小叠出软边：看得出深浅在转，又看不出一个个圆
      for (let layer = 1; layer <= 7; layer += 1)
        disc(ctx, x, y, half * (0.16 + 0.2 * vary) * (layer / 5));
    });
    ctx.globalAlpha = 0.5;
    scatterDiscs(46, 5, (x, y, vary) => disc(ctx, x, y, 0.8 + 1.5 * vary));
    ctx.fillStyle = core;
    ctx.globalAlpha = 0.85;
    scatterDiscs(46, 9, (x, y, vary) => disc(ctx, x, y, 0.9 + 1.9 * vary));
  });
}

/** 雪球的明暗：固定在左上方受光，不跟着雪球转。 */
function paintLight({ foot }: SnowPalette): HTMLCanvasElement {
  return createSheet(BALL_SIZE, (ctx) => {
    ctx.fillStyle = foot;
    ctx.fillRect(0, 0, BALL_SIZE, BALL_SIZE);
    const at = BALL_SIZE * 0.36;
    const lit = ctx.createRadialGradient(at, at * 0.9, 0, at, at * 0.9, BALL_SIZE * 0.74);
    lit.addColorStop(0, "#000");
    lit.addColorStop(0.45, "rgba(0, 0, 0, 0.9)");
    lit.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = lit;
    ctx.fillRect(0, 0, BALL_SIZE, BALL_SIZE);
  });
}

/** 雪球连同它的碎块要用的贴图：`crumb` 是一小团静止的雪，用来画扫落与散开的碎雪。 */
export function createBallSprites(palette: SnowPalette): {
  stamp: BallStamp;
  crumb: HTMLCanvasElement;
} {
  const skin = paintSkin(palette);
  const light = paintLight(palette);
  const half = BALL_SIZE / 2;
  /** 转过角度的表面与不转的明暗合成一张。 */
  const compose = (ctx: CanvasRenderingContext2D, angle: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, BALL_SIZE, BALL_SIZE);
    ctx.translate(half, half);
    ctx.rotate(angle);
    ctx.drawImage(skin, -half, -half);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-atop";
    ctx.drawImage(light, 0, 0);
  };
  const pad = createSheet(BALL_SIZE, () => undefined);
  const mix = pad.getContext("2d");
  return {
    crumb: createSheet(BALL_SIZE, (ctx) => compose(ctx, 0)),
    stamp: (ctx, { x, y, radius, angle }) => {
      if (!mix) return;
      compose(mix, angle);
      ctx.globalAlpha = 1;
      ctx.drawImage(pad, x - radius, y - radius, radius * 2, radius * 2);
    },
  };
}
