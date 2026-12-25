import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { lossLines } from "./Loss";

describe("强行改动会作废什么", () => {
  it("先列抽签与排好的对阵，再列对局；对局写清走到哪了", () => {
    const { view } = tournamentScene("placed", "manager");
    const [first, last] = [view.matches[0]!, view.matches.at(-1)!];
    expect(
      lossLines(view, {
        draws: [{ stageId: "o", round: "u1" }],
        matchIds: [first.id, last.id],
      })
    ).toEqual([
      { key: "o:u1", title: "第一阶段第 1 轮对阵", status: null },
      { key: first.id, title: "第一阶段 · 第 1 轮第 1 场", status: "已打完" },
      { key: last.id, title: "第二阶段·胜者组 · 决赛", status: "正在打" },
    ]);
  });

  it("抽签写成抽签；已经不在的阶段与对局不列", () => {
    const { view } = tournamentScene("drawn", "manager");
    expect(
      lossLines(view, {
        draws: [
          { stageId: "d", round: "p1" },
          { stageId: "gone", round: "u1" },
        ],
        matchIds: ["gone"],
      })
    ).toEqual([{ key: "d:p1", title: "分组抽签分组抽签", status: null }]);
  });
});
