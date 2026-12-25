import { beforeEach, describe, expect, it, vi } from "vitest";
import { SnowEngine } from "./SnowEngine";
import { SnowGround, type SnowTrack } from "./SnowGround";

const createContext = () => {
  const clearRect = vi.fn();
  const drawImage = vi.fn();
  const context = {
    canvas: { width: 0, height: 0 },
    clearRect,
    drawImage,
    setTransform: vi.fn(),
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
  return { context, clearRect, drawImage };
};

let back: ReturnType<typeof createContext>;
let front: ReturnType<typeof createContext>;
let engine: SnowEngine;
let tracks: Set<SnowTrack>;

beforeEach(() => {
  back = createContext();
  front = createContext();
  // 贴图在 jsdom 里取不到二维上下文，引擎照样能跑，只是贴图为空
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  let seed = 0;
  tracks = new Set();
  engine = new SnowEngine(back.context, front.context, new SnowGround(tracks), () => {
    seed = (seed * 16807 + 11) % 2147483647;
    return seed / 2147483647;
  });
  engine.setPalette({
    flakeCore: "white",
    flakeRim: "blue",
    core: "white",
    foot: "blue",
    edge: "gray",
    shadow: "black",
    carrot: "orange",
    carrotShade: "red",
    twig: "brown",
    coal: "black",
  });
});

describe("雪花数量", () => {
  it("随面积缩放并有上限，手机更少，房间里明显更少", () => {
    engine.setDensity("home");
    engine.resize(1440, 900, 1);
    const desktop = engine.targetCount;
    engine.resize(3840, 2160, 1);
    const huge = engine.targetCount;
    engine.resize(390, 844, 1);
    const phone = engine.targetCount;
    expect(huge).toBeLessThanOrEqual(170);
    expect(phone).toBeLessThan(desktop / 3);
    engine.resize(1440, 900, 1);
    engine.setDensity("sparse");
    expect(engine.targetCount).toBeLessThan(desktop * 0.3);
  });

  it("只有首页才有从内容前面飘过的雪", () => {
    engine.resize(1440, 900, 1);
    engine.setDensity("home");
    expect(engine.targetCloseCount).toBeGreaterThan(0);
    for (const density of ["lobby", "sparse"] as const) {
      engine.setDensity(density);
      expect(engine.targetCloseCount).toBe(0);
    }
    // 新补的雪是先后显出来的，走上几秒才看得见
    for (let index = 0; index < 100; index += 1) engine.step(0.05);
    engine.draw();
    expect(back.drawImage).toHaveBeenCalled();
    expect(front.drawImage).not.toHaveBeenCalled();
  });

  it("进房时多余的雪淡出后撤掉，不残留", () => {
    engine.resize(1440, 900, 1);
    engine.setDensity("home");
    engine.step(0.016);
    const before = engine.flakeCount;
    engine.setDensity("sparse");
    for (let index = 0; index < 120; index += 1) engine.step(0.05);
    expect(engine.flakeCount).toBeLessThan(before);
    expect(engine.flakeCount).toBe(engine.targetCount);
  });

  it("掉帧减量有下限，到底后不再减", () => {
    engine.resize(1440, 900, 1);
    engine.setDensity("home");
    const full = engine.targetCount;
    while (engine.reduce());
    expect(engine.targetCount).toBeGreaterThan(0);
    expect(engine.targetCount).toBeLessThan(full * 0.3);
    expect(engine.reduce()).toBe(false);
  });
});

describe("指针搅动空中的雪", () => {
  /** 走一小段时间，返回每片雪各挪了多少；第二、三个参数是贴图的左上角。 */
  const travelled = (act: () => void) => {
    const positions = () => {
      back.drawImage.mockClear();
      engine.draw();
      return back.drawImage.mock.calls.map(([, x, y]) => [x as number, y as number] as const);
    };
    const before = positions();
    act();
    for (let index = 0; index < 6; index += 1) engine.step(0.05);
    const after = positions();
    return before.map(([x, y], index) => ({
      x,
      y,
      dx: after[index]![0] - x,
      dy: after[index]![1] - y,
    }));
  };
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

  beforeEach(() => {
    engine.resize(1440, 900, 1);
    engine.setDensity("lobby");
    for (let index = 0; index < 100; index += 1) engine.step(0.05);
  });

  it("沿路的雪花顺着指针飘，远处的不受影响，过一会儿恢复原来的落法", () => {
    const calm = travelled(() => undefined);
    // 只划中间一段：靠边的雪花被推出去会从另一侧接上，挪动量就不能直接比了
    const stirred = travelled(() => {
      for (let x = 200; x < 1100; x += 40) engine.stir({ fromX: x, fromY: 450, x: x + 40, y: 450 });
    }).filter(({ x }) => x > 200 && x < 1100);
    const near = stirred.filter(({ y }) => Math.abs(y - 450) < 60);
    const far = stirred.filter(({ y }) => Math.abs(y - 450) > 200);
    expect(near.length).toBeGreaterThan(3);
    expect(mean(near.map(({ dx }) => dx))).toBeGreaterThan(25);
    expect(Math.abs(mean(far.map(({ dx }) => dx)))).toBeLessThan(10);
    for (let index = 0; index < 100; index += 1) engine.step(0.05);
    const later = travelled(() => undefined);
    const fall = (moves: typeof calm) => mean(moves.filter(({ dy }) => dy > 0).map(({ dy }) => dy));
    expect(Math.abs(fall(later) - fall(calm))).toBeLessThan(2);
  });

  it("往上划能把雪花托起来；指针没动时什么也不发生", () => {
    const lifted = travelled(() => {
      for (let y = 900; y > 0; y -= 30) engine.stir({ fromX: 700, fromY: y, x: 700, y: y - 30 });
    }).filter(({ x }) => Math.abs(x - 700) < 40);
    expect(lifted.length).toBeGreaterThan(0);
    expect(mean(lifted.map(({ dy }) => dy))).toBeLessThan(-20);
    const still = travelled(() => engine.stir({ fromX: 700, fromY: 450, x: 700, y: 450 }));
    expect(still.every(({ dx, dy }) => Number.isFinite(dx) && Number.isFinite(dy))).toBe(true);
  });
});

it("碎雪的多少跟着扫掉的面积走，来回猛扫也有上限", () => {
  const burst = { x: 100, y: 100, width: 40, speed: 0 };
  engine.resize(800, 600, 1);
  engine.bits.shed({ ...burst, area: 0 });
  expect(engine.bits.count).toBe(0);
  engine.bits.shed({ ...burst, area: 100 });
  const few = engine.bits.count;
  engine.bits.shed({ ...burst, area: 600 });
  expect(engine.bits.count - few).toBeGreaterThan(few);
  for (let index = 0; index < 100; index += 1) engine.bits.shed({ ...burst, area: 600 });
  expect(engine.bits.count).toBeLessThanOrEqual(220);
});

it("碎雪顺着指针的方向飞", () => {
  engine.resize(800, 600, 1);
  // 贴图的第二个参数是横坐标：同样的一把雪，往右扫的整体落在更右边
  const landing = (speed: number) => {
    front.drawImage.mockClear();
    engine.bits.shed({ x: 400, y: 100, width: 40, area: 600, speed });
    for (let index = 0; index < 8; index += 1) engine.step(0.05);
    engine.draw();
    const xs = front.drawImage.mock.calls.map((call) => call[1] as number);
    for (let index = 0; index < 30; index += 1) engine.step(0.05);
    return xs.reduce((sum, x) => sum + x, 0) / xs.length;
  };
  engine.setDensity("lobby");
  expect(landing(1500) - landing(-1500)).toBeGreaterThan(60);
});

describe("碎雪落地", () => {
  /** 一条横贯 (0, `y`) 的边线，记下落在上面的雪。 */
  const addTrack = (y: number) => {
    const landed: number[] = [];
    const track: SnowTrack = {
      edge: () => ({ left: 0, right: 800, y }),
      scoop: () => 0,
      pile: (_, area) => landed.push(area),
      maxRadius: 20,
    };
    tracks.add(track);
    return { track, total: () => landed.reduce((sum, area) => sum + area, 0) };
  };
  const burst = { x: 300, y: 100, width: 60, area: 600, speed: 0 };

  it("落在下面最先碰到的边线上积起来，扫掉多少就积多少", () => {
    engine.resize(800, 600, 1);
    const upper = addTrack(200);
    const lower = addTrack(300);
    engine.bits.shed(burst);
    for (let index = 0; index < 60; index += 1) engine.step(0.02);
    expect(engine.bits.count).toBe(0);
    expect(upper.total()).toBeCloseTo(600);
    expect(lower.total()).toBe(0);
  });

  it("从一条边线上扫下来的不会又落回这条边线，从它前面掉到下一条", () => {
    engine.resize(800, 600, 1);
    const upper = addTrack(100);
    const lower = addTrack(200);
    engine.bits.shed({ ...burst, past: upper.track });
    for (let index = 0; index < 60; index += 1) engine.step(0.02);
    expect(upper.total()).toBe(0);
    expect(lower.total()).toBeCloseTo(600);
  });

  it("落空的半路消散，不出画面两侧", () => {
    engine.resize(800, 600, 1);
    engine.bits.shed({ ...burst, x: 790, width: 10, speed: 3000 });
    engine.step(0.05);
    engine.draw();
    for (let index = 0; index < 40; index += 1) engine.step(0.05);
    expect(engine.bits.count).toBe(0);
  });
});

it("扫落的碎雪画在前景，消散后把前景清干净就不再碰它", () => {
  engine.resize(800, 600, 1);
  engine.setDensity("lobby");
  engine.bits.shed({ x: 100, y: 100, width: 40, area: 400, speed: 0 });
  engine.step(0.016);
  engine.draw();
  expect(front.drawImage).toHaveBeenCalled();
  for (let index = 0; index < 30; index += 1) engine.step(0.05);
  engine.draw();
  front.clearRect.mockClear();
  front.drawImage.mockClear();
  engine.draw();
  expect(front.clearRect).not.toHaveBeenCalled();
  expect(front.drawImage).not.toHaveBeenCalled();
});
