import { describe, expect, test } from "bun:test";
import {
  CEETournamentScheduleConflict,
  type CEETournamentFixture,
} from "../src/domain/tournament/CEETournamentFixtures";
import { projectCEETournament } from "../src/domain/tournament/CEETournamentSchedule";
import {
  ceeTournamentUntilOptions,
  hasCEETournamentDuels,
  planCEETournament,
  type CEETournamentBoard,
  type CEETournamentElimination,
  type CEETournamentFormat,
  type CEETournamentNode,
  type CEETournamentStage,
  type CEETournamentStanding,
} from "../src/shared/CEETournament";
import {
  entrantNames,
  favourite,
  playTournament,
  randomly,
  ranksOf,
  resultOf,
  seededRandom,
  seedsOf,
  stageOf,
  winsBy,
  type Decide,
} from "./support/CEETournamentSimulator";

const placesOf = (board: CEETournamentBoard) =>
  board.rows.map(
    ({ entrantId, from, to }) => `${entrantId} ${from === to ? from : `${from}-${to}`}`
  );
const pairOf = (node: CEETournamentNode) => node.slots.map((slot) => slot.entrantId).join(" ");
const inRound = (nodes: readonly CEETournamentNode[], key: string) =>
  nodes.filter((node) => node.id.split("-")[1] === key).map(pairOf);

describe("淘汰赛", () => {
  test("单败：高种子轮空，季军赛排出第三第四", () => {
    const stages = [stageOf("s", "single", [seedsOf(entrantNames(6))], { thirdPlace: true })];
    const { schedule, fixtures } = playTournament(stages);
    expect(fixtures).toHaveLength(6);
    expect(placesOf(schedule.boards[0]!)).toEqual([
      "t1 1",
      "t2 2",
      "t3 3",
      "t4 4",
      "t5 5-6",
      "t6 5-6",
    ]);
  });

  test.each(["seeded", "draw"] as const)("不足四方凑不出季军赛：%s", (pairing) => {
    const lanesOf = (count: number) => {
      const stage = stageOf(
        "s",
        "single",
        [seedsOf(entrantNames(count))],
        { thirdPlace: true },
        { pairing }
      );
      const { schedule, fixtures } = playTournament([stage]);
      const { nodes } = schedule.stages[0]!.run;
      return {
        third: nodes.filter((node) => node.lane === "third").length,
        played: fixtures.length,
        planned: planCEETournament([stage]).stages.get("s")!.matches,
        bronze: schedule.boards[0]!.rows[2],
      };
    };
    expect(lanesOf(2)).toMatchObject({ third: 0, played: 1, planned: 1 });
    // 三方：首轮输的那一方就是第三，不列一场只有一个人的季军赛。
    expect(lanesOf(3)).toMatchObject({
      third: 0,
      played: 2,
      planned: 2,
      bronze: { from: 3, to: 3 },
    });
    expect(lanesOf(4)).toMatchObject({ third: 1, played: 4, planned: 4 });
  });

  test("双败：败者组冠军赢下首场才打重置决赛", () => {
    const stages = [stageOf("d", "double", [seedsOf(entrantNames(4))])];
    const straight = playTournament(stages).schedule.stages[0]!.run.nodes;
    expect(straight.at(-1)).toMatchObject({ id: "d-f2-0", status: "skipped" });
    // 二号种子一路赢到决赛前都输给一号，决赛里赢了首场又赢重置。
    const upset: Decide = (node) => (node.lane === "final" ? winsBy(node, "t2") : favourite(node));
    const reset = playTournament(stages, { decide: upset });
    expect(reset.schedule.stages[0]!.run.nodes.at(-1)).toMatchObject({
      id: "d-f2-0",
      status: "done",
    });
    expect(placesOf(reset.schedule.boards[0]!)).toEqual(["t2 1", "t1 2", "t3 3", "t4 4"]);
  });

  test("混战单败：每场留两名，留下的按场内名次重新分场", () => {
    const stages = [stageOf("m", "single", [seedsOf(entrantNames(16))], { size: 4, keep: 2 })];
    const { schedule } = playTournament(stages);
    const { nodes } = schedule.stages[0]!.run;
    expect(inRound(nodes, "u1")).toEqual([
      "t1 t8 t9 t16",
      "t2 t7 t10 t15",
      "t3 t6 t11 t14",
      "t4 t5 t12 t13",
    ]);
    expect(inRound(nodes, "u2")).toHaveLength(2);
    expect(schedule.boards[0]!.rows[0]).toMatchObject({ entrantId: "t1", from: 1, to: 1 });
  });

  test("混战里只有两方的场次照约好的局数打，三方以上的只打一局", () => {
    const format = { size: 3, keep: 1, until: 2, bestOf: 3, finalBestOf: 5 } as const;
    const five = stageOf("m", "single", [seedsOf(entrantNames(5))], format);
    const { nodes } = playTournament([five]).schedule.stages[0]!.run;
    expect(nodes.map(({ slots, bestOf }) => [slots.length, bestOf])).toEqual([
      [3, 1],
      [2, 3],
    ]);
    const elimination = five.format as CEETournamentElimination;
    expect(hasCEETournamentDuels(elimination, 5)).toBe(true);
    expect(hasCEETournamentDuels(elimination, 6)).toBe(false);
    expect(hasCEETournamentDuels({ ...elimination, size: 2, until: 1 }, 5)).toBe(false);
  });

  test("混战双败：没留下的掉进败者组，再输才淘汰", () => {
    const stages = [stageOf("m", "double", [seedsOf(entrantNames(8))], { size: 4, keep: 2 })];
    let fell: string[] = [];
    playTournament(stages, {
      each: ({ schedule }) => {
        const { nodes } = schedule.stages[0]!.run;
        const lower = nodes.filter((node) => node.id.startsWith("m-l1-"));
        if (lower.every((node) => node.slots.every((slot) => slot.entrantId)))
          fell = lower.flatMap((node) => node.slots.map((slot) => slot.entrantId!));
      },
    });
    expect(fell.sort()).toEqual(["t5", "t6", "t7", "t8"]);
  });
});

