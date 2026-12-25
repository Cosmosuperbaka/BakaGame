import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useActiveTabIntoView, useScrollFade } from "./UseScrollFade";

function Scroller({ axis }: { axis: "x" | "y" }) {
  const [, ref] = useScrollFade<HTMLDivElement>(axis);
  return (
    <div ref={ref} data-testid="scroller">
      <p>内容</p>
    </div>
  );
}

/** jsdom 不排版：手动给出滚动区的内容长度与视口长度。 */
function sized(node: HTMLElement, content: number, viewport: number) {
  for (const [name, value] of [
    ["scrollHeight", content],
    ["clientHeight", viewport],
    ["scrollWidth", content],
    ["clientWidth", viewport],
  ] as const) {
    Object.defineProperty(node, name, { configurable: true, value });
  }
}

const start = (node: HTMLElement) => node.style.getPropertyValue("--scroll-fade-start");
const end = (node: HTMLElement) => node.style.getPropertyValue("--scroll-fade-end");

describe("useScrollFade", () => {
  it("停在顶端且下方还有内容：只收起顶端的淡出", () => {
    render(<Scroller axis="y" />);
    const node = screen.getByTestId("scroller");
    sized(node, 900, 300);
    fireEvent.scroll(node);
    expect(start(node)).toBe("0px");
    expect(end(node)).toBe("");
  });

  it("滚到中段两头都淡出，滚到底收起底端", () => {
    render(<Scroller axis="y" />);
    const node = screen.getByTestId("scroller");
    sized(node, 900, 300);
    node.scrollTop = 200;
    fireEvent.scroll(node);
    expect([start(node), end(node)]).toEqual(["", ""]);
    node.scrollTop = 600;
    fireEvent.scroll(node);
    expect([start(node), end(node)]).toEqual(["", "0px"]);
  });

  it("放得下时两头都不淡出；横向按左右算", () => {
    render(<Scroller axis="x" />);
    const node = screen.getByTestId("scroller");
    sized(node, 300, 300);
    fireEvent.scroll(node);
    expect([start(node), end(node)]).toEqual(["0px", "0px"]);
    sized(node, 500, 300);
    node.scrollLeft = 200;
    fireEvent.scroll(node);
    expect([start(node), end(node)]).toEqual(["", "0px"]);
  });
});

function TabStrip() {
  const ref = useRef<HTMLDivElement>(null);
  useActiveTabIntoView(ref, "b");
  return (
    <div ref={ref} data-testid="strip">
      <div role="tablist">
        <button role="tab" data-state="inactive">
          甲
        </button>
        <button role="tab" data-state="active">
          乙
        </button>
      </div>
    </div>
  );
}

describe("useActiveTabIntoView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("标签后来变宽、把当前标签挤出去时再挪一次；没挤出去就不动", () => {
    let resized = () => {};
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(node: Element) {
          observed.push(node);
        }
        disconnect() {}
      }
    );
    let right = 330;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      return (
        this.dataset.testid === "strip" ? { left: 0, right: 340 } : { left: right - 60, right }
      ) as DOMRect;
    });
    render(<TabStrip />);
    const strip = screen.getByTestId("strip");
    expect(strip.scrollLeft).toBe(0);
    expect(observed).toContain(screen.getByRole("tablist"));

    right = 335;
    resized();
    expect(strip.scrollLeft).toBe(0);

    right = 375;
    resized();
    // 375 - 340 再加 32 的余量。
    expect(strip.scrollLeft).toBe(67);

    // 自己滑到别处去看，标签条再变宽也不把人拽回来。
    fireEvent.scroll(strip);
    right = 380;
    resized();
    expect(strip.scrollLeft).toBe(67);

    // 滑回来看得见当前标签了，再被挤出去就照旧挪。
    right = 300;
    fireEvent.scroll(strip);
    right = 350;
    resized();
    expect(strip.scrollLeft).toBe(109);
  });
});
