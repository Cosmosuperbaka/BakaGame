import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useScrollMemory } from "./UseScrollMemory";

function Pages({ page }: { page: string }) {
  const ref = useScrollMemory<HTMLDivElement>(page);
  return (
    <div ref={ref} role="region" aria-label="滚动区">
      {page}
    </div>
  );
}

const scrollTo = (top: number) => {
  const scroller = screen.getByRole("region");
  scroller.scrollTop = top;
  fireEvent.scroll(scroller);
};

describe("各页各记滚动位置", () => {
  it("第一次打开从头看起，切回来停在原处", () => {
    const { rerender } = render(<Pages page="甲" />);
    scrollTo(480);
    rerender(<Pages page="乙" />);
    expect(screen.getByRole("region").scrollTop).toBe(0);
    scrollTo(120);
    rerender(<Pages page="甲" />);
    expect(screen.getByRole("region").scrollTop).toBe(480);
    rerender(<Pages page="乙" />);
    expect(screen.getByRole("region").scrollTop).toBe(120);
  });

  it("切页之后才到的滚动事件记在当前页名下，不改写上一页", () => {
    const { rerender } = render(<Pages page="甲" />);
    scrollTo(480);
    rerender(<Pages page="乙" />);
    // 换上更短的内容时浏览器会把位置压回去，并在之后补发一次滚动事件。
    fireEvent.scroll(screen.getByRole("region"));
    rerender(<Pages page="甲" />);
    expect(screen.getByRole("region").scrollTop).toBe(480);
  });
});
