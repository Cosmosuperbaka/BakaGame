import { snowShed, type SnowPuff } from "@/lib/motion/Snowfall";
import { stampFlake } from "./SnowSprites";

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
}

/** 从一处扬起的碎雪。 */
export interface SnowBurst {
  /** 这一处的左端与底部。 */
  x: number;
  y: number;
  width: number;
  /** 散掉的面积（平方像素），决定扬起多少粒。 */
  area: number;
  /** 带着它走的横向速度（像素每秒）。 */
  speed: number;
}

/** 同时在空中的碎雪上限：沿着顶栏来回猛扫时也不拖慢画面。 */
const MAX_BITS = 220;

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** 扫落与散开的碎雪：弹起、散开、下坠、消散。 */
export class SnowBits {
  private bits: Bit[] = [];
  private readonly random: () => number;

  constructor(random: () => number) {
    this.random = random;
  }

  get count(): number {
    return this.bits.length;
  }

  shed({ x, y, width, area, speed }: SnowBurst, puff: SnowPuff = snowShed): void {
    // 慢慢挪动时每一下只扫掉不到一粒的量：零头按概率进位，累计起来不多不少
    const wanted = Math.floor(area / snowShed.areaPerBit + this.random());
    const count = Math.min(wanted, MAX_BITS - this.bits.length);
    const thickness = width > 0 ? area / width : 0;
    const carry = Math.min(snowShed.maxCarry, Math.max(-snowShed.maxCarry, speed * snowShed.carry));
    for (let index = 0; index < count; index += 1) {
      this.bits.push({
        x: x + this.random() * width,
        y: y - this.random() * thickness,
        vx: (this.random() * 2 - 1) * puff.scatter + carry * lerp(0.3, 1, this.random()),
        vy: -this.random() * puff.hop,
        radius: lerp(0.9, puff.grain, this.random() ** 2),
        age: 0,
      });
    }
  }

  step(seconds: number): void {
    for (const bit of this.bits) {
      bit.age += seconds;
      bit.vy += snowShed.gravity * seconds;
      bit.x += bit.vx * seconds;
      bit.y += bit.vy * seconds;
    }
    this.bits = this.bits.filter((bit) => bit.age < snowShed.life);
  }

  draw(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement): void {
    for (const { x, y, radius, age } of this.bits)
      stampFlake(ctx, sprite, {
        x,
        y,
        radius,
        alpha: Math.min(1, (1 - age / snowShed.life) * 2),
      });
  }
}