describe("瑞士轮", () => {
  const stage = stageOf("s", "swiss", [seedsOf(entrantNames(16))]);

  test("首轮上下半区对位，次轮同战绩里最高打最低", () => {
    const rounds = new Map<string, string[]>();
    playTournament([stage], {
      each: ({ schedule }) => {
        for (const key of ["r1", "r2"])
          rounds.set(key, inRound(schedule.stages[0]!.run.nodes, key));
      },
    });
    expect(rounds.get("r1")!.slice(0, 3)).toEqual(["t1 t9", "t2 t10", "t3 t11"]);
    expect(rounds.get("r2")!.slice(0, 2)).toEqual(["t1 t8", "t2 t7"]);
    expect(rounds.get("r2")!.slice(4, 6)).toEqual(["t9 t16", "t10 t15"]);
  });

  test("打满 33 场，八方晋级，没有重复交手", () => {
    const { schedule, fixtures } = playTournament([stage], {
      decide: randomly(seededRandom(3)),
      random: seededRandom(4),
    });
    expect(fixtures).toHaveLength(33);
    const pairs = fixtures.map((fixture) => [...fixture.entrantIds].sort().join());
    expect(new Set(pairs).size).toBe(33);
    const { table } = schedule.stages[0]!.run;
    expect(table.filter((row) => row.outcome === "advanced")).toHaveLength(8);
    // 三比零并列第一，零比三并列垫底。
    expect(schedule.boards[0]!.rows[0]).toMatchObject({ from: 1, to: 2, wins: 3, losses: 0 });
    expect(schedule.boards[0]!.rows.at(-1)).toMatchObject({ from: 15, to: 16, wins: 0, losses: 3 });
  });

  test("混战：前几名记胜、后几名记负，居中的都不记", () => {
    const melee = stageOf("m", "swiss", [seedsOf(entrantNames(6))], {
      size: 6,
      up: 2,
      down: 2,
      wins: 2,
      losses: 2,
    });
    const rows = new Map<number, string[]>();
    playTournament([melee], {
      each: ({ schedule, fixtures }) =>
        rows.set(
          fixtures.length,
          schedule.stages[0]!.run.table.map((row) => `${row.entrantId} ${row.wins}-${row.losses}`)
        ),
    });
    expect(rows.get(1)).toEqual(["t1 1-0", "t2 1-0", "t3 0-0", "t4 0-0", "t5 0-1", "t6 0-1"]);
  });
});

