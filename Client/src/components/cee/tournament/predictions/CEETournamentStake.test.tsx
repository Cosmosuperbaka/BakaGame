import { render, screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { CEETournamentStoryScope } from "@/stories/CEETournamentStoryScope";
import { panelScene, tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentStake } from "./CEETournamentStake";

it("展开到装得下时才滚到看得见的位置：展开途中量出来的位置不对", () => {
  let resized = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  let region = 0;
  const height = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.tagName === "FORM" ? 120 : region;
    });
  onTestFinished(() => {
    height.mockRestore();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });
  const { predictions, wallet } = panelScene("betting");
  const prediction = predictions.predictions.find(({ spec }) => spec.kind === "winner")!;
  render(
    <CEETournamentStoryScope scene={tournamentScene("playoffs")}>
      <CEETournamentStake
        prediction={prediction}
        option={prediction.options[0]!.id}
        name="青空文库"
        wallet={wallet!}
        held={0}
        onDone={() => {}}
      />
    </CEETournamentStoryScope>
  );
  region = 40;
  resized();
  expect(scroll).not.toHaveBeenCalled();
  region = 120;
  resized();
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(scroll.mock.contexts[0]).toBe(screen.getByRole("form", { name: "押「青空文库」" }));
});
