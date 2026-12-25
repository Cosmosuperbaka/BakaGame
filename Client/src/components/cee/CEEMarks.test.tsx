import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { CEEMarks } from "./CEEMarks";

const draw = (marks: string) =>
  render(
    <TooltipProvider>
      <CEEMarks name="小布丁" marks={marks} />
    </TooltipProvider>
  );

describe("CEEMarks", () => {
  it.each(["❌💡✔", "❌💡✔✌", "❌💡✔✌️", "❌💡✔👑"])("猜中只画一个勾：%s", (marks) => {
    draw(marks);
    const progress = screen.getByRole("img", { name: "小布丁 猜测进度：未命中、作品命中、猜中" });
    expect(progress.querySelectorAll("svg")).toHaveLength(3);
    expect(progress).toHaveTextContent("");
  });

  it("认不出的标记原样显示，不丢字符", () => {
    draw("✔🎯");
    expect(screen.getByRole("img")).toHaveTextContent("🎯");
  });
});
