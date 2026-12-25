import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { roundBegun, seatable, seatAt } from "./Placing";

describe("主办方自己排对阵", () => {
  const groups = [["a", "b", "c"], ["d", "e", "f"], ["g"]];

  it("选了坐在别处的，两方对调；谁都不会多出来或少掉", () => {
    expect(seatAt(groups, [0, 1], "f")).toEqual([["a", "f", "c"], ["d", "e", "b"], ["g"]]);
    // 同一场里换先后，也是对调。
    expect(seatAt(groups, [0, 0], "c")).toEqual([["c", "b", "a"], ["d", "e", "f"], ["g"]]);
    // 换去轮空的位置也一样。
    expect(seatAt(groups, [2, 0], "a").at(-1)).toEqual(["a"]);
    expect(seatAt(groups, [0, 0], "a")).toEqual(groups);
  });

  it("只能换成同一个池里的人：瑞士轮按战绩分池，其余整轮是一个池", () => {
    expect(seatable(groups, [3], 1)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
    expect(seatable(groups, [1, 2], 0)).toEqual(["a", "b", "c"]);
    expect(seatable(groups, [1, 2], 2)).toEqual(["d", "e", "f", "g"]);
  });

  it("这一轮有一场开过题、或已经有了结果，就算开打", () => {
    const stage = { id: "o" };
    const { view } = tournamentScene("placed");
    expect(roundBegun(stage, "u1", view.matches)).toBe(true);
    // 编号是前缀的另一轮不算。
    const match = { nodeId: "o-u10-0", begun: true, result: null };
    expect(roundBegun(stage, "u1", [match])).toBe(false);
    const waiting = { nodeId: "o-u1-0", begun: false, result: null };
    expect(roundBegun(stage, "u1", [waiting])).toBe(false);
    const { result } = view.matches.find(({ nodeId }) => nodeId === "o-u1-0")!;
    expect(roundBegun(stage, "u1", [{ ...waiting, result }])).toBe(true);
  });
});