describe("积分榜上还能落在第几", () => {
  test("打到一半给出的范围总包住最后的名次，定下来的不再动；打完就是那一名", () => {
    const names = entrantNames(16);
    const next = stageOf("n", "single", [ranksOf("m", 1, 2, 3, 4)]);
    const formats = [
      stageOf("m", "swiss", [seedsOf(names)], { wins: 3, losses: 3 }),
      stageOf("m", "swiss", [seedsOf(names.slice(0, 9))], {
        size: 3,
        up: 1,
        down: 1,
        wins: 2,
        losses: 2,
      }),
      stageOf("m", "league", [seedsOf(names.slice(0, 5))]),
    ];
    for (const stage of formats)
      for (const seed of [1, 2, 3, 4, 5]) {
        const seen: Array<{ entrantId: string; ranks: [number, number] }> = [];
        const { schedule } = playTournament([stage, next], {
          decide: randomly(seededRandom(seed)),
          random: seededRandom(seed + 10),
          each: ({ schedule: current }) =>
            seen.push(...current.stages.find(({ stage: { id } }) => id === "m")!.run.table),
        });
        const { table } = schedule.stages.find(({ stage: { id } }) => id === "m")!.run;
        const last = new Map(table.map(({ entrantId }, index) => [entrantId, index + 1]));
        expect(table.map(({ ranks }) => ranks)).toEqual(table.map((_, at) => [at + 1, at + 1]));
        for (const { entrantId, ranks } of seen) {
          expect(ranks[0]).toBeLessThanOrEqual(last.get(entrantId)!);
          expect(ranks[1]).toBeGreaterThanOrEqual(last.get(entrantId)!);
        }
      }
  });

  test("瑞士轮：打满胜场就知道在前几名，不用等别人打完", () => {
    const spans: string[] = [];
    playTournament([stageOf("m", "swiss", [seedsOf(entrantNames(16))])], {
      each: ({ schedule }) => {
        const { table } = schedule.stages[0]!.run;
        if (table.filter(({ outcome }) => outcome === "advanced").length === 2 && !spans.length)
          spans.push(...table.map(({ outcome, ranks }) => `${outcome} ${ranks.join("-")}`));
      },
    });
    expect(spans.slice(0, 2)).toEqual(["advanced 1-2", "advanced 1-2"]);
  });
});

