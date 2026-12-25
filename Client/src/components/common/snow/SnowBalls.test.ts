import { beforeEach, describe, expect, it, vi } from "vitest";
import { snowFall, snowGrab, snowman, snowRoll, snowStrike } from "@/lib/motion/Snowfall";
import { SnowBalls } from "./SnowBalls";
import type { SnowBurst } from "./SnowBits";
import { SnowGround, type SnowTrack } from "./SnowGround";

/** 画面 1000 × 800。 */
const WIDTH = 1000;
const HEIGHT = 800;

/** 一条雪厚 10 像素的边线；铲过的地方不再有雪，落回来的雪记在 `piled` 里。 */
function createTrack({ left = 100, y = 200, span = 300 } = {}) {
  const snow = Array.from({ length: span }, () => 10);
  let offset = left;
  let mounted = true;
  const piled: Array<{ at: number; area: number }> = [];
  const track: SnowTrack = {
    edge: () => (mounted ? { left: offset, right: offset + span, y } : null),
    scoop: (from, to, core) => {
      let gained = 0;
      for (let x = Math.max(0, Math.floor(from - core)); x < Math.min(span, to + core); x += 1) {
        gained += snow[x]!;
        snow[x] = 0;
      }
      return gained;
    },
    pile: (at, area) => piled.push({ at, area }),
    maxRadius: 20,
  };
  return {
    track,
    piled: () => piled.reduce((sum, { area }) => sum + area, 0),
    piledAt: () => piled.map(({ at }) => at),
    shift: (by: number) => (offset += by),
    unmount: () => (mounted = false),
  };
}

let shed: ReturnType<typeof vi.fn<(burst: SnowBurst) => void>>;
let balls: SnowBalls;
let tracks: Set<SnowTrack>;
let ground: SnowGround;
let ledge: ReturnType<typeof createTrack>;

const addTrack = (place: Parameters<typeof createTrack>[0]) => {
  const added = createTrack(place);
  tracks.add(added.track);
  return added;
};
const wait = (seconds: number) => {
  for (let passed = 0; passed < seconds; passed += 0.016) {
    ground.renew();
    balls.step(0.016);
  }
};
/** 按每秒 `pace` 像素推着走。 */
const roll = (from: number, to: number, { track = ledge.track, pace = 300 } = {}) => {
  const steps = Math.max(2, Math.round(Math.abs(to - from) / pace / 0.016));
  for (let index = 0; index < steps; index += 1) {
    const at = (step: number) => from + ((to - from) * step) / steps;
    balls.push(track, at(index), at(index + 1));
    wait(0.016);
  }
};
/** 推完等它停稳。 */
const rolled = (from: number, to: number, options?: Parameters<typeof roll>[2]) => {
  roll(from, to, options);
  wait(0.8);
  return balls.handles().at(-1)!;
};
const swipe = (x: number, pace: number) => balls.strike({ fromX: x, fromY: 100, x, y: 500 }, pace);
const shedArea = () => shed.mock.calls.reduce((sum, [{ load, area }]) => sum + (load ?? area), 0);
const areaOf = (radius: number) => Math.PI * radius * radius;
/** 抓起一处，拎到 (x, y) 停稳。 */
const lift = (key: string, x: number, y: number) => {
  const held = balls.grab(key)!;
  balls.carry(held, x, y);
  wait(0.8);
  return held;
};
/** 推出一大一小两个雪球，把小的叠到大的头顶。 */
const buildSnowman = () => {
  const body = rolled(110, 250);
  const head = rolled(390, 320);
  balls.drop(lift(head.key, body.x, body.y - body.radius - head.radius));
  wait(1.5);
  return body;
};

beforeEach(() => {
  shed = vi.fn<(burst: SnowBurst) => void>();
  tracks = new Set();
  ground = new SnowGround(tracks);
  Object.assign(ground, { width: WIDTH, height: HEIGHT });
  balls = new SnowBalls(ground, shed);
  ledge = addTrack({});
});

