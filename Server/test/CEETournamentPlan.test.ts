import { describe, expect, test } from "bun:test";
import {
  ceeTournamentCutsOf,
  ceeTournamentSeatsOf,
  ceeTournamentUntilOptions,
  planCEETournament,
  planCEETournamentRounds,
  planCEETournamentSwiss,
  type CEETournamentElimination,
  type CEETournamentStage,
} from "../src/shared/CEETournament";
import { entrantNames, ranksOf, seedsOf, stageOf } from "./support/CEETournamentSimulator";

const problemsOf = (stages: CEETournamentStage[]) =>
  planCEETournament(stages).problems.map((problem) => problem.message);
const eliminationOf = (stage: CEETournamentStage) => stage.format as CEETournamentElimination;

describe("场数与轮次", () => {
  test("16 队瑞士轮的各战绩格与 CS2 Major 一致", () => {
    const stage = stageOf("s", "swiss", [seedsOf(entrantNames(16))]);
    const buckets = planCEETournamentSwiss(stage.format as never, 16);
    expect(buckets.map(({ record, matches }) => `${record.join("-")} ${matches}`)).toEqual([
      "0-0 8",
      "1-0 4",
      "0-1 4",
      "2-0 2",
      "1-1 4",
      "0-2 2",
      "2-1 3",
      "1-2 3",
      "2-2 3",
    ]);
    expect(planCEETournament([stage]).stages.get("s")).toEqual({ size: 16, layer: 0, matches: 33 });
  });

  test("人数除不尽时算不准的格不给场数", () => {
    const { format } = stageOf("s", "swiss", [seedsOf(entrantNames(12))]);
    const buckets = planCEETournamentSwiss(format as never, 12);
    expect(buckets.filter((bucket) => bucket.round <= 2).every(({ matches }) => matches)).toBe(
      true
    );
    expect(buckets.some((bucket) => bucket.matches === null)).toBe(true);
  });

  test("混战双败交替打两组，决赛席位胜者组占一半", () => {
    const format = eliminationOf(stageOf("d", "double", [], { size: 4, keep: 2 }));
    expect(
      planCEETournamentRounds(format, 16)!.map(
        ({ lane, round, heats }) => `${lane}${round} ${heats.join("+")}`
      )
    ).toEqual([
      "upper1 4+4+4+4",
      "lower1 4+4",
      "upper2 4+4",
      "lower2 4+4",
      "lower3 4",
      "upper3 4",
      "lower4 4",
      "final1 4",
    ]);
  });

  test("能打到剩几方由人数与每场留几名决定", () => {
    const options = (stage: CEETournamentStage, entrants: number) =>
      ceeTournamentUntilOptions({ ...stage, format: eliminationOf(stage) }, entrants);
    // 一对一单败每打一场少一方，剩几方都行；双败与混战要按轮次收。
    expect(options(stageOf("s", "single", []), 6)).toEqual([5, 4, 3, 2, 1]);
    expect(options(stageOf("s", "double", []), 6)).toEqual([4, 2, 1]);
    // 混战先按轮次收，凑成最后一场后按名次想留几方留几方。
    expect(options(stageOf("s", "single", [], { size: 4, keep: 2 }), 16)).toEqual([8, 4, 3, 2, 1]);
  });
});

test("名次线画在去留的分界上；只有两方的总要分出胜负，表演赛只分第一", () => {
  expect(ceeTournamentCutsOf({ up: 2, down: 1 }, 4)).toEqual([2, 3]);
  expect(ceeTournamentCutsOf({ up: 1, down: 3 }, 4)).toEqual([1]);
  expect(ceeTournamentCutsOf({ up: 0, down: 0 }, 4)).toEqual([]);
  expect(ceeTournamentCutsOf({ up: 0, down: 0 }, 2)).toEqual([1]);
  expect(ceeTournamentCutsOf(null, 3)).toEqual([1]);
});

