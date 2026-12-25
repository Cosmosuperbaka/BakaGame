import { beforeEach, describe, expect, it, vi } from "vitest";
import { SnowEngine } from "./SnowEngine";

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

beforeEach(() => {
  back = createContext();
  front = createContext();
  // 贴图在 jsdom 里取不到二维上下文，引擎照样能跑，只是贴图为空
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  let seed = 0;
  engine = new SnowEngine(back.context, front.context, () => {
    seed = (seed * 16807 + 11) % 2147483647;
    return seed / 2147483647;
  });
  engine.setPalette({ core: "white", rim: "blue" });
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

it("碎雪的多少跟着扫掉的面积走，来回猛扫也有上限", () => {
  const burst = { x: 100, y: 100, width: 40, speed: 0 };
  engine.resize(800, 600, 1);
  engine.shed({ ...burst, area: 0 });
  expect(engine.bitCount).toBe(0);
  engine.shed({ ...burst, area: 100 });
  const few = engine.bitCount;
  engine.shed({ ...burst, area: 600 });
  expect(engine.bitCount - few).toBeGreaterThan(few);
  for (let index = 0; index < 100; index += 1) engine.shed({ ...burst, area: 600 });
  expect(engine.bitCount).toBeLessThanOrEqual(220);
});

it("碎雪顺着指针的方向飞", () => {
  engine.resize(800, 600, 1);
  // 贴图的第二个参数是横坐标：同样的一把雪，往右扫的整体落在更右边
  const landing = (speed: number) => {
    front.drawImage.mockClear();
    engine.shed({ x: 400, y: 100, width: 40, area: 600, speed });
    for (let index = 0; index < 8; index += 1) engine.step(0.05);
    engine.draw();
    const xs = front.drawImage.mock.calls.map((call) => call[1] as number);
    for (let index = 0; index < 30; index += 1) engine.step(0.05);
    return xs.reduce((sum, x) => sum + x, 0) / xs.length;
  };
  engine.setDensity("lobby");
  expect(landing(1500) - landing(-1500)).toBeGreaterThan(60);
});

it("扫落的碎雪画在前景，消散后把前景清干净就不再碰它", () => {
  engine.resize(800, 600, 1);
  engine.setDensity("lobby");
  engine.shed({ x: 100, y: 100, width: 40, area: 400, speed: 0 });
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