describe("推着走", () => {
  it("推得越远滚得越大，贴着边线、朝推的方向转", () => {
    const angles: number[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, name) => target[name as string] ?? vi.fn(),
    }) as unknown as CanvasRenderingContext2D;
    const look = () => {
      balls.draw(ctx, {
        stamp: (_, { angle }) => angles.push(angle),
        shadow: "gray",
        snowman: { carrot: "orange", carrotShade: "red", twig: "brown", coal: "black" },
      });
      return angles.at(-1)!;
    };
    const small = rolled(110, 180);
    const before = look();
    const big = rolled(small.x, 290);
    expect(balls.count).toBe(1);
    expect(big.radius).toBeGreaterThan(small.radius * 1.2);
    expect(big.y + big.radius).toBeCloseTo(200);
    const after = look();
    expect(after).toBeGreaterThan(before);
    rolled(big.x, 200);
    expect(look()).toBeLessThan(after);
  });

  it("雪球有分量：指针一下甩到远处，它追不上，也不会飞出去", () => {
    const start = rolled(110, 200);
    balls.push(ledge.track, start.x, 395);
    wait(0.1);
    balls.release(ledge.track);
    const { x } = balls.handles()[0]!;
    expect(x - start.x).toBeLessThan(40);
    wait(1);
    const [rest] = balls.handles();
    expect(rest!.x).toBeLessThan(300);
    expect(rest!.y + rest!.radius).toBeCloseTo(200);
  });

  it("滚到最大之后不再长，多铲的雪从身上掉下来", () => {
    ledge.track.maxRadius = 10;
    const { radius } = rolled(110, 380);
    expect(radius).toBeCloseTo(10);
    expect(shedArea()).toBeGreaterThan(0);
  });

  it("页面滚动或布局挪动时，雪球跟着它的边线走", () => {
    const { x } = rolled(110, 200);
    ledge.shift(50);
    wait(0.016);
    expect(balls.handles()[0]!.x).toBeCloseTo(x + 50);
  });

  it("手边有就接着推，离得远另起一个；指针离雪太高、或者还没划到边线上时不起新的", () => {
    const first = rolled(110, 180);
    rolled(first.x, first.x + 20);
    expect(balls.count).toBe(1);
    balls.push(ledge.track, 350, 340, false);
    balls.push(ledge.track, 60, 90);
    expect(balls.count).toBe(1);
    rolled(390, 330);
    expect(balls.count).toBe(2);
  });

  it("数量有上限，超出时先散掉最早的雪球", () => {
    for (let index = 0; index < 14; index += 1)
      roll(110, 200, { track: addTrack({ y: 100 + index * 40 }).track });
    expect(balls.count).toBeLessThanOrEqual(8);
  });

  it("差不多大的两个互相顶开，还是两个；小得多的被沾上去", () => {
    const one = rolled(110, 200);
    const two = rolled(390, 310);
    rolled(two.x, one.x);
    expect(balls.count).toBe(2);
    const [left, right] = balls.handles().sort((a, b) => a.x - b.x);
    expect(right!.x - left!.x).toBeGreaterThanOrEqual((left!.radius + right!.radius) * 0.98);

    balls = new SnowBalls(ground, shed);
    ledge = addTrack({ y: 300 });
    const big = rolled(110, 260);
    // 中间的雪先铲空，只剩右端一小撮：推过来时还是个小雪团
    ledge.track.scoop(150, 290, 0);
    roll(399, 390);
    expect(balls.count).toBe(2);
    rolled(390, big.x);
    expect(balls.count).toBe(1);
    expect(balls.handles()[0]!.radius).toBeGreaterThan(big.radius);
  });
});

