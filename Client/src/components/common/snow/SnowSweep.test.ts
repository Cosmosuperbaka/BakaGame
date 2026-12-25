import { fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { onSameLayer, strokeWithin, trackSnowStrokes, type SnowStroke } from "./SnowSweep";

const stroke = (fromX: number, fromY: number, x: number, y: number): SnowStroke => ({
  fromX,
  fromY,
  x,
  y,
  speed: 0,
  target: null,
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

it("连续移动连成一笔，隔久了从头算；全部停掉后不再监听", () => {
  const seen = vi.fn<(stroke: SnowStroke) => void>();
  stop = trackSnowStrokes(seen);
  const move = (clientX: number, at: number, pointerType = "mouse") => {
    const event = new MouseEvent("pointermove", { bubbles: true, clientX, clientY: 10 });
    Object.defineProperties(event, {
      timeStamp: { value: at },
      pointerType: { value: pointerType },
    });
    fireEvent(document.body, event);
  };
  move(100, 1000);
  move(140, 1040);
  move(900, 5000);
  expect(seen.mock.calls.map(([{ fromX, x, speed }]) => [fromX, x, speed])).toEqual([
    [100, 100, 0],
    [100, 140, 1000],
    [900, 900, 0],
  ]);
  move(910, 5010, "touch");
  expect(seen).toHaveBeenCalledTimes(3);
  stop();
  move(920, 5020);
  expect(seen).toHaveBeenCalledTimes(3);
});

it("指针在弹窗那一层时不算划到页面上的雪", () => {
  document.body.innerHTML = `<main><i id="host"></i><b id="page"></b></main><div><u id="dialog"></u></div>`;
  const get = (id: string) => document.getElementById(id)!;
  expect(onSameLayer(get("host"), get("page"))).toBe(true);
  expect(onSameLayer(get("host"), document.body)).toBe(true);
  expect(onSameLayer(get("host"), get("dialog"))).toBe(false);
});
