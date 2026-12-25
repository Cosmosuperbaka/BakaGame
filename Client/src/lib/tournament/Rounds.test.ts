import { describe, expect, it } from "vitest";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { stageBracket } from "./Bracket";
import { currentRound, eliminationRegions, leagueRounds, swissColumns } from "./Rounds";

const stageOf = (moment: TournamentMoment, id: string) =>
  tournamentScene(moment).view.stages.find((stage) => stage.id === id)!;
const cellAt = (layout: ReturnType<typeof stageBracket>, id: string) =>
  layout.cells.find(({ node }) => node.id === id)!;

describe("淘汰树", () => {
  it("双败：后一场在前两场正中，总决赛夹在两区之间，同一列不重叠", () => {
    const layout = stageBracket(stageOf("playoffs", "p"));
    expect(layout.regions.map(({ title }) => title)).toEqual(["胜者组", "败者组"]);
    expect(layout.regions[1]!.rounds.map(({ title }) => title)).toEqual([
      "第 1 轮",
      "第 2 轮",
      "第 3 轮",
      "决赛",
    ]);
    const semi = cellAt(layout, "p-u2-0").row;
    expect(semi).toBe((cellAt(layout, "p-u1-0").row + cellAt(layout, "p-u1-1").row) / 2);
    const final = cellAt(layout, "p-f1-0");
    expect(final.column).toBe(layout.columns - 1);
    expect(final.row).toBeGreaterThan(cellAt(layout, "p-u3-0").row);
    expect(final.row).toBeLessThan(cellAt(layout, "p-l4-0").row);
    for (const cell of layout.cells)
      for (const other of layout.cells)
        if (cell !== other && cell.column === other.column)
          expect(Math.abs(cell.row - other.row)).toBeGreaterThanOrEqual(1);
  });

  it("只画胜者往后走的线", () => {
    const layout = stageBracket(stageOf("playoffs", "p"));
    const pairs = layout.links.map(({ from, to }) => `${from.node.id}>${to.node.id}`);
    expect(pairs).toContain("p-u1-0>p-u2-0");
    expect(pairs).not.toContain("p-u1-0>p-l1-0");
  });

  it("人数不是二的幂时轮空的不画，那一方直接出现在下一轮", () => {
    const stage = stageOf("league", "f");
    const layout = stageBracket(stage);
    expect(stage.nodes.some(({ status }) => status === "bye")).toBe(true);
    expect(layout.cells.every(({ node }) => node.status !== "bye")).toBe(true);
    expect(cellAt(layout, "f-u2-0").column).toBe(1);
  });

  it("只画后几轮时重新排紧：上下不留前几轮的空档，轮次名照旧", () => {
    const stage = stageOf("playoffs", "p");
    const whole = stageBracket(stage);
    const late = stageBracket(stage, 2);
    expect(late.cells.map(({ node }) => node.id)).toEqual(
      whole.cells.filter(({ column }) => column >= 2).map(({ node }) => node.id)
    );
    expect(cellAt(late, "p-u3-0")).toMatchObject({ column: 0, row: 0.5 });
    expect(late.rows).toBeLessThan(whole.rows / 2);
    expect(late.regions.map(({ title }) => title)).toEqual(["胜者组", "败者组"]);
    expect(late.regions[1]!.rounds.map(({ title }) => title)).toEqual(["第 3 轮", "决赛"]);
  });

  it("只剩总决赛时自己占一列，轮次名还在", () => {
    const stage = stageOf("playoffs", "p");
    const last = stageBracket(stage, stageBracket(stage).columns - 1);
    expect(last.cells).toHaveLength(1);
    expect(last.cells[0]).toMatchObject({ column: 0, row: 0.5 });
    expect(last).toMatchObject({ columns: 1, rows: 1 });
    expect(last.regions).toEqual([
      { title: null, top: 0, rounds: [expect.objectContaining({ column: 0, title: "总决赛" })] },
    ]);
  });

  it("季军赛放在决赛下面，不压到别的场次", () => {
    const layout = stageBracket(stageOf("major", "f"));
    const final = layout.cells.find(({ node }) => node.lane === "upper" && node.round === 3)!;
    const third = layout.cells.find(({ node }) => node.lane === "third")!;
    expect(third.column).toBe(final.column);
    expect(third.row - final.row).toBeGreaterThan(1);
    expect(layout.rows).toBeGreaterThanOrEqual(third.row + 0.5);
  });
});

describe("瑞士轮", () => {
  const columns = swissColumns(stageOf("major", "m"));

  it("一轮一列，按战绩从好到坏分格，没排出来的给预计场数", () => {
    expect(columns).toHaveLength(6);
    expect(columns[2]!.pools.map(({ record, nodes }) => [record.join("–"), nodes.length])).toEqual([
      ["2–0", 2],
      ["1–1", 4],
      ["0–2", 2],
    ]);
    expect(columns[4]!.pools).toMatchObject([{ record: [2, 2], nodes: [], planned: 3 }]);
    expect(columns[5]!.pools).toEqual([]);
  });

  it("打满胜场或负场的，写在他打完那一轮的下一列", () => {
    expect(columns[2]).toMatchObject({ advanced: null, eliminated: null });
    expect(columns[3]!.advanced).toMatchObject({ record: [3, 0] });
    expect(columns[3]!.advanced!.entrantIds).toHaveLength(2);
    expect(columns[3]!.eliminated!.entrantIds).toHaveLength(2);
    expect(columns[5]!.advanced).toMatchObject({ record: [3, 2], entrantIds: [] });
  });
});

describe("混战淘汰与循环赛", () => {
  it("混战双败：胜者组连着决赛，败者组另起一行", () => {
    const regions = eliminationRegions(stageOf("brawls", "x"));
    expect(regions.map(({ title, columns }) => [title, columns.map((c) => c.title)])).toEqual([
      ["胜者组", ["第 1 轮", "第 2 轮", "决赛", "总决赛"]],
      ["败者组", ["第 1 轮", "第 2 轮", "第 3 轮", "决赛"]],
    ]);
    expect(regions[0]!.columns[0]!.nodes).toHaveLength(4);
  });

  it("循环赛打开时停在还没打完的那一轮，全打完了从头看", () => {
    const rounds = leagueRounds(stageOf("league", "c"));
    expect(rounds.map(({ nodes }) => nodes.length)).toEqual([2, 2, 2]);
    expect(currentRound(rounds)).toBe(2);
    expect(currentRound(leagueRounds(stageOf("league", "a")))).toBeUndefined();
  });
});