describe("松手之后", () => {
  it("只滑一小段就停下", () => {
    roll(110, 250, { pace: 420 });
    const { x } = balls.handles()[0]!;
    balls.release(ledge.track);
    wait(1);
    const rest = balls.handles()[0]!.x;
    expect(rest).toBeGreaterThan(x);
    expect(rest - x).toBeLessThan(110);
    wait(0.5);
    expect(balls.handles()[0]!.x).toBe(rest);
  });

  it("停久了慢慢化掉，雪留在原地；小雪团化得更早", () => {
    const { radius, x } = rolled(110, 250);
    wait(snowRoll.linger.crumb + 2);
    expect(balls.count).toBe(1);
    wait(snowRoll.linger.ball + snowRoll.melt * 4);
    expect(balls.count).toBe(0);
    expect(ledge.piled()).toBeGreaterThan((areaOf(radius) / snowRoll.packing) * 0.9);
    expect(ledge.piledAt()[0]).toBeCloseTo(x - 100);

    balls.push(addTrack({ y: 400 }).track, 200, 203);
    wait(0.1);
    expect(balls.count).toBe(1);
    wait(snowRoll.linger.ball * 0.6);
    expect(balls.count).toBe(0);
  });

  it("没人推又滚得慢时停在边上；推着越过端点才掉下去", () => {
    rolled(110, 340);
    const at = () => balls.handles()[0]!.x;
    // 离端点只剩几个像素时松手：剩下的速度够滚到头，不够翻下去
    while (at() < 393) {
      balls.push(ledge.track, at(), 408);
      wait(0.016);
    }
    balls.release(ledge.track);
    wait(1);
    const [rest] = balls.handles();
    expect(rest!.x).toBeCloseTo(400);
    expect(rest!.y + rest!.radius).toBeCloseTo(200);
    roll(rest!.x, 415);
    wait(0.4);
    expect(balls.handles()[0]!.y).toBeGreaterThan(210);
    expect(balls.handles()[0]!.x).toBeGreaterThan(400);
  });

  it("边线随页面换掉时，上面的雪球就地落下", () => {
    rolled(110, 200);
    ledge.unmount();
    wait(2);
    expect(balls.count).toBe(0);
  });
});

describe("落地与碰撞", () => {
  it("低处掉到下面的边线上稳稳停住，不碎", () => {
    const lower = addTrack({ y: 280 });
    const { key, x } = rolled(110, 250);
    balls.drop(lift(key, x + 40, 220));
    wait(1);
    const [rest] = balls.handles();
    expect(rest!.y + rest!.radius).toBeCloseTo(280);
    expect(lower.piled()).toBe(0);
  });

  it("从高处摔到下面的边线上就碎，雪化回那里的积雪", () => {
    const floor = addTrack({ left: 0, y: 700, span: WIDTH });
    const { key, radius } = rolled(110, 250);
    balls.drop(lift(key, 600, 180));
    shed.mockClear();
    wait(2);
    expect(balls.count).toBe(0);
    const loose = areaOf(radius) / snowRoll.packing;
    expect(floor.piled()).toBeGreaterThan(loose * 0.5);
    // 就地塌下的一堆加上溅起来的碎雪，正好是整个雪球
    expect(floor.piled() + shedArea()).toBeCloseTo(loose, 0);
    for (const at of floor.piledAt()) expect(at).toBeCloseTo(600, -1);
  });

  it("从高处砸在另一个雪球上，碎的是掉下来的那个", () => {
    const low = addTrack({ y: 750 });
    const target = rolled(110, 250, { track: low.track });
    const { key } = rolled(110, 250);
    balls.drop(lift(key, target.x, 240));
    wait(2);
    expect(balls.handles()).toHaveLength(1);
    expect(balls.handles()[0]).toMatchObject({ key: target.key, radius: target.radius });
  });

  it("下面什么都没有时，落到画面底部碎掉", () => {
    const { key } = rolled(110, 250);
    balls.drop(lift(key, 600, 300));
    shed.mockClear();
    wait(2);
    expect(balls.count).toBe(0);
    expect(shed.mock.calls[0]![0].y).toBeGreaterThan(HEIGHT - 20);
  });

  describe("边线通到画面两侧", () => {
    let floor: ReturnType<typeof createTrack>;
    beforeEach(() => {
      floor = addTrack({ left: 0, y: 700, span: WIDTH });
    });

    it("轻轻靠上去只是停在边上，不会滚出画面", () => {
      roll(800, 960, { track: floor.track, pace: 200 });
      balls.push(floor.track, 960, 1000);
      wait(2);
      const [ball] = balls.handles();
      expect(ball!.x + ball!.radius).toBeLessThanOrEqual(WIDTH + 0.01);
      expect(ball!.x + ball!.radius).toBeGreaterThan(WIDTH - 40);
    });

    it("快快推着撞上去就碎在边上，雪堆在那里，不会飞走消失", () => {
      rolled(600, 800, { track: floor.track });
      roll(balls.handles()[0]!.x, 1000, { track: floor.track, pace: 700 });
      const { radius } = balls.handles()[0] ?? { radius: 20 };
      wait(1);
      expect(balls.count).toBe(0);
      expect(floor.piled()).toBeGreaterThan((areaOf(radius) / snowRoll.packing) * 0.5);
      for (const at of floor.piledAt()) expect(at).toBeGreaterThan(WIDTH - 40);
    });

    it("扔到侧面也碎：碎雪贴着那一侧落下来，一点不少", () => {
      const { key, radius } = rolled(600, 800, { track: floor.track });
      const held = balls.grab(key)!;
      for (let x = 700; x <= 940; x += 16) {
        balls.carry(held, x, 200);
        wait(0.016);
      }
      balls.drop(held);
      shed.mockClear();
      wait(0.3);
      expect(balls.count).toBe(0);
      expect(floor.piled()).toBe(0);
      expect(shedArea()).toBeCloseTo(areaOf(radius) / snowRoll.packing, 0);
      const [{ x, y, width }] = shed.mock.calls[0]!;
      expect(x + width).toBeCloseTo(WIDTH);
      expect(y).toBeLessThan(400);
    });

    it("扔得轻就弹回来一点，落在地上还是完整的", () => {
      const { key } = rolled(600, 800, { track: floor.track });
      const held = lift(key, 960, 620);
      for (let x = 962; x <= 972; x += 2) {
        balls.carry(held, x, 620);
        wait(0.016);
      }
      balls.drop(held);
      wait(1.5);
      const [rest] = balls.handles();
      expect(rest!.y + rest!.radius).toBeCloseTo(700);
      expect(rest!.x + rest!.radius).toBeLessThanOrEqual(WIDTH);
    });
  });
});

