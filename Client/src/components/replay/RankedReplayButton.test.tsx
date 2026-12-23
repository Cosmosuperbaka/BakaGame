import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ORPCError } from "@orpc/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RankedReplay } from "@bakagame/shared";
import { rankedReplay } from "@/stories/fixtures/Replay";
import { useCEEStore } from "@/stores/UseCEEStore";
import { stubMatchMedia } from "@/test/MatchMedia";
import { RankedReplayButton } from "./RankedReplayButton";

const showToast = vi.fn();
const original = useCEEStore.getState().showToast;
const mount = (read: () => Promise<RankedReplay>) =>
  render(
    <RankedReplayButton read={read} variant="outline">
      看整场回放
    </RankedReplayButton>
  );
const button = () => screen.getByRole("button", { name: "看整场回放" });

beforeEach(() => {
  stubMatchMedia(true);
  showToast.mockReset();
  useCEEStore.setState({ showToast });
});
afterEach(() => {
  useCEEStore.setState({ showToast: original });
  vi.unstubAllGlobals();
});

it("从第一局开场，合上后焦点回到按钮", async () => {
  mount(async () => rankedReplay());
  fireEvent.click(button());
  expect(await screen.findByRole("dialog", { name: "排位赛回放" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "选择局" })).toHaveTextContent("第 1 局");
  fireEvent.click(screen.getByRole("button", { name: "退出回放" }));
  await waitFor(() => expect(button()).toHaveFocus());
});

it("一局都没打完时说明原因，不开空的放映", async () => {
  mount(async () => ({ ...rankedReplay(), games: [] }));
  fireEvent.click(button());
  await waitFor(() =>
    expect(showToast).toHaveBeenCalledWith("这场没有打完一局，没有可看的回放", "error")
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("没读出来时按钮恢复可点", async () => {
  mount(() => Promise.reject(new ORPCError("NOT_FOUND", { status: 404 })));
  fireEvent.click(button());
  await waitFor(() => expect(showToast).toHaveBeenCalled());
  expect(button()).toBeEnabled();
});
