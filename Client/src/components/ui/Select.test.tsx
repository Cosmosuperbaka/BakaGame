import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "./Dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./Select";

describe("下拉收起后的焦点", () => {
  it("在弹窗里选完，焦点回到触发框而不是停在弹窗上", async () => {
    const user = userEvent.setup();
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>设置</DialogTitle>
          <Select defaultValue="a">
            <SelectTrigger aria-label="猜什么">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="a">胜负</SelectItem>
              <SelectItem value="b">比分</SelectItem>
            </SelectContent>
          </Select>
        </DialogContent>
      </Dialog>
    );
    const trigger = screen.getByRole("combobox", { name: "猜什么" });
    trigger.focus();
    await user.keyboard("{Enter}");
    await screen.findByRole("option", { name: "比分" });
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
    expect(trigger).toHaveTextContent("比分");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