describe("被扫中", () => {
  it("慢慢路过不伤它；扫一下只崩掉一点，连着几下才碎，雪留在原地", () => {
    const { x, radius } = rolled(110, 250);
    swipe(x, snowStrike.least - 1);
    expect(balls.handles()[0]!.radius).toBe(radius);
    swipe(x, 1800);
    expect(balls.count).toBe(1);
    expect(balls.handles()[0]!.radius).toBeLessThan(radius);
    let hits = 1;
    while (balls.count > 0 && hits < 10) {
      wait(0.3);
      swipe(balls.handles()[0]?.x ?? x, 1800);
      hits += 1;
    }
    expect(hits).toBeGreaterThanOrEqual(3);
    expect(hits).toBeLessThan(10);
    wait(1);
    expect(ledge.piled()).toBeGreaterThan(200);
  });

  it("同一下只算一次；刚推完把指针移开不算，没碰到的不算", () => {
    roll(110, 250);
    const { radius } = balls.handles()[0]!;
    swipe(balls.handles()[0]!.x, snowStrike.grit);
    expect(balls.handles()[0]!.radius).toBe(radius);
    wait(1);
    const { x } = balls.handles()[0]!;
    swipe(x + 80, snowStrike.grit * 2);
    expect(balls.count).toBe(1);
    for (let index = 0; index < 5; index += 1) swipe(x, snowStrike.grit * 0.4);
    expect(balls.count).toBe(1);
    wait(1);
    swipe(balls.handles()[0]!.x, snowStrike.grit * 1.2);
    expect(balls.count).toBe(0);
  });
});

