import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubMatchMedia } from "@/test/MatchMedia";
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

  it("减弱动效时积雪是静止的，点了也不抖", () => {
    stubMatchMedia(true);
    const { container, getByTestId } = render(<Host snowing />);
    const ledge = container.querySelector(".snow-ledge");
    expect(ledge).toHaveAttribute("aria-hidden", "true");
    expect(ledge).toHaveAttribute("data-still");
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 600_000);
    fireEvent.click(getByTestId("host"), { detail: 1, clientX: 100 });
    expect(container.querySelector(".snow-patch")).toBeNull();
  });

  it("点到父元素时抖落一块并慢慢填平，连点有上限，点击本身照常送达", () => {
    stubMatchMedia(false);
    const { container, getByTestId } = render(<Host snowing />);
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 600_000);
    const clicked = vi.fn();
    const host = getByTestId("host");
    host.addEventListener("click", clicked);
    for (let index = 0; index < 6; index += 1)
      fireEvent.click(host, { detail: 1, clientX: 60 + index * 30 });
    expect(clicked).toHaveBeenCalledTimes(6);
    const patches = container.querySelectorAll(".snow-patch");
    expect(patches).toHaveLength(3);
    // jsdom 只认带前缀的动画样式，React 因此挂的是带前缀的结束事件
    fireEvent(patches[0]!, new Event("webkitAnimationEnd", { bubbles: true }));
    expect(container.querySelectorAll(".snow-patch")).toHaveLength(2);
  });
});