describe("循环积分", () => {
  const league = (count: number, format = {}, patch: Partial<CEETournamentStage> = {}) =>
    stageOf("g", "league", [seedsOf(entrantNames(count))], format, patch);
  const fixtureOf = (
    nodeId: string,
    groups: string[][],
    entrantIds: string[]
  ): CEETournamentFixture => ({
    nodeId,
    matchId: nodeId,
    entrantIds,
    result: resultOf(
      { slots: entrantIds.map((entrantId) => ({ entrantId, source: null })), bestOf: 1 },
      groups
    ),
  });

  test("两两交手，同分先比彼此之间的胜负", () => {
    const stages = [league(3)];
    const { nodes } = projectCEETournament(stages, [], new Map()).stages[0]!.run;
    expect(nodes.map(pairOf).sort()).toEqual(["t1 t2", "t1 t3", "t2 t3"]);
    // 一、二号各胜两场，二号赢了一号；三、四号各胜一场，四号赢了三号。
    const upsets = ["t1 t2 t2", "t2 t3 t3", "t3 t4 t4"].map((row) => row.split(" "));
    const decide: Decide = (node) => {
      const ids = node.slots.map((slot) => slot.entrantId!);
      const upset = upsets.find(([left, right]) => ids.includes(left!) && ids.includes(right!));
      return upset ? winsBy(node, upset[2]!) : favourite(node);
    };
    const { schedule } = playTournament([league(4)], { decide });
    expect(schedule.boards[0]!.rows.map((row) => row.entrantId)).toEqual(["t2", "t1", "t4", "t3"]);
  });

  test("混战按名次得分，并列的都拿较高名次的分", () => {
    const stages = [league(4, { size: 4, points: [5, 3, 1, 0] })];
    const names = entrantNames(4);
    const { table } = projectCEETournament(
      stages,
      [fixtureOf("g-g1-0", [["t2"], ["t1", "t3"], ["t4"]], names)],
      new Map()
    ).stages[0]!.run;
    expect(table.map((row) => `${row.entrantId} ${row.points}`)).toEqual([
      "t2 5",
      "t1 3",
      "t3 3",
      "t4 0",
    ]);
  });

  test("混战没坐满、只有两方的那一场不给胜者多记一笔，同分照样按种子", () => {
    const stages = [league(5, { size: 4, points: [5, 3, 1, 0] })];
    const { schedule, fixtures } = playTournament(stages);
    expect(fixtures.map((fixture) => fixture.entrantIds.length).sort()).toEqual([2, 3]);
    const rows = schedule.boards[0]!.rows;
    const pointsOf = new Map(
      schedule.stages[0]!.run.table.map((row) => [row.entrantId, row.points])
    );
    const expected = entrantNames(5).sort(
      (left, right) => pointsOf.get(right)! - pointsOf.get(left)!
    );
    expect(rows.map((row) => row.entrantId)).toEqual(expected);
  });

  test("提前锁定的名次马上送往下游", () => {
    const stages = [league(3), stageOf("f", "single", [ranksOf("g", 1), seedsOf(["x"])])];
    const seats: Array<string | null> = [];
    playTournament(stages, {
      // 一号连赢两场就锁定第一，不用等剩下那场。
      each: ({ schedule, fixtures }) => {
        const beaten = fixtures.filter((fixture) => fixture.entrantIds.includes("t1")).length;
        if (beaten === 2 && fixtures.length === 2)
          seats.push(schedule.stages[1]!.seats[1]!.entrantId);
      },
      random: () => 0,
    });
    expect(seats.every((seat) => seat === "t1")).toBe(true);
  });

  test("一对一抽签抽的是签位，混战每轮各抽一次", () => {
    const pairs = playTournament([league(5, {}, { pairing: "draw" })]);
    expect([...pairs.draws.keys()]).toEqual(["g-g1"]);
    expect(pairs.fixtures).toHaveLength(10);
    const heats = playTournament([
      league(8, { size: 4, legs: 3, points: [3, 2, 1, 0] }, { pairing: "draw" }),
    ]);
    expect([...heats.draws.keys()]).toEqual(["g-g1", "g-g2", "g-g3"]);
  });
});

