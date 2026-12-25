import { describe, expect, it } from "vitest";
import { planCEETournament } from "@bakagame/shared/values";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { layoutChart, type ChartStage } from "./Chart";

const METRICS = {
  cardWidth: 200,
  heightOf: () => 100,
  columnGap: 80,
  lead: 30,
  rowGap: 20,
  laneHeight: 20,
  portGap: 24,
};
const seeds = (id: string): ChartStage => ({
  id,
  entries: [{ kind: "seeds", count: 8, entrantIds: [] }],
});
const from = (id: string, ...sources: string[]): ChartStage => ({
  id,
  entries: sources.map((stageId) => ({ kind: "ranks", stageId, ranks: [1, 2] })),
});
/** 层数按连线推：没有来源的在第 0 层。 */
function layout(stages: ChartStage[], heights: Record<string, number> = {}) {
  const layers = new Map<string, number>();
  const layerOf = (id: string): number => {
    const known = layers.get(id);
    if (known !== undefined) return known;
    const above = stages
      .find((stage) => stage.id === id)!
      .entries.flatMap((entry) => (entry.kind === "ranks" ? [layerOf(entry.stageId)] : []));
    layers.set(id, Math.max(-1, ...above) + 1);
    return layers.get(id)!;
  };
  return layoutChart(stages, layerOf, { ...METRICS, heightOf: (id) => heights[id] ?? 100 });
}
const at = (chart: ReturnType<typeof layout>, id: string) =>
  chart.cards.find(({ stageId }) => stageId === id)!;
const center = (chart: ReturnType<typeof layout>, id: string) => {
  const { y, height } = at(chart, id);
  return y + height / 2;
};

describe("赛制图的排布", () => {
  it("同级的上下排开，下一级对着它们的正中", () => {
    const chart = layout([seeds("a"), seeds("b"), seeds("c"), from("p", "a", "b", "c")]);
    expect(["a", "b", "c"].map((id) => at(chart, id).y)).toEqual([0, 120, 240]);
    expect(at(chart, "p")).toMatchObject({ column: 1, x: 280, y: 120 });
    expect(chart).toMatchObject({ width: 480, height: 340 });
  });

  it("一个阶段分给好几个同级阶段时，它对着那几个的正中", () => {
    const chart = layout([seeds("d"), from("a", "d"), from("b", "d"), from("c", "d")]);
    expect(center(chart, "d")).toBe(center(chart, "b"));
    // 三条线从上到下依次接到三个小组，不交叉。
    const exits = chart.links.map(({ label }) => label.y);
    expect(exits).toEqual([...exits].sort((left, right) => left - right));
    expect(new Set(exits).size).toBe(3);
  });

  it("互不相连的赛程上下分开，不混在同一段高度里", () => {
    const chart = layout([seeds("a"), seeds("x"), from("b", "a"), from("c", "a"), from("y", "x")]);
    const bottom = Math.max(...["a", "b", "c"].map((id) => at(chart, id).y + 100));
    expect(at(chart, "x").y).toBeGreaterThan(bottom);
    expect(at(chart, "y").y).toBeGreaterThan(bottom);
  });

  it("跨过一列的连线自己占一条道，不从中间那张卡片上压过去", () => {
    // a 的前两名直接进 f，其余先打 q。
    const chart = layout([seeds("a"), from("q", "a"), from("f", "a", "q")]);
    const direct = chart.links.find(({ key }) => key === "f:0")!;
    const lane = Number(/ (-?[\d.]+)H/.exec(direct.path.slice(direct.path.indexOf("C")))![1]);
    const { y, height } = at(chart, "q");
    expect(lane < y || lane > y + height).toBe(true);
  });

  it("卡片高矮不一时也不重叠", () => {
    const chart = layout([seeds("a"), seeds("b"), from("p", "a", "b")], { a: 180 });
    expect(at(chart, "b").y).toBe(200);
  });

  it.each<TournamentMoment>(["playoffs", "major", "league", "brawls"])(
    "%s 的赛制图：同一列互不重叠，连线都从左往右",
    (moment) => {
      const { stages } = tournamentScene(moment).view;
      const plan = planCEETournament(stages);
      const chart = layoutChart(stages, (id) => plan.stages.get(id)!.layer, METRICS);
      expect(chart.cards).toHaveLength(stages.length);
      for (const card of chart.cards)
        for (const other of chart.cards)
          if (card !== other && card.column === other.column)
            expect(Math.abs(card.y - other.y)).toBeGreaterThanOrEqual(120);
      for (const { from: source, to } of chart.links)
        expect(at(chart, source).x).toBeLessThan(at(chart, to).x);
    }
  );
});