describe("赛制图的问题", () => {
  const names = entrantNames(8);
  const group = (id: string, count = 4) =>
    stageOf(id, "league", [seedsOf(entrantNames(count, id))]);

  test("几个小组并列，再汇进同一个淘汰赛", () => {
    const stages = [
      group("a"),
      group("b"),
      group("c"),
      stageOf("f", "single", [ranksOf("a", 1, 2), ranksOf("b", 1, 2), ranksOf("c", 1, 2)]),
    ];
    const plan = planCEETournament(stages);
    expect(plan.problems).toEqual([]);
    expect([...plan.stages.values()].map((stage) => stage.layer)).toEqual([0, 0, 0, 1]);
  });

  test("同一方不能从两条连线进来，拆成不同名次就可以", () => {
    const upper = stageOf("u", "single", [seedsOf(names)], { until: 4 });
    const direct = stageOf("f", "single", [ranksOf("u", 1, 2), ranksOf("u", 2, 3)]);
    expect(problemsOf([upper, direct])).toEqual(["「U」的名次重复了"]);
    const rescue = stageOf("r", "single", [ranksOf("u", 5, 6, 7, 8)]);
    const final = stageOf("f", "single", [ranksOf("u", 1, 2, 3), ranksOf("r", 1)]);
    expect(problemsOf([upper, rescue, final])).toEqual([]);
    const tangled = stageOf("f", "single", [ranksOf("u", 1, 2, 5), ranksOf("r", 1)]);
    expect(problemsOf([upper, rescue, tangled])).toEqual(["「U」和「R」可能送来同一方"]);
  });

  test("分头打完再汇合，只要名次没有接重就行", () => {
    const main = stageOf("w", "single", [ranksOf("a", 1, 2), ranksOf("b", 1, 2)]);
    const rescue = stageOf("l", "single", [ranksOf("a", 3, 4), ranksOf("b", 3, 4)]);
    const final = stageOf("f", "single", [ranksOf("w", 1, 2), ranksOf("l", 1)]);
    expect(problemsOf([group("a"), group("b"), main, rescue, final])).toEqual([]);
    // 胜者区淘汰的再给一次机会，也只是把另一段名次接过去。
    const again = stageOf("l", "single", [
      ranksOf("a", 3, 4),
      ranksOf("b", 3, 4),
      ranksOf("w", 3, 4),
    ]);
    expect(problemsOf([group("a"), group("b"), main, again, final])).toEqual([]);
    const twice = stageOf("f", "single", [ranksOf("w", 1, 2, 3), ranksOf("l", 1)]);
    expect(problemsOf([group("a"), group("b"), main, again, twice])).toEqual([
      "「W」和「L」可能送来同一方",
    ]);
  });

  test("连成圈、来源不在、名次越界、单位不同都说得清原因", () => {
    const loop = [
      stageOf("a", "single", [ranksOf("b", 1, 2)]),
      stageOf("b", "single", [ranksOf("a", 1, 2)]),
    ];
    expect(problemsOf(loop)).toContain("连线绕成了圈，分不出谁先打");
    expect(problemsOf([stageOf("a", "single", [ranksOf("gone", 1, 2)])])).toContain(
      "有一条连线的来源阶段已经不在了"
    );
    expect(problemsOf([group("a"), stageOf("f", "single", [ranksOf("a", 1, 5)])])).toContain(
      "「A」只有 4 方，没有第 5 名"
    );
    const solo = stageOf("f", "single", [ranksOf("a", 1, 2)], {}, { unit: "solo" });
    expect(problemsOf([group("a"), solo])[0]).toContain("参赛单位不同");
  });

  test("打法本身的问题", () => {
    expect(problemsOf([stageOf("s", "swiss", [seedsOf(entrantNames(3))])])).toEqual([
      "瑞士轮至少要四方",
    ]);
    expect(problemsOf([stageOf("s", "double", [seedsOf(names)], { until: 3 })])).toEqual([
      "按这个人数只能打到剩 4、2、1 方",
    ]);
    expect(problemsOf([stageOf("s", "single", [seedsOf(names)], { size: 4, keep: 4 })])).toEqual([
      "每场留下的人数要少于每场人数",
    ]);
    expect(problemsOf([stageOf("s", "league", [seedsOf(names)], { points: [1, 2] })])).toEqual([
      "名次靠后的得分不能更高",
    ]);
    expect(problemsOf([stageOf("s", "split", [seedsOf(names)], { groups: 5 })])).toEqual([
      "每组至少要分到两方",
    ]);
    expect(problemsOf([stageOf("s", "league", [seedsOf(entrantNames(40))])]).at(-1)).toContain(
      "超过了 512 场的上限"
    );
  });
});

test("种子位先排直接给的，再把各来源按位置交错，首轮避开同组", () => {
  const final = stageOf("f", "single", [
    ranksOf("a", 1, 2),
    ranksOf("b", 1, 2),
    ranksOf("c", 1, 2),
    seedsOf(["x", "y"]),
  ]);
  const seats = ceeTournamentSeatsOf(final).map(
    (seat) => seat.entrantId ?? `${seat.from!.stageId}${seat.from!.rank}`
  );
  expect(seats.slice(0, 5)).toEqual(["x", "y", "a1", "b1", "c1"]);
  // 第四号种子对第五号，第三号对第六号：都不是同一组出来的。
  expect([seats[2]![0], seats[5]![0]]).not.toEqual(["a", "a"]);
  expect(seats[3]![0]).not.toBe(seats[4]![0]);
});
