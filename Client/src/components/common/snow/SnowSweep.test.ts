import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  awayFromStroke,
  onSameLayer,
  strokeWithin,
  trackSnowStrokes,
  type SnowPath,
  type SnowStroke,
} from "./SnowSweep";

const stroke = (fromX: number, fromY: number, x: number, y: number): SnowPath => ({
  fromX,
  fromY,
  x,
  y,
});

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  document.body.replaceChildren();
});

it("横着划过取整段；快速竖着甩过，两端都不在雪里也算碰到", () => {
  expect(strokeWithin(stroke(200, 95, 40, 95), 80, 110)).toEqual({ from: 40, to: 200 });
  expect(strokeWithin(stroke(100, 0, 100, 400), 80, 110)).toEqual({ from: 100, to: 100 });
  // 斜着穿过只扫穿过的那一截
  expect(strokeWithin(stroke(0, 0, 200, 200), 80, 120)).toEqual({ from: 80, to: 120 });
  expect(strokeWithin(stroke(0, 0, 200, 60), 80, 110)).toBeNull();
  expect(strokeWithin(stroke(0, 200, 200, 130), 80, 110)).toBeNull();
});

it("离一笔最近的一点指向旁边的雪花，过了两头从端点算", () => {
  expect(awayFromStroke(stroke(0, 0, 100, 0), 40, 30)).toEqual({ x: 0, y: 30, distance: 30 });
  expect(awayFromStroke(stroke(0, 0, 100, 0), 103, 4)).toEqual({ x: 3, y: 4, distance: 5 });
  expect(awayFromStroke(stroke(10, 10, 10, 10), 10, 22).distance).toBe(12);
});

describe("跟随指针", () => {
  const seen = vi.fn<(stroke: SnowStroke) => void>();
  let at = 0;
  const move = (clientX: number, clientY: number, wait = 10, pointerType = "mouse") => {
    at += wait;
    const event = new MouseEvent("pointermove", { bubbles: true, clientX, clientY });
    Object.defineProperties(event, {
      timeStamp: { value: at },
      pointerType: { value: pointerType },
    });
    fireEvent(document.body, event);
  };
  const gestures = () => seen.mock.calls.map(([{ gesture }]) => gesture);

  beforeEach(() => {
    seen.mockClear();
    at += 10_000;
    stop = trackSnowStrokes(seen);
  });

  it("连续移动连成一笔，隔久了从头算；全部停掉后不再监听", () => {
    move(100, 10);
    move(140, 10, 40);
    move(900, 10, 5000);
    move(910, 10);
    expect(seen.mock.calls.map(([{ fromX, x, speed }]) => [fromX, x, speed])).toEqual([
      [100, 140, 1000],
      [900, 910, 1000],
    ]);
    move(920, 10, 10, "touch");
    expect(seen).toHaveBeenCalledTimes(2);
    stop?.();
    move(930, 10);
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it("横着慢慢挪是滚，竖着划是扫；刚动一小段还不下结论", () => {
    move(100, 100);
    move(101, 101, 30);
    move(108, 101, 30);
    expect(gestures()).toEqual([null, null]);
    for (let step = 1; step <= 6; step += 1) move(108 + step * 10, 101, 30);
    expect(gestures().slice(2)).toEqual(Array(6).fill("roll"));
    // 停一会儿再竖着划
    seen.mockClear();
    move(200, 100, 500);
    for (let step = 1; step <= 6; step += 1) move(200, 100 + step * 10);
    expect(gestures()).toEqual(Array(6).fill("sweep"));
  });

  it("横着一把扫过去是扫雪，不管扫多远；推着推着突然甩开也算扫", () => {
    move(100, 100);
    for (let step = 1; step <= 10; step += 1) move(100 + step * 20, 100, 10);
    expect(gestures().filter(Boolean)).toEqual(Array(10).fill("sweep"));
    seen.mockClear();
    move(100, 100, 500);
    for (let step = 1; step <= 6; step += 1) move(100 + step * 10, 100, 30);
    expect(gestures().at(-1)).toBe("roll");
    for (let step = 1; step <= 6; step += 1) move(160 + step * 30, 100, 10);
    expect(gestures().at(-1)).toBe("sweep");
  });

  it("快扫的收尾慢下来不算推；接着慢慢挪出一段才改成推", () => {
    move(100, 100);
    for (let step = 1; step <= 8; step += 1) move(100 + step * 20, 100, 10);
    for (let step = 1; step <= 3; step += 1) move(260 + step * 3, 100, 30);
    expect(gestures().at(-1)).toBe("sweep");
    for (let step = 1; step <= 6; step += 1) move(269 + step * 6, 100, 30);
    expect(gestures().at(-1)).toBe("roll");
  });

  it("推的时候手抖一两像素、快慢不匀都不打断；真的拐成竖向才改成扫", () => {
    move(100, 100);
    for (let step = 1; step <= 6; step += 1) move(100 + step * 10, 100, 30);
    move(160, 103, 30);
    move(170, 101, 30);
    for (let step = 1; step <= 4; step += 1) move(170 + step * 7, 101, 10);
    expect(new Set(gestures().slice(1))).toEqual(new Set(["roll"]));
    for (let step = 1; step <= 5; step += 1) move(198, 101 - step * 10, 30);
    expect(gestures().at(-1)).toBe("sweep");
  });

  it("手指按下只是起笔，抹开才算划过；换一根手指不会和上一处连起来", () => {
    const touch = (type: "touchstart" | "touchmove", clientX: number, clientY: number) => {
      at += 60;
      const event = new Event(type, { bubbles: true });
      Object.defineProperties(event, {
        timeStamp: { value: at },
        touches: { value: [{ clientX, clientY }] },
      });
      fireEvent(document.body, event);
    };
    touch("touchstart", 100, 100);
    expect(seen).not.toHaveBeenCalled();
    touch("touchmove", 100, 120);
    touch("touchstart", 600, 100);
    touch("touchmove", 620, 100);
    expect(seen.mock.calls.map(([{ fromX, x, gesture }]) => [fromX, x, gesture])).toEqual([
      [100, 100, "sweep"],
      [600, 620, "roll"],
    ]);
  });
});

it("指针在弹窗那一层时不算划到页面上的雪", () => {
  document.body.innerHTML = `<main><i id="host"></i><b id="page"></b></main><div><u id="dialog"></u></div>`;
  const get = (id: string) => document.getElementById(id)!;
  expect(onSameLayer(get("host"), get("page"))).toBe(true);
  expect(onSameLayer(get("host"), document.body)).toBe(true);
  expect(onSameLayer(get("host"), get("dialog"))).toBe(false);
});
