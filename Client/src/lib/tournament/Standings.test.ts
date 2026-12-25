import { describe, expect, it } from "vitest";
import type { CEETournamentTableRow } from "@bakagame/shared";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { exitLines, reachOf, tableGoal, tableStarted, tieOrder } from "./Standings";

describe("打到哪一轮", () => {
  const read = (moment: TournamentMoment) => {
    const { view } = tournamentScene(moment);
    return view.boards[0]!.rows.map((row) => ({ ...reachOf(row, view.stages), row }));
  };

  it("冠军写夺冠，其余写最后打的是哪一轮", () => {
    const [first, second, third] = read("finished");
    expect(first).toMatchObject({ round: "夺冠", stage: "淘汰赛" });
    expect(second!.round).toMatch(/决赛$/);
    expect(third!.round).toBe("败者组决赛");
  });

  it("还没打完时写眼下打到哪一轮；停在循环赛里的没有轮次，只有阶段名", () => {
    const reached = read("playoffs");
    expect(reached.some(({ round }) => round === "夺冠")).toBe(false);
    const { view } = tournamentScene("playoffs");
    const knockout = view.stages.find(({ format }) => format.kind === "double")!;
    for (const { round, row } of reached) expect(round === null).toBe(row.stageId !== knockout.id);
  });
});

describe("积分榜的去向", () => {
  const exits = new Map([
    [1, "淘汰赛"],
    [2, "淘汰赛"],
    [4, "败者赛"],
  ]);

  it("可能落到的名次都去同一处才写去向，否则是暂列", () => {
    expect(tableGoal({ ranks: [1, 2] }, exits)).toEqual({
      text: "淘汰赛",
      settled: true,
      exit: "淘汰赛",
    });
    expect(tableGoal({ ranks: [2, 3] }, exits)).toMatchObject({ text: "暂列", settled: false });
    expect(tableGoal({ ranks: [3, 3] }, exits)).toMatchObject({ text: "止步", settled: true });
    expect(tableGoal({ ranks: [5, 8] }, exits)).toMatchObject({ text: "止步", exit: null });
  });

  it("出线线画在每一段的最后一名下面", () => {
    expect([...exitLines(exits)]).toEqual([
      [2, "前 2 名进「淘汰赛」"],
      [4, "第 4 名进「败者赛」"],
    ]);
    expect(exitLines(new Map()).size).toBe(0);
  });

  it("有人打完一场才算有名次", () => {
    const played = (counts: number[]) => ({
      table: counts.map((count) => ({ played: count })) as CEETournamentTableRow[],
    });
    expect(tableStarted(played([0, 0]))).toBe(false);
    expect(tableStarted(played([1, 1, 0]))).toBe(true);
  });

  it("名次依次比哪几样照打法写，最后都看种子；对阵图没有积分榜", () => {
    const of = (id: string, moment: TournamentMoment) =>
      tieOrder(tournamentScene(moment).view.stages.find((stage) => stage.id === id)!);
    expect(of("m", "major")!.steps).toEqual(["胜场多", "负场少", "对手分", "种子"]);
    const league = of("c", "league")!.steps;
    expect(league.join()).toMatch(/拿第一|同分几方之间/);
    expect(league.at(-1)).toBe("种子");
    expect(of("p", "playoffs")).toBeNull();
  });
});
