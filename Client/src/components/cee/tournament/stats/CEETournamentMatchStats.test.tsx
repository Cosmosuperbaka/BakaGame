import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { unpackCEETournamentLines } from "@bakagame/shared/values";
import { matchStatTeams } from "@/lib/tournament/Stats";
import { matchScene, rating11Stats } from "@/stories/fixtures/CEETournament";
import { CEETournamentMatchStats } from "./CEETournamentMatchStats";

type Stats = NonNullable<CEETournamentMatchView["stats"]>;
const show = (match: CEETournamentMatchView, stats: Stats = match.stats!) =>
  render(
    <CEETournamentMatchStats
      stats={stats}
      teams={matchStatTeams(match.entrants, match.result, match.board.rows)}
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

it("三队混战按正式名次分表，队内从高到低，替补归本场实际参赛队，最佳仍只评一次", () => {
  const match = matchScene("finished");
  const [original] = match.stats!.lines;
  const line = (member: string, team: string, rating: number): Stats["lines"][number] => [
    member,
    team,
    rating,
    ...original!.slice(3).map(Number),
  ];
  const lines = [
    line("甲一", "a", 0.6),
    line("乙一", "b", 1.2),
    line("丙一", "c", 1.7),
    line("替补", "a", 1.3),
    line("乙二", "b", 1.4),
    line("丙二", "c", 0.7),
  ];
  const teams = matchStatTeams(
    [
      { id: "a", name: "甲队" },
      { id: "b", name: "乙队" },
      { id: "c", name: "丙队" },
    ],
    { ranking: [["b"], ["a"], ["c"]] },
    [{ entrantId: "c", rank: 1 }]
  );
  render(
    <CEETournamentMatchStats
      stats={{ ...match.stats!, lines, games: [] }}
      teams={teams}
      nameOf={String}
      subNoteOf={(id) => (id === "替补" ? "代 甲二" : undefined)}
      finished
      exhibition={false}
    />
  );
  expect(screen.getAllByRole("table").map((table) => table.getAttribute("aria-label"))).toEqual([
    "乙队",
    "甲队",
    "丙队",
  ]);
  expect(ratings()).toEqual(["1.40", "1.20", "1.30", "0.60", "1.70", "0.70"]);
  expect(screen.getByRole("table", { name: "甲队" })).toHaveTextContent("替补代 甲二");
  expect(screen.getByText("最佳").closest("table")).toHaveAccessibleName("丙队");
});

it("进行中按记分板名次排队，并列保持席位顺序，单看一局也不会重排队伍", async () => {
  const match = matchScene("live");
  const [first, second] = match.entrants;
  const teams = matchStatTeams(match.entrants, null, match.board.rows);
  expect(teams.map(({ id }) => id)).toEqual([first!.id, second!.id]);
  show({
    ...match,
    board: {
      ...match.board,
      rows: match.board.rows.map((row, index) => ({ ...row, rank: 2 - index })),
    },
  });
  expect(screen.getAllByRole("table")[0]).toHaveAccessibleName(second!.name);
  await press("第 1 局");
  await expect
    .poll(() => screen.getAllByRole("table").map((table) => table.getAttribute("aria-label")))
    .toEqual([second!.name, first!.name]);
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
      teams={null}
      nameOf={() => undefined}
      finished
      exhibition={false}
    />
  );
  expect(screen.queryByRole("radiogroup")).toBeNull();
  await expect.poll(ratings).toHaveLength(single.stats!.lines.length);
  expect(screen.getByRole("table")).toHaveAccessibleName("选手");
  expect(ratings()).toEqual(["1.17", "1.14", "0.98", "0.72"]);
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

/** 转播凭容器上的这个属性认版本。 */
const version = () =>
  document.querySelector(".cee-match-stats")!.getAttribute("data-rating-version");
const headers = () =>
  within(screen.getAllByRole("table")[0]!)
    .getAllByRole("columnheader")
    .map(({ textContent }) => textContent);

it("新版数据标上版本、换成四项指数，单看一局也一样；1.00 说的是这一场", async () => {
  const match = matchScene("finished");
  const stats = rating11Stats(match.stats!);
  show(match, stats);
  expect(version()).toBe("Rating1.1");
  expect(headers()).toEqual(["选手", "猜中", "得分", "线索", "效率", "协作", "Rating1.1"]);
  // 转播也采集这一块：不在这里点出谁有范围冲突。
  expect(screen.queryByText(/冲突/)).toBeNull();
  expect(ratings()).toEqual(expected(match, stats.lines));
  expect(screen.getByText("Rating1.1 的 1.00 是这一场的平均水平。")).toBeInTheDocument();
  await press("第 2 局");
  await expect.poll(ratings).toEqual(expected(match, stats.games[1]!.lines));
  expect(version()).toBe("Rating1.1");
});

it("旧数据、没人作答和新旧混着的都不标版本，照旧版的列写", () => {
  const match = matchScene("finished");
  const old = match.stats!;
  const [first, ...rest] = rating11Stats(old).lines;
  for (const lines of [old.lines, [], [old.lines[0]!, ...rest], [first!, ...old.lines.slice(1)]]) {
    const { unmount } = show(match, { ...old, games: [], lines });
    expect(version()).toBeNull();
    expect(headers()).toEqual(["选手", "猜中", "摆动", "推进", "Rating"]);
    expect(screen.queryByText(/Rating1\.1/)).toBeNull();
    unmount();
  }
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
