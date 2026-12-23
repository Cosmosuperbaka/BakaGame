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

it("抖落的碎雪画在前景，消散后把前景清干净就不再碰它", () => {
  engine.resize(800, 600, 1);
  engine.setDensity("lobby");
  engine.shed({ x: 100, y: 100, width: 40 });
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
