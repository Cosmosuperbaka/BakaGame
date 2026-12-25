import { snowPile, snowShed, type SnowPuff } from "@/lib/motion/Snowfall";
import type { SnowGround, SnowTrack } from "./SnowGround";
import { stampFlake } from "./SnowSprites";

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  life: number;
  /** 落到边线上能积起多少雪（平方像素）。 */
  load: number;
  /** 从哪条边线上扫下来的：从它前面掉下去，不会又落回原处。 */
  past: SnowTrack | null;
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
  /** 这些碎雪落地后一共积起多少；不写就和散掉的一样多。 */
  load?: number;
  past?: SnowTrack | null;
}

/** 同时在空中的碎雪上限：沿着顶栏来回猛扫时也不拖慢画面。 */
const MAX_BITS = 220;

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** 扫落与散开的碎雪：弹起、散开、下坠，落在下面的边线上就积在那里，落空的半路消散。 */
export class SnowBits {
  private bits: Bit[] = [];
  private readonly ground: SnowGround;
  private readonly random: () => number;

  constructor(ground: SnowGround, random: () => number) {
    this.ground = ground;
    this.random = random;
  }

  get count(): number {
    return this.bits.length;
  }

  shed(burst: SnowBurst, puff: SnowPuff = snowShed): void {
    const { x, y, width, area, speed, load = area, past = null } = burst;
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
        life: puff.life,
        load: load / count,
        past,
      });
    }
  }

  step(seconds: number): void {
    this.bits = this.bits.filter((bit) => {
      const fromY = bit.y;
      bit.age += seconds;
      bit.vy += snowShed.gravity * seconds;
      bit.x = Math.min(this.ground.width, Math.max(0, bit.x + bit.vx * seconds));
      bit.y += bit.vy * seconds;
      const landing = bit.vy > 0 ? this.ground.catchAt(bit.x, fromY, bit.y, bit.past) : null;
      landing?.track.pile(bit.x - landing.edge.left, bit.load, snowPile.speck);
      return !landing && bit.age < bit.life;
    });
  }

  draw(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement): void {
    for (const { x, y, radius, age, life } of this.bits)
      stampFlake(ctx, sprite, {
        x,
        y,
        radius,
        alpha: Math.min(1, (1 - age / life) * 2),
      });
  }
}
