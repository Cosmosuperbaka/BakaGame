import { beforeEach, describe, expect, it, vi } from "vitest";
import { snowman } from "@/lib/motion/Snowfall";
import { SnowGround, type SnowTrack } from "./SnowGround";
import { SnowRelics, drawSnowman } from "./Snowman";

const colors = { carrot: "orange", carrotShade: "red", twig: "brown", coal: "black" };

/** 记下每次填充与描边用的颜色。 */
function createContext() {
  const painted: string[] = [];
  const ctx = new Proxy({ fillStyle: "", strokeStyle: "" } as Record<string, unknown>, {
    get: (target, name) => {
      if (name === "fill") return () => painted.push(target.fillStyle as string);
      if (name === "stroke") return () => painted.push(target.strokeStyle as string);
      return target[name as string] ?? vi.fn();
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, painted };
}

describe("五官与手臂先后冒出来", () => {
  const paintAt = (age: number) => {
    const { ctx, painted } = createContext();
    const paintBody = vi.fn();
    const stamp = vi.fn();
    const sizes = { radius: 16, head: 11, neck: 24 };
    drawSnowman(ctx, { ...sizes, age, facing: 1, colors, shadow: "gray", paintBody, stamp });
    expect(paintBody).toHaveBeenCalledOnce();
    expect(stamp).toHaveBeenCalledOnce();
    return new Set(painted);
  };

  it("刚叠上时只是两个雪球；先长眼睛，再长胡萝卜，最后伸出树枝手", () => {
    const { settle, stagger, sprout } = snowman;
    expect(paintAt(0)).toEqual(new Set(["gray"]));
    expect(paintAt(settle + stagger * 0.9)).toEqual(new Set(["gray", "black"]));
    const nosed = paintAt(settle + stagger * 1.9);
    expect(nosed).toContain("orange");
    expect(nosed).not.toContain("brown");
    expect(paintAt(settle + stagger * 3 + sprout)).toEqual(
      new Set(["gray", "black", "orange", "red", "brown"])
    );
  });
});

describe("散架后掉下来的东西", () => {
  let relics: SnowRelics;
  const crown = { x: 200, y: 160, radius: 11 };
  const body = { x: 200, y: 184, radius: 16 };
  const track: SnowTrack = {
    edge: () => ({ left: 0, right: 400, y: 200 }),
    scoop: () => 0,
    pile: vi.fn(),
    maxRadius: 20,
  };
  const wait = (seconds: number) => {
    for (let passed = 0; passed < seconds; passed += 0.016) relics.step(0.016);
  };
  /** 每一样画在哪里。 */
  const places = () => {
    const seen: Array<{ x: number; y: number }> = [];
    const target: Record<string, unknown> = {};
    const ctx = new Proxy(target, {
      get: (_, name) =>
        name === "translate" ? (x: number, y: number) => seen.push({ x, y }) : vi.fn(),
    }) as unknown as CanvasRenderingContext2D;
    relics.draw(ctx, colors);
    return seen.filter((_, index) => index % 2 === 0);
  };

  beforeEach(() => {
    const ground = new SnowGround(new Set([track]));
    Object.assign(ground, { width: 400, height: 600 });
    relics = new SnowRelics(ground);
  });

  it("胡萝卜与两根树枝落在边线上躺着，过一会儿消失", () => {
    relics.scatter({ crown, body, age: 10, facing: -1 });
    expect(relics.count).toBe(3);
    wait(1);
    const rested = places();
    for (const { y } of rested) expect(y).toBeGreaterThan(190);
    for (const { y } of rested) expect(y).toBeLessThanOrEqual(200);
    wait(0.2);
    expect(places()).toEqual(rested);
    wait(snowman.relic);
    expect(relics.count).toBe(0);
  });

  it("还没长出来就散了的，什么也不掉", () => {
    relics.scatter({ crown, body, age: 0.1, facing: 1 });
    expect(relics.count).toBe(0);
  });

  it("没有边线接住就掉出画面", () => {
    relics.scatter({ crown: { ...crown, x: 900 }, body: { ...body, x: 900 }, age: 10, facing: 1 });
    wait(1.4);
    expect(relics.count).toBe(0);
  });
});