describe("多个阶段", () => {
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => from + index);
  /** 十二方分三组单循环，各取前二进单败。 */
  const groups = (pairing: "seeded" | "draw" = "seeded") => [
    stageOf("g", "split", [seedsOf(entrantNames(12))], { groups: 3 }, { pairing }),
    ...["a", "b", "c"].map((id, index) =>
      stageOf(id, "league", [ranksOf("g", ...range(index * 4 + 1, index * 4 + 4))])
    ),
    stageOf("f", "single", [ranksOf("a", 1, 2), ranksOf("b", 1, 2), ranksOf("c", 1, 2)]),
  ];

  test("蛇形分组，各组同名次并列，打得越远名次越高", () => {
    const { schedule } = playTournament(groups());
    expect(schedule.finished).toBe(true);
    expect(schedule.stages[1]!.seats.map((seat) => seat.entrantId)).toEqual([
      "t1",
      "t6",
      "t7",
      "t12",
    ]);
    expect(schedule.boards).toHaveLength(1);
    const places = placesOf(schedule.boards[0]!);
    expect(places[0]).toBe("t1 1");
    expect(places.slice(6)).toEqual([
      "t7 7-9",
      "t8 7-9",
      "t9 7-9",
      "t10 10-12",
      "t11 10-12",
      "t12 10-12",
    ]);
  });

  test("抽签分组时，同一档的种子分到不同的组", () => {
    const { draws } = playTournament(groups("draw"), { random: seededRandom(9) });
    for (const group of draws.get("g-p1")!)
      expect(group.map((id) => Math.ceil(Number(id.slice(1)) / 3))).toEqual([1, 2, 3, 4]);
  });

  test("互不相连的赛程各有一张榜，可以一边单人一边团队", () => {
    const stages = [
      stageOf("t", "single", [seedsOf(entrantNames(4))]),
      stageOf("s", "league", [seedsOf(entrantNames(3, "p"))], {}, { unit: "solo" }),
    ];
    const { boards } = playTournament(stages).schedule;
    expect(boards.map(({ title, unit, stageIds }) => [title, unit, stageIds])).toEqual([
      ["团队赛", "team", ["t"]],
      ["个人赛", "solo", ["s"]],
    ]);
  });

  test("同一种参赛单位有好几条赛程时，榜名写各自最后一个阶段；只有一条就不用起名", () => {
    const solo = { unit: "solo" } as const;
    const stages = [
      stageOf("a", "league", [seedsOf(entrantNames(4))], {}, solo),
      stageOf("f", "single", [ranksOf("a", 1, 2)], {}, solo),
      stageOf("s", "league", [seedsOf(entrantNames(3, "p"))], {}, solo),
    ];
    const titles = (shown: typeof stages) =>
      projectCEETournament(shown, [], new Map()).boards.map(({ title }) => title);
    expect(titles(stages)).toEqual(["F", "S"]);
    expect(titles(stages.slice(0, 2))).toEqual([null]);
  });

  test("直接排的种子没填满时整个阶段都不能开打", () => {
    const entry = { ...seedsOf(entrantNames(3)), count: 4 };
    const { stages } = projectCEETournament([stageOf("s", "single", [entry])], [], new Map());
    expect(stages[0]!.status).toBe("waiting");
    expect(stages[0]!.run.nodes.map((node) => node.status)).toEqual([
      "pending",
      "pending",
      "pending",
    ]);
  });
});

describe("对不上就报错", () => {
  const stages = [stageOf("s", "single", [seedsOf(entrantNames(4))])];
  const played = playTournament(stages);

  test("前面的赛果改了，后面已经排好的对局对不上", () => {
    const changed = played.fixtures.map((fixture) =>
      fixture.nodeId === "s-u1-0"
        ? {
            ...fixture,
            result: { ...fixture.result!, ranking: [...fixture.result!.ranking].reverse() },
          }
        : fixture
    );
    const final = played.fixtures.find((fixture) => fixture.nodeId === "s-u2-0")!;
    expect(() => projectCEETournament(stages, changed, new Map())).toThrow(
      new CEETournamentScheduleConflict({ matchId: final.matchId })
    );
  });

  test("不在赛程里的对局与用不上的抽签", () => {
    const stray = { ...played.fixtures[0]!, nodeId: "s-u9-0" };
    expect(() => projectCEETournament(stages, [stray], new Map())).toThrow(
      CEETournamentScheduleConflict
    );
    expect(() => projectCEETournament(stages, [], new Map([["s-u1", [["t1", "t2"]]]]))).toThrow(
      new CEETournamentScheduleConflict({ draw: "s-u1" })
    );
  });

  test("抽过的签与现在的人对不上", () => {
    const drawn = [stageOf("s", "single", [seedsOf(entrantNames(4))], {}, { pairing: "draw" })];
    const wrong = new Map([
      [
        "s-u1",
        [
          ["t1", "t2"],
          ["t3", "x"],
        ],
      ],
    ]);
    expect(() => projectCEETournament(drawn, [], wrong)).toThrow(
      new CEETournamentScheduleConflict({ draw: "s-u1" })
    );
  });
});

// ---------- 随机赛制图 ----------

