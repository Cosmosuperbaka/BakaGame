import { beforeEach, describe, expect, it, vi } from "vitest";
import { snowRoll } from "@/lib/motion/Snowfall";
import { SnowBalls, type SnowTrack } from "./SnowBalls";
import type { SnowBurst } from "./SnowBits";

/** 一条 300 像素长、雪厚 10 像素的边线，左端在视口 (100, 200)；铲过的地方不再有雪。 */
function createTrack() {
  const snow = Array.from({ length: 300 }, () => 10);
  let left = 100;
  let mounted = true;
  const track: SnowTrack = {
    edge: () => (mounted ? { left, right: left + 300, y: 200 } : null),
    scoop: (from, to, core) => {
      let gained = 0;
      for (let x = Math.max(0, Math.floor(from - core)); x < Math.min(300, to + core); x += 1) {
        gained += snow[x]!;
        snow[x] = 0;
      }
      return gained;
    },
    maxRadius: 20,
  };
  return {
    track,
    left: () => snow.reduce((sum, height) => sum + height, 0),
    shift: (by: number) => (left += by),
    unmount: () => (mounted = false),
  };
}

let shed: ReturnType<typeof vi.fn<(burst: SnowBurst) => void>>;
let balls: SnowBalls;
let ledge: ReturnType<typeof createTrack>;

const wait = (seconds: number) => {
  for (let passed = 0; passed < seconds; passed += 0.016) balls.step(0.016, 1000, 800);
};
const roll = (from: number, to: number, track = ledge.track) => {
  const steps = 20;
  for (let index = 0; index < steps; index += 1) {
    const at = (step: number) => from + ((to - from) * step) / steps;
    balls.push(track, at(index), at(index + 1));
    wait(0.016);
  }
};
/** 画出来的雪球：位置、半径与滚过的角度。 */
const drawn = () => {
  const seen: Array<{ x: number; y: number; radius: number; angle: number }> = [];
  const ctx = { beginPath: vi.fn(), ellipse: vi.fn(), fill: vi.fn() };
  balls.draw(
    ctx as unknown as CanvasRenderingContext2D,
    (_, ball) => seen.push({ ...ball }),
    "gray"
  );
  return seen;
};
const swipe = (x: number) => balls.smash({ fromX: x, fromY: 100, x, y: 300 });

beforeEach(() => {
  shed = vi.fn<(burst: SnowBurst) => void>();
  balls = new SnowBalls(shed);
  ledge = createTrack();
});

describe("滚起来", () => {
  it("推得越远滚得越大，贴着边线、朝推的方向转", () => {
    roll(110, 160);
    const [small] = drawn();
    roll(160, 260);
    const [big] = drawn();
    expect(balls.count).toBe(1);
    expect(big!.radius).toBeGreaterThan(small!.radius * 1.3);
    expect(big!.y + big!.radius).toBeCloseTo(200);
    expect(big!.angle).toBeGreaterThan(small!.angle);
    const before = big!.angle;
    roll(260, 200);
    expect(drawn()[0]!.angle).toBeLessThan(before);
  });

  it("有上限，多铲的雪从身上掉下来；滚过的地方没有雪就不再长", () => {
    ledge.track.maxRadius = 12;
    roll(110, 380);
    expect(drawn()[0]!.radius).toBeCloseTo(12);
    const spilled = shed.mock.calls.reduce((sum, [{ area }]) => sum + area, 0);
    expect(spilled).toBeGreaterThan(0);
    ledge.track.maxRadius = 40;
    wait(0.5);
    const { radius, x } = drawn()[0]!;
    roll(x, 150);
    expect(drawn()[0]!.radius).toBeCloseTo(radius, 0);
  });

  it("页面滚动或布局挪动时，雪球跟着它的边线走", () => {
    roll(110, 200);
    wait(0.5);
    const before = drawn()[0]!.x;
    ledge.shift(50);
    wait(0.016);
    expect(drawn()[0]!.x).toBeCloseTo(before + 50);
  });

  it("手边有雪球就接着推，离得远另起一个；推到一起并成一个", () => {
    roll(110, 180);
    wait(0.5);
    const first = drawn()[0]!;
    roll(first.x, first.x + 20);
    expect(balls.count).toBe(1);
    wait(0.5);
    roll(380, 300);
    expect(balls.count).toBe(2);
    wait(0.5);
    const [one, two] = drawn();
    roll(two!.x, one!.x);
    expect(balls.count).toBe(1);
    expect(drawn()[0]!.radius).toBeGreaterThan(Math.max(one!.radius, two!.radius));
  });

  it("从边线外面划进来之前不起球，数量有上限", () => {
    balls.push(ledge.track, 60, 90);
    expect(balls.count).toBe(0);
    for (let index = 0; index < 12; index += 1) roll(110, 200, createTrack().track);
    expect(balls.count).toBeLessThanOrEqual(6);
  });
});

describe("松手之后", () => {
  it("带着惯性滚一段再停下，停久了自己化掉", () => {
    roll(110, 250);
    const at = drawn()[0]!.x;
    balls.release(ledge.track);
    wait(0.2);
    expect(drawn()[0]!.x).toBeGreaterThan(at + 5);
    wait(2);
    const settled = drawn()[0]?.x;
    if (settled !== undefined) {
      wait(0.5);
      expect(drawn()[0]!.x).toBe(settled);
    }
    wait(snowRoll.linger + snowRoll.melt * 2);
    expect(balls.count).toBe(0);
  });

  it("越过端点就掉下去，落到画面底部摔碎", () => {
    roll(300, 412);
    wait(0.1);
    const [ball] = drawn();
    expect(ball!.x).toBeGreaterThan(400);
    expect(ball!.y + ball!.radius).toBeGreaterThan(200);
    shed.mockClear();
    wait(2);
    expect(balls.count).toBe(0);
    expect(shed).toHaveBeenCalledOnce();
    expect(shed.mock.calls[0]![0].y).toBeGreaterThan(790);
  });

  it("边线随页面换掉时，上面的雪球就地落下", () => {
    roll(110, 200);
    ledge.unmount();
    wait(2);
    expect(balls.count).toBe(0);
  });
});

it("竖着划过把雪球打散；刚松手的一下、没碰到的都不算", () => {
  roll(110, 220);
  const { x } = drawn()[0]!;
  swipe(x);
  expect(balls.count).toBe(1);
  wait(1);
  swipe(x + 120);
  expect(balls.count).toBe(1);
  shed.mockClear();
  swipe(drawn()[0]!.x);
  expect(balls.count).toBe(0);
  expect(shed.mock.calls[0]![0].area).toBeGreaterThan(100);
});

it("雪球比积雪高，指针在它顶上也够得着", () => {
  expect(balls.heightOn(ledge.track)).toBe(0);
  roll(110, 260);
  expect(balls.heightOn(ledge.track)).toBeGreaterThan(drawn()[0]!.radius * 2);
  expect(balls.heightOn(createTrack().track)).toBe(0);
});
