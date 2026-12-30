import { readFileSync } from "node:fs";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubMatchMedia } from "@/test/MatchMedia";
import { ledgeGrowth } from "@/lib/motion/Snowfall";
import { SnowField, SnowLedge } from "./SnowScene";

const frames = new Map<number, FrameRequestCallback>();
const addColorStop = vi.fn<CanvasGradient["addColorStop"]>();
let handle = 0;

beforeEach(() => {
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
    handle += 1;
    frames.set(handle, frame);
    return handle;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  addColorStop.mockClear();
  const gradient = { addColorStop };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    return {
      canvas: this,
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      setTransform: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      createRadialGradient: () => gradient,
    } as unknown as RenderingContext;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("落雪", () => {
  it("切换明暗时雪花和雪球渐变只使用旧画布能解析的色标", async () => {
    stubMatchMedia(false);
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    const style = document.createElement("style");
    style.textContent = readFileSync("src/components/common/snow/Snow.css", "utf8");
    document.head.append(style);
    // jsdom 不为画布继承根上的自定义属性，直接读取同一份根样式。
    const computed = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((node) =>
      computed(node instanceof HTMLCanvasElement ? root : node)
    );
    const checkStops = () => {
      const colors = addColorStop.mock.calls.map(([, color]) => color);
      const current = computed(root);
      for (const name of ["--flake-core", "--flake-rim"]) {
        expect(colors).toContain(current.getPropertyValue(name).trim());
      }
      for (const color of colors) {
        expect(color).toMatch(
          /^(?:#(?:[\da-f]{3}|[\da-f]{6})|rgba?\(\d+, *\d+, *\d+(?:, *[\d.]+)?\))$/i
        );
      }
      return colors;
    };
    try {
      root.classList.remove("dark");
      const { unmount } = render(<SnowField density="home" />);
      const light = checkStops();
      addColorStop.mockClear();
      await act(async () => {
        root.classList.add("dark");
      });
      expect(checkStops()).not.toEqual(light);
      unmount();
    } finally {
      root.classList.toggle("dark", wasDark);
      style.remove();
    }
  });

  it("两张画布都对读屏隐藏；卸载后停掉循环、移走画布", () => {
    stubMatchMedia(false);
    const { container, unmount } = render(<SnowField density="home" />);
    const canvases = [...container.querySelectorAll("canvas")];
    expect(canvases).toHaveLength(2);
    for (const canvas of canvases) expect(canvas).toHaveAttribute("aria-hidden", "true");
    expect(frames.size).toBe(1);
    unmount();
    expect(frames.size).toBe(0);
    expect(document.querySelector("canvas")).toBeNull();
  });

  it("减弱动效时一片雪也不放；中途改了系统设置立即跟上", () => {
    const media = stubMatchMedia(true);
    const { container, rerender } = render(<SnowField density="home" />);
    expect(container.querySelector("canvas")).toBeNull();
    expect(frames.size).toBe(0);
    media.crossBreakpoint(false);
    rerender(<SnowField density="home" />);
    expect(container.querySelectorAll("canvas")).toHaveLength(2);
  });
});

describe("积雪", () => {
  const Host = ({ snowing }: { snowing: boolean }) => (
    <>
      {snowing ? <SnowField density="home" /> : null}
      <section data-testid="host">
        <SnowLedge kind="card" />
      </section>
    </>
  );

  /** 卡片上沿在视口的 y = 100 处，雪已经积满。 */
  const placeLedge = () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element
    ) {
      return this.matches(".snow-drift")
        ? new DOMRect(40, 100, 320, 1)
        : new DOMRect(40, 100, 320, 0);
    });
  };
  let at = 0;
  /** 依次移到这些位置，每两处之间隔 `gap` 毫秒。 */
  const glide = (
    container: Element,
    points: ReadonlyArray<readonly [number, number]>,
    gap: number
  ) => {
    for (const [clientX, clientY] of points) {
      at += gap;
      const event = new MouseEvent("pointermove", { bubbles: true, clientX, clientY });
      Object.defineProperties(event, { timeStamp: { value: at }, pointerId: { value: 1 } });
      fireEvent(container, event);
    }
  };
  /** 竖着从 `from` 划到 `to`。 */
  const sweep = (container: HTMLElement, x: number, from: number, to: number) =>
    glide(
      container,
      Array.from({ length: 9 }, (_, index) => [x, from + ((to - from) * index) / 8] as const),
      16
    );
  /** 横着从 `from` 划到 `to`，每一步都让落雪走一帧；`gap` 越小划得越快。 */
  const roll = (container: HTMLElement, y: number, from: number, to: number, gap = 32) => {
    for (let index = 0; index <= 16; index += 1) {
      glide(container, [[from + ((to - from) * index) / 16, y]], gap);
      frame();
    }
  };
  beforeEach(() => {
    at += 10_000;
  });
  let clock = 0;
  const frame = () =>
    act(() => {
      clock += 16;
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(clock);
    });
  const outline = (container: HTMLElement) =>
    container.querySelector(".snow-crest")!.getAttribute("d");

  it("减弱动效时积雪是静止的，划过也不掉", () => {
    stubMatchMedia(true);
    placeLedge();
    const { container } = render(<Host snowing />);
    const ledge = container.querySelector(".snow-ledge");
    expect(ledge).toHaveAttribute("aria-hidden", "true");
    expect(ledge).toHaveAttribute("data-still");
    const before = outline(container);
    sweep(container, 200, 60, 140);
    roll(container, 95, 100, 300);
    expect(outline(container)).toBe(before);
  });

  it("指针竖着划过就扫掉，不用点；离得远的不受影响，之后自己积回来", () => {
    vi.useFakeTimers();
    stubMatchMedia(false);
    placeLedge();
    const { container } = render(<Host snowing />);
    const full = outline(container);
    // 在卡片中间移动，离上沿还远
    sweep(container, 200, 180, 260);
    expect(outline(container)).toBe(full);
    sweep(container, 200, 40, 160);
    const swept = outline(container);
    expect(swept).not.toBe(full);
    act(() => {
      vi.advanceTimersByTime(ledgeGrowth.refill * 600);
    });
    expect(outline(container)).not.toBe(swept);
    act(() => {
      vi.advanceTimersByTime(ledgeGrowth.refill * 1000);
    });
    expect(outline(container)).toBe(full);
  });

  it("横着慢慢推滚起雪球，只铲掉滚过的一段；还没划到的地方原样不动", () => {
    stubMatchMedia(false);
    placeLedge();
    const { container } = render(<Host snowing />);
    const full = outline(container)!;
    roll(container, 92, 60, 200);
    const rolled = outline(container)!;
    expect(rolled).not.toBe(full);
    // 描边从滚过的一段断开，右边剩下的一截和原来一样
    expect(rolled.match(/M/g)!.length).toBeGreaterThanOrEqual(1);
    expect(rolled.slice(-80)).toBe(full.slice(-80));
    // 指针停下之后不再继续铲
    for (let index = 0; index < 40; index += 1) frame();
    const rested = outline(container);
    for (let index = 0; index < 5; index += 1) frame();
    expect(outline(container)).toBe(rested);
  });

  it("横着一把扫过去是扫雪：划过的一段都没了，不起雪球", () => {
    stubMatchMedia(false);
    placeLedge();
    const { container } = render(<Host snowing />);
    const full = outline(container)!;
    roll(container, 92, 60, 340, 8);
    const swept = outline(container)!;
    expect(swept.length).toBeLessThan(full.length / 2);
    for (let index = 0; index < 10; index += 1) frame();
    expect(container.querySelector(".snow-grip")).toBeNull();
  });

  it("雪球能抓起来：拿在手里时划过积雪不扫也不滚，松手落回来", () => {
    stubMatchMedia(false);
    placeLedge();
    HTMLElement.prototype.setPointerCapture = vi.fn();
    const { container } = render(<Host snowing />);
    roll(container, 92, 60, 240);
    for (let index = 0; index < 60; index += 1) frame();
    const grip = container.querySelector<HTMLElement>(".snow-grip")!;
    expect(grip.closest("[aria-hidden]")).not.toBeNull();
    const rested = grip.style.transform;
    const press = (type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0 });
      Object.defineProperty(event, "pointerId", { value: 1 });
      fireEvent(grip, event);
    };
    press("pointerdown", 230, 90);
    glide(grip, [[230, 80]], 16);
    frame();
    const before = outline(container);
    glide(
      grip,
      [
        [230, 60],
        [230, 110],
        [250, 95],
        [260, 40],
      ],
      16
    );
    for (let index = 0; index < 10; index += 1) frame();
    expect(outline(container)).toBe(before);
    expect(grip.style.transform).not.toBe(rested);
    press("pointerup", 260, 40);
    for (let index = 0; index < 60; index += 1) frame();
    // 落回边线上：把手的下沿正好在 y = 100
    const top = Number(/, (.+)px\)/.exec(grip.style.transform)![1]);
    expect(Math.abs(top + parseFloat(grip.style.height) - 100)).toBeLessThan(1.5);
    expect(container.querySelectorAll(".snow-grip")).toHaveLength(1);
  });

  it("手指抹过也能扫掉，扫雪不拦截下面的点击", () => {
    stubMatchMedia(false);
    placeLedge();
    const { container, getByTestId } = render(<Host snowing />);
    const full = outline(container);
    const clicked = vi.fn();
    getByTestId("host").addEventListener("click", clicked);
    const touches = (clientY: number) => ({ touches: [{ clientX: 180, clientY }] });
    expect(fireEvent.touchStart(getByTestId("host"), touches(120))).toBe(true);
    // 点一下不算，抹开才扫
    expect(outline(container)).toBe(full);
    expect(fireEvent.touchMove(getByTestId("host"), touches(90))).toBe(true);
    expect(outline(container)).not.toBe(full);
    fireEvent.click(getByTestId("host"));
    expect(clicked).toHaveBeenCalledOnce();
  });
});