const random = seededRandom(20_261_223);
const pick = <T>(values: readonly T[]): T => values[random(values.length)]!;
function randomFormat(count: number, pairing: CEETournamentStage["pairing"]): CEETournamentFormat {
  const kind = pick(["single", "double", "swiss", "league"] as const);
  const size = pick([2, 2 + random(Math.min(6, count - 1))]);
  const keep = size === 2 ? 1 : 1 + random(size - 1);
  if (kind === "league") {
    const points = Array.from({ length: size }, () => random(6)).sort(
      (left, right) => right - left
    );
    return { kind, size, legs: 1 + random(size === 2 ? 2 : 4), bestOf: 1, points };
  }
  if (kind === "swiss") {
    if (count < 4) return randomFormat(count, pairing);
    const down = size === 2 ? 1 : 1 + random(size - keep);
    const [wins, losses] = [1 + random(4), 1 + random(4)];
    return { kind, size, up: keep, down, wins, losses, bestOf: 1, deciderBestOf: 3 };
  }
  const common = { size, keep, bestOf: 1, finalBestOf: 3 } as const;
  const format: CEETournamentElimination =
    kind === "single"
      ? { kind, ...common, until: 1, thirdPlace: random(2) === 0 }
      : { kind, ...common, until: 1, resetFinal: random(2) === 0 };
  return { ...format, until: pick(ceeTournamentUntilOptions({ format, pairing }, count)) };
}
/** 一到三层、每层一两个阶段；下一层随机接走上一层的一段名次，有时再加几个直接排的种子。 */
function randomStages(): CEETournamentStage[] {
  const stages: CEETournamentStage[] = [];
  let previous: Array<{ id: string; count: number }> = [];
  for (let layer = 0; layer <= random(3); layer += 1) {
    const taken = new Map<string, number>();
    previous = Array.from({ length: 1 + random(2) }, () => {
      const id = `s${stages.length}`;
      const entries = previous.flatMap((source) => {
        const start = taken.get(source.id) ?? 0;
        if (start === source.count) return [];
        const count = 1 + random(source.count - start);
        taken.set(source.id, start + count);
        return [
          ranksOf(source.id, ...Array.from({ length: count }, (_, index) => start + index + 1)),
        ];
      });
      let count = entries.reduce(
        (sum, entry) => sum + (entry.kind === "ranks" ? entry.ranks.length : 0),
        0
      );
      if (count < 2 || random(3) === 0) {
        const extra = 2 + random(8);
        entries.unshift(seedsOf(entrantNames(extra, `${id}_`)) as never);
        count += extra;
      }
      const pairing = random(3) === 0 ? "draw" : "seeded";
      stages.push({
        ...stageOf(id, "single", entries),
        pairing,
        format: randomFormat(count, pairing),
      });
      return { id, count };
    });
  }
  return stages;
}

test("随便拼的赛制图都能打完，途中给的名次区间始终包住最后的名次", () => {
  let played = 0;
  while (played < 60) {
    const stages = randomStages();
    const plan = planCEETournament(stages);
    // 随机拼图只会撞上总场数的上限；别的问题说明推算有错。
    if (plan.problems.length > 0) {
      expect(plan.problems.every((problem) => problem.message.includes("上限"))).toBe(true);
      continue;
    }
    played += 1;
    const history: Array<Map<string, CEETournamentStanding>> = [];
    const { schedule } = playTournament(stages, {
      decide: randomly(random),
      random,
      each: (step) =>
        history.push(
          new Map(
            step.schedule.boards.flatMap((board, index) =>
              board.rows.map((row) => [`${index} ${row.entrantId}`, row] as const)
            )
          )
        ),
    });
    const label = JSON.stringify(stages);
    expect(schedule.finished, label).toBe(true);
    for (const { stage, run, seats } of schedule.stages) {
      const matches = run.nodes.filter((node) => node.status === "done").length;
      expect(matches, label).toBeLessThanOrEqual(plan.stages.get(stage.id)!.matches);
      expect(new Set(run.order).size, label).toBe(seats.length);
    }
    const last = history.at(-1)!;
    for (const step of history)
      for (const [key, row] of step) {
        const end = last.get(key)!;
        expect(row.from <= end.from && row.to >= end.to, `${key} ${label}`).toBe(true);
        if (row.settled) expect([row.from, row.to], `${key} ${label}`).toEqual([end.from, end.to]);
      }
    for (const { rows } of schedule.boards)
      for (const row of rows) {
        expect(row.settled, label).toBe(true);
        const tied = rows.filter((other) => other.from === row.from);
        expect(tied.length, label).toBe(row.to - row.from + 1);
      }
  }
}, 60_000);
