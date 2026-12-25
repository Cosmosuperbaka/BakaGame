import { describe, expect, it } from "vitest";
import type { CEETournamentDrawView, CEETournamentStageView } from "@bakagame/shared";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import {
  drawColumns,
  drawGroups,
  drawPlans,
  drawPots,
  drawRule,
  drawPlace,
  drawSpot,
  stageDraw,
  upcomingDraws,
} from "./Draws";

const draw = (patch: Partial<CEETournamentDrawView>): CEETournamentDrawView => ({
  round: "r1",
  reveal: "manual",
  at: 100,
  status: "scheduled",
  pool: [],
  groups: [],
  revealed: 0,
  total: 0,
  nextAt: null,
  ...patch,
});
const { view } = tournamentScene("drawPlanned");
const split = view.stages.find(({ id }) => id === "d")!;

describe("摆上台的是哪一轮", () => {
  it("正在抽的优先，其次是最先约好的；抽完的不再占着台", () => {
    const later = draw({ round: "r2", at: 200 });
    const sooner = draw({ round: "r3", at: 50 });
    const running = draw({ round: "r1", status: "drawing", at: 300 });
    expect(stageDraw({ draws: [later, running, sooner] })).toBe(running);
    expect(stageDraw({ draws: [later, sooner] })).toBe(sooner);
    expect(stageDraw({ draws: [draw({ status: "done" })] })).toBeNull();
  });

  it("主页把正在抽的排在最前，其余按约好的先后", () => {
    const first = { draws: [draw({ round: "r2", at: 200 }), draw({ status: "done" })] };
    const second = { draws: [draw({ round: "r1", at: 900, status: "drawing" }), draw({ at: 50 })] };
    expect(upcomingDraws([first, second]).map(({ draw: { at } }) => at)).toEqual([900, 50, 200]);
  });
});

describe("台下的空位", () => {
  const roundRobin = (size: number): Pick<CEETournamentStageView, "id" | "format" | "seats"> => ({
    id: "x",
    seats: [],
    format: { kind: "league", size, legs: 1, bestOf: 1, points: [3, 0] },
  });

  const swiss = tournamentScene("major").view.stages.find(({ id }) => id === "m")!;

  it("还没开抽时分组先按人数摆好空位，名字用各组要去的阶段", () => {
    const groups = drawGroups(split.draws[0]!, split, view.stages);
    expect(groups.map(({ title, slots }) => [title, slots.length])).toEqual([
      ["小组赛 A", 4],
      ["小组赛 B", 4],
      ["小组赛 C", 4],
    ]);
    expect(groups.flatMap(({ slots }) => slots).every((id) => id === null)).toBe(true);
  });

  it("一对一的先摆出每一场，混战算不准就先不摆；单独一个是轮空", () => {
    expect(drawGroups(draw({ total: 6 }), swiss, [])).toHaveLength(3);
    expect(drawGroups(draw({ total: 8 }), roundRobin(4), [])).toEqual([]);
    const drawn = draw({ status: "drawing", groups: [["a", null], [null]] });
    const groups = drawGroups(drawn, swiss, []);
    expect(groups.map(({ title }) => title)).toEqual(["第 1 场", "轮空"]);
    expect(drawSpot(swiss, groups, [0, 1], null)).toBe("下一签进第 1 场");
    expect(drawSpot(swiss, groups, [0, 0], "雾切")).toBe("雾切进第 1 场");
    expect(drawSpot(swiss, groups, [1, 0], "小满")).toBe("小满轮空");
    expect(drawPlace(swiss, groups, [1, 0])).toBe("轮空");
  });

  it("一对一循环赛抽的是签位：开抽前后都是同一组编号的空位，不写第几场", () => {
    const league = roundRobin(2);
    const five = Array.from({ length: 5 }, () => null);
    const before = drawGroups(draw({ total: 5 }), league, []);
    expect(before).toEqual([{ title: "签位", slots: five }]);
    // 人还没到齐、不知道抽几签时，按这个阶段的名额摆。
    const seats = swiss.seats.slice(0, 5);
    expect(drawGroups(draw({}), { ...league, seats }, [])).toEqual(before);
    const slots = ["a", null, null, null, null];
    const drawing = draw({ status: "drawing", groups: [slots], revealed: 1, total: 5 });
    const groups = drawGroups(drawing, league, []);
    expect(groups).toEqual([{ title: "签位", slots }]);
    expect(drawSpot(league, groups, [0, 0], "雾切")).toBe("雾切抽到 1 号签位");
    expect(drawSpot(league, groups, [0, 1], null)).toBe("下一签是 2 号签位");
    expect(drawPlace(league, groups, [0, 1])).toBe("2 号签位");
    expect(drawRule(league, "g1")).toBe("抽的是签位，一次抽完，各轮对手跟着定下来");
  });

  it("头一轮谁都没交过手：只避开同一个阶段出来的，再往后才说交过手的", () => {
    const brawl = roundRobin(4);
    expect(drawRule(brawl, "g1")).toBe("对手随机抽");
    expect(drawRule(brawl, "g2")).toBe("对手随机抽，尽量不碰上交过手的");
    const playoffs = tournamentScene("groups").view.stages.find(({ seats }) =>
      seats.some(({ from }) => from)
    )!;
    expect(drawRule({ ...brawl, seats: playoffs.seats }, "g1")).toBe(
      "对手随机抽，尽量不碰上同一个阶段出来的"
    );
    const [origin] = playoffs.seats;
    const together = playoffs.seats.map((seat, rank) => ({
      ...seat,
      from: { ...origin!.from!, rank },
    }));
    expect(drawRule({ ...brawl, seats: together }, "g1")).toBe("对手随机抽");
    expect(drawRule(split, "p1")).toBe("按种子分档，同一档分到不同的组");
  });

  it("一行排几组：能排满就排满，尽量不让最后一组落单", () => {
    const columns = (most: number) =>
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 16].map((count) => drawColumns(count, most));
    expect(columns(4)).toEqual([1, 2, 3, 4, 3, 3, 4, 4, 3, 4]);
    expect(columns(3)).toEqual([1, 2, 3, 2, 3, 3, 3, 3, 3, 3]);
    expect(columns(2)).toEqual([1, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
  });

  it("分组的签池一档一行，每一档各组分到一个；其余不分档", () => {
    const pool = split.draws[0]!.pool;
    expect(drawPots({ pool }, split).map((ids) => ids.length)).toEqual([3, 3, 3, 3]);
    expect(drawPots({ pool }, roundRobin(2))).toEqual([pool]);
  });
});

it("主办方只看到还没抽的各轮：人齐没齐、约没约过", () => {
  expect(drawPlans(split)).toEqual([{ round: "p1", ready: true, plan: split.draws[0] }]);
  expect(drawPlans({ ...split, draws: [], drawable: [] })).toEqual([
    { round: "p1", ready: false, plan: null },
  ]);
  const running = { ...split.draws[0]!, status: "drawing" as const };
  expect(drawPlans({ ...split, draws: [running] })).toEqual([]);
  expect(drawPlans({ ...split, pairing: "seeded" })).toEqual([]);
  expect(drawPlans({ ...split, pairing: "manual" })).toEqual([]);
});
