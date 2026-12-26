import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { unpackCEETournamentLines } from "@bakagame/shared/values";
import { matchScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentMatchStats } from "./CEETournamentMatchStats";

type Stats = NonNullable<CEETournamentMatchView["stats"]>;
const show = (match: CEETournamentMatchView, stats: Stats = match.stats!) =>
  render(
    <CEETournamentMatchStats
      stats={stats}
      sides={match.entrants}
      nameOf={(id) => match.seats.find((seat) => seat.id === id)?.label}
      finished={match.result !== null}
      exhibition={match.exhibition}
    />
  );
const press = (name: string) => userEvent.click(screen.getByRole("radio", { name }));
/** 表里每个人的名字与 Rating，按写出来的次序。 */
const ratings = () =>
  screen
    .getAllByRole("rowheader")
    .map((name) => within(name.closest("tr")!).getAllByRole("cell").at(-1)!.textContent);
const expected = (match: CEETournamentMatchView, lines: Stats["lines"]) =>
  match.entrants.flatMap(({ id }) =>
    unpackCEETournamentLines(lines)
      .filter(({ entrantId }) => entrantId === id)
      .map(({ rating }) => rating)
      .sort((left, right) => right - left)
      .map((rating) => rating.toFixed(2))
  );

it("整场没作答的一方写明，不留一张空表", () => {
  const match = matchScene("finished");
  const [left, right] = match.entrants;
  const lines = match.stats!.lines.filter(([, entrantId]) => entrantId !== right!.id);
  show(match, { ...match.stats!, lines });
  expect(screen.getByRole("table", { name: right!.name })).toHaveTextContent("整场没有作答");
  expect(screen.getByRole("table", { name: left!.name })).not.toHaveTextContent("没有作答");
});

it("打了三局的可以单看一局，数字与最佳都换成那一局的，再回到全场", async () => {
  const match = matchScene("finished");
  const { lines, games } = match.stats!;
  show(match);
  const picks = screen.getByRole("radiogroup", { name: "看哪一局" });
  expect(picks).toHaveTextContent(/^全场第 1 局第 2 局第 3 局$/);
  expect(ratings()).toEqual(expected(match, lines));
  await press("第 2 局");
  expect(screen.getByRole("radio", { name: "第 2 局" })).toBeChecked();
  await expect.poll(ratings).toEqual(expected(match, games[1]!.lines));
  expect(screen.getAllByText("最佳")).toHaveLength(1);
  await press("全场");
  await expect.poll(ratings).toEqual(expected(match, lines));
});

it("只打一局的不摆选择；换到没有那一局的对局，回到全场", async () => {
  const match = matchScene("finished");
  const { rerender } = show(match);
  await press("第 3 局");
  const single = matchScene("brawlFinished");
  rerender(
    <CEETournamentMatchStats
      stats={single.stats!}
      sides={single.entrants}
      nameOf={() => undefined}
      finished
      exhibition={false}
    />
  );
  expect(screen.queryByRole("radiogroup")).toBeNull();
  await expect.poll(ratings).toHaveLength(single.stats!.lines.length);
  expect(screen.getAllByText("已离开").length).toBeGreaterThan(0);
});

it("还在打的一局写「还没有作答」，前面打完的一局写「这一局没有作答」", async () => {
  const match = matchScene("live");
  const [first, second] = match.stats!.games;
  const absent = match.entrants[1]!;
  const without = (lines: Stats["lines"]) => lines.filter(([, id]) => id !== absent.id);
  show(match, {
    ...match.stats!,
    games: [
      { ...first!, lines: without(first!.lines) },
      { ...second!, lines: without(second!.lines) },
    ],
  });
  const board = () => screen.getByRole("table", { name: absent.name });
  await press("第 1 局");
  await expect.poll(() => board().textContent).toContain("这一局没有作答");
  await press("第 2 局");
  await expect.poll(() => board().textContent).toContain("还没有作答");
});

it("两人的数字全都一样时，谁都不标最佳", () => {
  const match = matchScene("finished");
  const [first, second] = match.stats!.lines;
  const twin = first!.map((value, index) => (index < 2 ? second![index] : value)) as typeof first;
  show(match, { ...match.stats!, games: [], lines: [first!, twin!] });
  expect(ratings()[0]).toBe(ratings()[1]);
  expect(screen.queryByText("最佳")).toBeNull();
});

it("Rating 打得好的绿、不好的红、平平的灰，摆动按正负，其余数字不上色", () => {
  const match = matchScene("finished");
  const [strong, even, ...rest] = match.stats!.lines;
  const rated = (line: Stats["lines"][number], rating: number) =>
    line.map((value, index) => (index === 2 ? rating : value)) as typeof line;
  show(match, {
    ...match.stats!,
    games: [],
    lines: [rated(strong!, 1.05), rated(even!, 1), ...rest.map((line) => rated(line, 0.95))],
  });
  expect(screen.getByText("1.05")).toHaveClass("text-success");
  expect(screen.getByText("1.00", { selector: "td *" })).toHaveClass("text-muted-foreground");
  for (const poor of screen.getAllByText("0.95")) expect(poor).toHaveClass("text-destructive");
  const colored = [...document.querySelectorAll("td [class*=text-]")];
  expect(colored).toHaveLength(match.stats!.lines.length * 2);
});
