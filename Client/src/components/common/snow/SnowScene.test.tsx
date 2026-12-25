import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubMatchMedia } from "@/test/MatchMedia";
import { ledgeGrowth } from "@/lib/motion/Snowfall";
import { SnowField, SnowLedge } from "./SnowScene";

const frames = new Map<number, FrameRequestCallback>();
let handle = 0;

beforeEach(() => {
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
    handle += 1;
    frames.set(handle, frame);
    return handle;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const gradient = { addColorStop: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    return {
      canvas: this,
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      setTransform: vi.fn(),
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
  const sweep = (container: HTMLElement, from: number, to: number, y: number) => {
    for (let x = from; x <= to; x += 20)
      fireEvent(
        container,
        new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y })
      );
  };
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
    sweep(container, 100, 300, 95);
    expect(outline(container)).toBe(before);
  });

  it("指针从雪上划过就扫掉，不用点；离得远的不受影响，之后自己积回来", () => {
    vi.useFakeTimers();
    stubMatchMedia(false);
    placeLedge();
    const { container } = render(<Host snowing />);
    const full = outline(container);
    // 在卡片中间移动，离上沿还远
    sweep(container, 100, 300, 200);
    expect(outline(container)).toBe(full);
    // 雪画在边线上方，指针在卡片外面也算
    sweep(container, 100, 300, 88);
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

  it("手指抹过也能扫掉，扫雪不拦截下面的点击", () => {
    stubMatchMedia(false);
    placeLedge();
    const { container, getByTestId } = render(<Host snowing />);
    const full = outline(container);
    const clicked = vi.fn();
    getByTestId("host").addEventListener("click", clicked);
    const touches = [{ clientX: 180, clientY: 104 }];
    expect(fireEvent.touchStart(getByTestId("host"), { touches })).toBe(true);
    expect(outline(container)).not.toBe(full);
    fireEvent.click(getByTestId("host"));
    expect(clicked).toHaveBeenCalledOnce();
  });
});