describe("抓起来", () => {
  it("跟着手走，拿着时不算在边线上；原地松手又落回去", () => {
    const { key, x, y, radius } = rolled(110, 250);
    expect(balls.holding).toBe(false);
    const held = balls.grab(key)!;
    expect(balls.holding).toBe(true);
    balls.drop(held);
    wait(0.5);
    expect(balls.handles()[0]).toMatchObject({ y, radius });
    lift(key, x + 60, 120);
    expect(balls.handles()[0]!.x).toBeCloseTo(x + 60, 0);
    expect(balls.handles()[0]!.y).toBeCloseTo(120, 0);
    expect(balls.heightNear(ledge.track, 0, WIDTH)).toBe(0);
    expect(balls.grab("404")).toBeNull();
  });

  it("甩手扔出去有速度上限", () => {
    const { key } = rolled(110, 250);
    const held = balls.grab(key)!;
    balls.carry(held, 250, 100);
    wait(0.1);
    balls.carry(held, 700, 100);
    wait(0.02);
    const { x } = balls.handles()[0]!;
    balls.drop(held);
    wait(0.1);
    expect(balls.handles()[0]!.x - x).toBeLessThan(snowGrab.throwSpeed * 0.13);
  });

  it("放到另一个头顶就成了雪人，对得不准也会吸上去；总的雪不多不少", () => {
    const body = rolled(110, 250);
    const head = rolled(390, 320);
    const total = areaOf(body.radius) + areaOf(head.radius);
    const held = lift(head.key, body.x + 12, body.y - 60);
    // 还没松手就先悬到正上方
    expect(balls.handles().at(-1)!.x).toBeCloseTo(body.x, 0);
    balls.drop(held);
    wait(1.5);
    const [torso, crown] = balls.handles();
    expect(balls.handles()).toHaveLength(2);
    expect(balls.count).toBe(1);
    expect(crown!.y).toBeLessThan(torso!.y - torso!.radius);
    expect(crown!.x).toBeCloseTo(torso!.x);
    expect(areaOf(torso!.radius) + areaOf(crown!.radius)).toBeCloseTo(total, 0);
  });

  it("把大的叠到小的上面，雪会挪一挪：头总比身子小", () => {
    const big = rolled(110, 270);
    const small = rolled(390, 350);
    expect(small.radius).toBeLessThan(big.radius);
    balls.drop(lift(big.key, small.x, small.y - small.radius - big.radius));
    wait(1.5);
    const [torso, crown] = balls.handles();
    expect(crown!.radius / torso!.radius).toBeCloseTo(snowman.head.most, 1);
  });

  it("从头顶正上方掉下来也叠得住，偏了就从旁边滑下去", () => {
    const body = rolled(110, 250);
    const head = rolled(390, 320);
    balls.drop(lift(head.key, body.x + 3, 60));
    wait(1.5);
    expect(balls.count).toBe(1);
    expect(balls.handles()).toHaveLength(2);

    const [, crown] = balls.handles();
    const off = lift(crown!.key, body.x + 22, 60);
    balls.drop(off);
    wait(1.5);
    expect(balls.handles().every(({ key }) => !key.includes("head"))).toBe(true);
    expect(balls.handles()).toHaveLength(2);
  });
});

