import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useActiveTabIntoView, useOpenAtCurrent, useScrollFade } from "./UseScrollFade";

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

  it("只剩几像素没滚到时，淡出也只有几像素", () => {
    render(<Scroller axis="y" />);
    const node = screen.getByTestId("scroller");
    sized(node, 303, 300);
    fireEvent.scroll(node);
    expect([start(node), end(node)]).toEqual(["0px", "min(var(--scroll-fade-size, 0.75rem), 3px)"]);
  });

  it("横向的起头不写宽度：钉住首列的表格靠类把它收成 0", () => {
    render(<Scroller axis="x" />);
    const node = screen.getByTestId("scroller");
    sized(node, 900, 300);
    node.scrollLeft = 20;
    fireEvent.scroll(node);
    expect(start(node)).toBe("");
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

describe("useOpenAtCurrent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 五列、每列宽 200；第 `current` 列正在打。 */
  function Columns({ current, lead }: { current: number | null; lead?: number }) {
    const [scrollerRef, ref] = useScrollFade<HTMLDivElement>("x");
    useOpenAtCurrent(scrollerRef, lead);
    return (
      <div ref={ref} data-testid="scroller">
        {[0, 1, 2, 3, 4].map((index) => (
          <p
            key={index}
            data-left={index * 200}
            data-current={index === current ? "" : undefined}
          />
        ))}
      </div>
    );
  }
  /** jsdom 不排版：按写在元素上的左缘与当前滚动量给出位置。 */
  function laidOut(viewport: number) {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      const { left } = this.dataset;
      if (left === undefined) return new DOMRect(0, 0, viewport, 100);
      return new DOMRect(Number(left) - this.parentElement!.scrollLeft, 0, 200, 100);
    });
  }

  it("打开时停到正在打的一列，左边整列露出前一列；窄屏放不下两列时只保证这一列完整", () => {
    const openedAt = (viewport: number, current: number, lead?: number) => {
      laidOut(viewport);
      const { unmount } = render(<Columns current={current} lead={lead} />);
      const { scrollLeft } = screen.getByTestId("scroller");
      unmount();
      vi.restoreAllMocks();
      return scrollLeft;
    };
    expect(openedAt(600, 3)).toBe(2 * 200 - 32);
    expect(openedAt(400, 3)).toBe(3 * 200 - 32);
    expect(openedAt(210, 3)).toBe(3 * 200 - 10);
    expect(openedAt(600, 0)).toBe(-32);
    // 淡出收短了的，让出的也少，同样的宽就放得下两列。
    expect(openedAt(410, 3, 8)).toBe(2 * 200 - 8);
  });

  it("只停一次：看着别处时进到下一轮，画面不动；都打完的从头看", () => {
    laidOut(600);
    const { rerender } = render(<Columns current={3} />);
    const scroller = screen.getByTestId("scroller");
    scroller.scrollLeft = 0;
    rerender(<Columns current={4} />);
    expect(scroller.scrollLeft).toBe(0);
    render(<Columns current={null} />);
    expect(screen.getAllByTestId("scroller")[1]!.scrollLeft).toBe(0);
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

function SegmentStrip() {
  const ref = useRef<HTMLDivElement>(null);
  useActiveTabIntoView(ref, "b");
  return (
    <div ref={ref} data-testid="strip">
      <SegmentedControl
        aria-label="看哪些"
        value="b"
        options={[
          { value: "a", label: "甲" },
          { value: "b", label: "乙" },
        ]}
        onValueChange={() => {}}
      />
    </div>
  );
}

describe("useActiveTabIntoView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("分段控件选中的那一段在外面时，也挪进来", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      return (
        this.dataset.testid === "strip" ? { left: 0, right: 340 } : { left: 320, right: 400 }
      ) as DOMRect;
    });
    render(<SegmentStrip />);
    expect(screen.getByTestId("strip").scrollLeft).toBe(92);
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
