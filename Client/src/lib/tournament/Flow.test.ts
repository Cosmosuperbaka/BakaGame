import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import {
  flowIntakeSummary,
  flowStageEstimate,
  flowTrack,
  flowWaitingEntrants,
  layoutFlow,
} from "./Flow";

describe("flowTrack", () => {
  it("只返回当前阶段所在的连通赛程，按 layer 从左到右排列", () => {
    const { view } = tournamentScene("playoffs");
    expect(flowTrack(view.stages, "p").map(({ id }) => id)).toEqual(["a", "b", "p"]);
    expect(flowTrack(view.stages, "s").map(({ id }) => id)).toEqual(["s"]);
    expect(flowTrack(view.stages, "missing")).toEqual([]);
  });

  it("五阶段赛事返回全部五个阶段并保持层序", () => {
    const { view } = tournamentScene("unplaced");
    expect(flowTrack(view.stages, "o").map(({ id }) => id)).toEqual(["o", "w", "l", "t", "f"]);
  });
});

describe("flowWaitingEntrants 与 flowIntakeSummary", () => {
  it("首轮打完后，第二阶段·0-1 尚未排进场次的 6 支队伍会出现在待排列表", () => {
    const { view } = tournamentScene("placed");
    const losers = view.stages.find(({ id }) => id === "l")!;
    const waiting = flowWaitingEntrants(losers);
    expect(waiting).toHaveLength(6);
    expect(new Set(waiting)).toEqual(new Set(losers.seats.map((seat) => seat.entrantId)));
  });

  it("未开打时多场阶段返回上游来源摘要，单场阶段不重复返回", () => {
    const { view } = tournamentScene("unplaced");
    const losers = view.stages.find(({ id }) => id === "l")!;
    const middle = view.stages.find(({ id }) => id === "t")!;
    const finalStage = view.stages.find(({ id }) => id === "f")!;
    expect(flowIntakeSummary(losers, view.stages)).toEqual(["第一阶段第 4–9 名"]);
    expect(flowIntakeSummary(middle, view.stages)).toEqual([
      "第二阶段·胜者组第 2–3 名",
      "第二阶段·0-1 前 3 名",
    ]);
    expect(flowIntakeSummary(finalStage, view.stages)).toEqual([]);
  });
});

describe("layoutFlow", () => {
  const baseMetrics = (stages: ReturnType<typeof tournamentScene>["view"]["stages"]) => ({
    sizeOf: (id: string) => flowStageEstimate(stages.find((stage) => stage.id === id)!),
    columnGap: 7.5,
    lead: 4.5,
    rowGap: 2,
    laneHeight: 1.5,
    portGap: 2.25,
  });

  it("五阶段跨列连线（胜者组 → 决赛）不会压过中间列阶段卡片", () => {
    const { view } = tournamentScene("unplaced");
    const track = flowTrack(view.stages, "o");
    const layout = layoutFlow(track, baseMetrics(track));
    expect(layout.stages).toHaveLength(5);
    expect(layout.links).toHaveLength(6);

    const byId = new Map(layout.stages.map((box) => [box.stageId, box]));
    expect(byId.get("o")!.x).toBeLessThan(byId.get("w")!.x);
    expect(byId.get("w")!.x).toBeLessThan(byId.get("t")!.x);
    expect(byId.get("t")!.x).toBeLessThan(byId.get("f")!.x);

    // 同列两阶段不重叠。
    const w = byId.get("w")!;
    const l = byId.get("l")!;
    const overlap = w.y < l.y + l.height && l.y < w.y + w.height;
    expect(overlap).toBe(false);

    // w → f 跨过 t 所在列，应该包含中间水平通道 H... 且带 10 分。
    const direct = layout.links.find((link) => link.from === "w" && link.to === "f")!;
    expect(direct.ranks).toEqual([1]);
    expect(direct.headStart).toBe(10);
    expect(direct.passed).toBe(false);
    expect(direct.path.match(/H/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("第一阶段打完后，流出连线标记 passed 且携带晋级队伍 ID", () => {
    const { view } = tournamentScene("placed");
    const track = flowTrack(view.stages, "o");
    const layout = layoutFlow(track, baseMetrics(track));
    const toWinners = layout.links.find((link) => link.from === "o" && link.to === "w")!;
    const toLosers = layout.links.find((link) => link.from === "o" && link.to === "l")!;
    expect(toWinners.passed).toBe(true);
    expect(toWinners.entrantIds).toHaveLength(3);
    expect(toLosers.passed).toBe(true);
    expect(toLosers.entrantIds).toHaveLength(6);
  });

  it("分组阶段的连线隐藏名次标签", () => {
    const { view } = tournamentScene("league");
    const track = flowTrack(view.stages, "d");
    const layout = layoutFlow(track, baseMetrics(track));
    const fromSplit = layout.links.filter((link) => link.from === "d");
    expect(fromSplit).toHaveLength(3);
    for (const link of fromSplit) expect(link.hideLabel).toBe(true);
  });

  it("支持传入自定义端口 y 偏移且空输入返回空布局", () => {
    expect(layoutFlow([], baseMetrics([]))).toEqual({ width: 0, height: 0, stages: [], links: [] });
    const { view } = tournamentScene("unplaced");
    const track = flowTrack(view.stages, "o");
    const layout = layoutFlow(track, {
      ...baseMetrics(track),
      sizeOf: (id) => ({
        ...flowStageEstimate(track.find((stage) => stage.id === id)!),
        exitY:
          id === "w"
            ? new Map([
                ["f:0", 2.5],
                ["t:0", 5.5],
              ])
            : undefined,
      }),
    });
    const wBox = layout.stages.find((box) => box.stageId === "w")!;
    const toFinal = layout.links.find((link) => link.from === "w" && link.to === "f")!;
    const toMiddle = layout.links.find((link) => link.from === "w" && link.to === "t")!;
    expect(toFinal.label.y).toBeCloseTo(wBox.y + 2.5, 4);
    expect(toMiddle.label.y).toBeCloseTo(wBox.y + 5.5, 4);
  });
});