describe("雪人", () => {
  // 边线长一些：叠完之后右边还有雪可以再滚
  beforeEach(() => {
    ledge = addTrack({ y: 400, span: 700 });
  });

  it("推不动；脸朝着指针那一侧", () => {
    buildSnowman();
    const [torso] = balls.handles();
    balls.push(ledge.track, torso!.x, torso!.x + 60, false);
    wait(0.5);
    expect(balls.handles()[0]!.x).toBeCloseTo(torso!.x);
    expect(balls.heightNear(ledge.track, 0, WIDTH)).toBe(0);
    // 朝左时胡萝卜与左边的手臂都翻过来画，朝右时只有手臂
    const mirrored = () => {
      const scale = vi.fn();
      const ctx = new Proxy({} as Record<string, unknown>, {
        get: (target, name) => (name === "scale" ? scale : (target[name as string] ?? vi.fn())),
      }) as unknown as CanvasRenderingContext2D;
      const colors = { carrot: "orange", carrotShade: "red", twig: "brown", coal: "black" };
      balls.draw(ctx, { stamp: vi.fn(), shadow: "gray", snowman: colors });
      return scale.mock.calls.filter(([x]) => x === -1).length;
    };
    balls.watch(0);
    wait(1);
    expect(mirrored()).toBe(2);
    balls.watch(WIDTH);
    wait(1);
    expect(mirrored()).toBe(1);
  });

  it("别的雪球滚过来被它挡住，它自己几乎不动", () => {
    const { x } = buildSnowman();
    const other = rolled(640, 560);
    rolled(other.x, x);
    const [torso] = balls.handles();
    expect(balls.handles()).toHaveLength(3);
    expect(Math.abs(torso!.x - x)).toBeLessThan(12);
    expect(balls.handles().at(-1)!.x).toBeGreaterThan(torso!.x + torso!.radius);
  });

  it("再落一个雪球上去是给它添雪", () => {
    buildSnowman();
    ledge.track.maxRadius = 40;
    const before = balls.handles().reduce((sum, { radius }) => sum + areaOf(radius), 0);
    const [, crown] = balls.handles();
    const extra = rolled(640, 560);
    balls.drop(lift(extra.key, crown!.x, crown!.y - 60));
    wait(1);
    expect(balls.handles()).toHaveLength(2);
    const after = balls.handles().reduce((sum, { radius }) => sum + areaOf(radius), 0);
    expect(after).toBeCloseTo(before + areaOf(extra.radius), 0);
  });

  it("抓身子整个搬走；抓头是把头摘下来，胡萝卜和树枝掉在地上", () => {
    buildSnowman();
    const [torso] = balls.handles();
    balls.drop(lift(torso!.key, torso!.x - 60, 150));
    wait(1);
    expect(balls.handles()).toHaveLength(2);
    expect(balls.handles()[0]!.x).toBeCloseTo(torso!.x - 60, -1);

    const [, crown] = balls.handles();
    const held = balls.grab(crown!.key)!;
    expect(held).not.toBe(crown!.key);
    expect(balls.handles().map(({ key }) => key)).toEqual([torso!.key, held]);
    // 两个雪球，加上一根胡萝卜、两根树枝
    expect(balls.count).toBe(5);
    balls.carry(held, 900, 100);
    wait(snowman.relic + 0.5);
    expect(balls.count).toBe(2);
  });

  it("再小的雪人，头摘下来也一直拿在手里，松手就放下", () => {
    // 两个都刚够捏得住；叠好之后头还会让一点雪给身子，单独拿出来就小得捏不住了
    const body = rolled(110, 111);
    const head = rolled(390, 389);
    balls.drop(lift(head.key, body.x, body.y - body.radius - head.radius));
    wait(1.5);
    const [, crown] = balls.handles();
    expect(crown!.radius).toBeLessThan(head.radius);
    const held = lift(crown!.key, body.x + 60, 300);
    expect(balls.handles().map(({ key }) => key)).toEqual([body.key, held]);
    balls.drop(held);
    expect(balls.holding).toBe(false);
  });

  it("比雪球结实，打散后雪都留在原地", () => {
    const { x } = buildSnowman();
    const total = balls.handles().reduce((sum, { radius }) => sum + areaOf(radius), 0);
    swipe(x, snowStrike.grit * 1.2);
    expect(balls.handles()).toHaveLength(2);
    wait(0.5);
    shed.mockClear();
    const before = ledge.piled();
    swipe(x, snowStrike.grit * 1.2);
    expect(balls.handles()).toHaveLength(0);
    wait(1);
    expect(ledge.piled() - before + shedArea()).toBeGreaterThan((total / snowRoll.packing) * 0.9);
  });

  it("从高处摔下来也会散架", () => {
    addTrack({ left: 0, y: 700, span: WIDTH });
    buildSnowman();
    const [torso] = balls.handles();
    balls.drop(lift(torso!.key, 700, 700 - snowFall.floor ** 2 / snowFall.gravity / 1.5));
    wait(2);
    expect(balls.handles()).toHaveLength(0);
  });
});

it("指针在雪球顶上也够得着，只有雪球那一段算高", () => {
  expect(balls.heightNear(ledge.track, 0, WIDTH)).toBe(0);
  const { x, radius } = rolled(110, 260);
  expect(balls.heightNear(ledge.track, x - 5, x + 5)).toBeGreaterThan(radius * 2);
  expect(balls.heightNear(ledge.track, x + 60, x + 90)).toBe(0);
  expect(balls.heightNear(createTrack().track, 0, WIDTH)).toBe(0);
});
