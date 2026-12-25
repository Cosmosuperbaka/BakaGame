import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";
import { CEETournamentTable } from "./CEETournamentTable";

function Table({ moment, stageId }: { moment: TournamentMoment; stageId: string }) {
  const { view, self } = tournamentScene(moment);
  return (
    <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(view, self, () => {})}>
      <CEETournamentTable stage={view.stages.find(({ id }) => id === stageId)!} />
    </CEETournamentScopeContext.Provider>
  );
}
/** 每一方的名次与去向。 */
function rows(moment: TournamentMoment, stageId: string) {
  const { unmount } = render(<Table moment={moment} stageId={stageId} />);
  const read = screen
    .getAllByRole("row")
    .filter((row) => within(row).queryByRole("rowheader"))
    .map((row) => {
      const cells = within(row).getAllByRole("cell");
      return [cells[0]!.textContent, cells.at(-1)!.textContent];
    });
  unmount();
  return read;
}

it("一场都没打完时没有名次也没有去向，不画出线线，前几名进哪里写在表下面", () => {
  expect(new Set(rows("drawn", "a").map(String))).toEqual(new Set(["–,"]));
  render(<Table moment="drawn" stageId="a" />);
  const note = screen.getByText(/^(第 1 名|前 \d+ 名)进「.+」$/);
  expect(screen.getByRole("table")).not.toContainElement(note);
});

it("还会变的写暂列，全部打完才都有着落", () => {
  const running = rows("league", "c");
  expect(running.map(([rank]) => rank)).toEqual(["1", "2", "3", "4"]);
  expect(running.some(([, goal]) => goal === "暂列")).toBe(true);
  const finished = rows("league", "a").map(([, goal]) => goal);
  expect(finished).not.toContain("暂列");
  expect(finished).toContain("止步");
});

it("出线线写成一句话，表下说明同分怎么排", () => {
  render(<Table moment="league" stageId="c" />);
  const line = screen.getByText(/^(第 1 名|前 \d+ 名)进「.+」$/);
  expect(screen.getByRole("table")).toContainElement(line);
  expect(screen.getByText(/^同分时依次比/)).toBeVisible();
});
