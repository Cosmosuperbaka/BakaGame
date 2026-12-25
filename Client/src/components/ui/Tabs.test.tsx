import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Tabs, TabsList, TabsTrigger } from "./Tabs";

it("鼠标点的标签不画聚焦框，焦点照样落在上面，接着能用键盘切换", async () => {
  render(
    <Tabs defaultValue="a">
      <TabsList>
        <TabsTrigger value="a">甲</TabsTrigger>
        <TabsTrigger value="b">乙</TabsTrigger>
      </TabsList>
    </Tabs>
  );
  const [first, second] = screen.getAllByRole("tab") as [HTMLElement, HTMLElement];
  const focus = vi.spyOn(second, "focus");
  fireEvent.mouseDown(second, { button: 0 });
  expect(focus.mock.calls[0]).toEqual([{ focusVisible: false }]);
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute("aria-selected", "true");
  await userEvent.keyboard("{ArrowLeft}");
  expect(first).toHaveFocus();
  expect(first).toHaveAttribute("aria-selected", "true");
});
