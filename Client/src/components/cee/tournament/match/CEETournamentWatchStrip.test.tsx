import { render } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import type { CEETournamentView } from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentWatchStrip } from "./CEETournamentWatchStrip";

const { view, self } = tournamentScene("playoffs");
const noop = () => {};
function Strip({ shown, selectedId }: { shown: CEETournamentView; selectedId: string }) {
  return (
    <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(shown, self, noop)}>
      <CEETournamentWatchStrip selectedId={selectedId} onSelect={noop} />
    </CEETournamentScopeContext.Provider>
  );
}

/** 每一项按它在条上排第几给位置：jsdom 不排版，次序变了位置才跟着变。 */
function stubLayout() {
  const spies = [
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (
      this: HTMLElement
    ) {
      const options = [...document.querySelectorAll("button[aria-pressed]")];
      return options.indexOf(this) * 100;
    }),
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100),
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(50),
  ];
  onTestFinished(() => spies.forEach((spy) => spy.mockRestore()));
}

it("选的还是这一场，它在条上换了位置，高亮跟着过去", async () => {
  stubLayout();
  const [current] = view.matches.filter(({ status }) => status === "live");
  const upcoming = view.matches.find(({ status }) => status === "waiting")!;
  const { container, rerender } = render(<Strip shown={view} selectedId={upcoming.id} />);
  const highlight = () => container.querySelector<HTMLElement>("[data-indicator]")!;
  const place = () =>
    [...container.querySelectorAll("button[aria-pressed]")].findIndex(
      (option) => option.getAttribute("aria-pressed") === "true"
    ) * 100;
  const start = place();
  expect(start).toBeGreaterThan(0);
  await vi.waitFor(() => expect(highlight().style.transform).toContain(`${start}px`));

  // 正在打的那一场打完了，排到最后面去，选中的这一场顶到最前。
  const matches = view.matches.map((match) =>
    match.id === current!.id ? { ...match, status: "done" as const, live: null } : match
  );
  rerender(<Strip shown={{ ...view, matches }} selectedId={upcoming.id} />);
  expect(place()).toBe(0);
  await vi.waitFor(() => expect(highlight().style.transform).not.toContain(`${start}px`));
});

it("选中的那一场停在正中，两头的淡出盖不到它；打开时直接到位，换选才滑过去", () => {
  const calls: [string, ScrollIntoViewOptions][] = [];
  HTMLElement.prototype.scrollIntoView = function (options) {
    calls.push([this.textContent, options as ScrollIntoViewOptions]);
  };
  onTestFinished(() => void Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView"));
  const [first, second] = view.matches;
  const { container, rerender } = render(<Strip shown={view} selectedId={first!.id} />);
  const chosen = () => container.querySelector("[aria-pressed=true]")!.textContent;
  expect(calls).toEqual([
    [chosen(), expect.objectContaining({ inline: "center", behavior: "auto" })],
  ]);
  rerender(<Strip shown={view} selectedId={second!.id} />);
  expect(calls.at(-1)).toEqual([
    chosen(),
    expect.objectContaining({ inline: "center", behavior: "smooth" }),
  ]);
});
