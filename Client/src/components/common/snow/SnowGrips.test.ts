import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SnowBalls, SnowHandle } from "./SnowBalls";
import { SnowGrips } from "./SnowGrips";

let host: HTMLElement;
let grips: SnowGrips;
let handles: SnowHandle[];
let below: HTMLElement;
const balls = {
  handles: () => handles,
  grab: vi.fn<(key: string) => string | null>(),
  carry: vi.fn(),
  drop: vi.fn(),
};

const nodes = () => [...host.querySelectorAll<HTMLElement>(".snow-grip")];
const fire = (
  target: Element,
  type: string,
  clientX: number,
  clientY: number,
  init: { button?: number; pointerId?: number } = {}
) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button: init.button ?? 0,
  });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  fireEvent(target, event);
  return event;
};

beforeEach(() => {
  document.body.innerHTML = `<main><button><i id="below"></i></button></main><div id="host"></div>`;
  host = document.getElementById("host")!;
  below = document.getElementById("below")!;
  handles = [{ key: "1", x: 100, y: 50, radius: 10 }];
  balls.grab.mockReset().mockImplementation((key) => key);
  balls.carry.mockReset();
  balls.drop.mockReset();
  HTMLElement.prototype.setPointerCapture = vi.fn();
  document.elementsFromPoint = () => [...nodes(), below, document.body];
  grips = new SnowGrips(host, balls as unknown as SnowBalls);
  grips.sync();
});
afterEach(() => document.body.replaceChildren());

it("把手盖住雪球、跟着它走；雪球没了把手也撤掉", () => {
  const [grip] = nodes();
  expect(grip!.style.width).toBe("20px");
  expect(grip!.style.transform).toBe("translate(90px, 40px)");
  handles = [
    { key: "1", x: 130, y: 50, radius: 12 },
    { key: "2", x: 200, y: 50, radius: 8 },
  ];
  grips.sync();
  expect(nodes()).toHaveLength(2);
  expect(nodes()[0]).toBe(grip);
  expect(grip!.style.transform).toBe("translate(118px, 38px)");
  handles = [handles[1]!];
  grips.sync();
  expect(nodes()).toHaveLength(1);
  expect(grip!.isConnected).toBe(false);
  grips.dispose();
  expect(nodes()).toHaveLength(0);
});

it("按住拖动就抓起来，保持按下时与球心的距离，松手放下", () => {
  const [grip] = nodes();
  fire(grip!, "pointerdown", 104, 53);
  fire(grip!, "pointermove", 105, 53);
  expect(balls.grab).not.toHaveBeenCalled();
  fire(grip!, "pointermove", 120, 53);
  expect(balls.grab).toHaveBeenCalledExactlyOnceWith("1");
  expect(balls.carry).toHaveBeenLastCalledWith("1", 116, 50);
  // 另一根手指不算
  fire(grip!, "pointermove", 300, 53, { pointerId: 2 });
  fire(grip!, "pointerup", 300, 53, { pointerId: 2 });
  expect(balls.drop).not.toHaveBeenCalled();
  fire(grip!, "pointermove", 140, 73);
  expect(balls.carry).toHaveBeenLastCalledWith("1", 136, 70);
  fire(grip!, "pointerup", 140, 73);
  expect(balls.drop).toHaveBeenCalledExactlyOnceWith("1");
  fire(grip!, "pointermove", 200, 73);
  expect(balls.carry).toHaveBeenCalledTimes(2);
});

it("摘下来的头换了身份，手里的把手跟着换；系统取消时也放下", () => {
  handles = [{ key: "1/head", x: 100, y: 50, radius: 10 }];
  grips.sync();
  const [grip] = nodes();
  balls.grab.mockReturnValue("7");
  fire(grip!, "pointerdown", 100, 50);
  fire(grip!, "pointermove", 120, 50);
  handles = [{ key: "7", x: 120, y: 50, radius: 10 }];
  grips.sync();
  expect(nodes()).toEqual([grip]);
  fire(grip!, "pointercancel", 120, 50);
  expect(balls.drop).toHaveBeenCalledExactlyOnceWith("7");
});

it("右键不抓；抓的瞬间雪球已经没了就当没抓到", () => {
  const [grip] = nodes();
  fire(grip!, "pointerdown", 100, 50, { button: 2 });
  fire(grip!, "pointermove", 140, 50);
  expect(balls.grab).not.toHaveBeenCalled();
  balls.grab.mockReturnValue(null);
  fire(grip!, "pointerdown", 100, 50);
  fire(grip!, "pointermove", 140, 50);
  fire(grip!, "pointerup", 140, 50);
  expect(balls.carry).not.toHaveBeenCalled();
  expect(balls.drop).not.toHaveBeenCalled();
});

it("单纯点一下落到底下的内容上，拖过之后的那一下不算；不抢焦点", () => {
  const clicked = vi.fn();
  document.querySelector("button")!.addEventListener("click", clicked);
  const [grip] = nodes();
  expect(fire(grip!, "mousedown", 100, 50).defaultPrevented).toBe(true);
  fire(grip!, "pointerdown", 100, 50);
  fire(grip!, "pointerup", 101, 50);
  fire(grip!, "click", 101, 50);
  expect(clicked).toHaveBeenCalledOnce();
  fire(grip!, "pointerdown", 100, 50);
  fire(grip!, "pointermove", 140, 50);
  fire(grip!, "pointerup", 140, 50);
  fire(grip!, "click", 140, 50);
  expect(clicked).toHaveBeenCalledOnce();
});

it("滚轮停在雪球上时，滚的是底下能滚的那一层", () => {
  const main = document.querySelector("main")!;
  const attempts: Element[] = [];
  Element.prototype.scrollBy = function (this: Element, options?: ScrollToOptions | number) {
    attempts.push(this);
    if (this === main && typeof options === "object") this.scrollTop += options.top ?? 0;
  };
  fireEvent.wheel(nodes()[0]!, { deltaY: 120 });
  expect(main.scrollTop).toBe(120);
  expect(attempts.at(-1)).toBe(main);
});
