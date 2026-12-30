import { describe, expect, test } from "bun:test";
import {
  ceeTournamentCloseness,
  readCEETournamentTally,
  type CEETournamentEarlier,
  type CEETournamentShot,
  type CEETournamentShotSheet,
  type CEETournamentTalliedStats,
} from "../src/domain/tournament/CEETournamentTally";
import { buildCEEFeedback } from "../src/domain/CEERules";
import {
  blankCEETournamentStats,
  ceeTournamentMetricOf,
  ceeTournamentQuestionFloor,
  rateCEETournament,
  totalCEETournamentStats,
  packCEETournamentStats,
  unpackCEETournamentLines,
  type CEETournamentStatLine,
  type CEETournamentStatSheet,
} from "../src/shared/CEETournamentStats";
import { packCEETournamentLines } from "../src/shared/Values";
import { createDefaultCEESettings } from "../src/shared/CEEDefaults";
import { tournamentCharacter } from "./support/CEETournamentRecords";

/** 席位写成「队 + 序号」，例如 a1 是 a 队的第一个人。 */
const teamOf = (seatId: string) => seatId[0]!;
type Shot = [seatId: string, closeness: number | "hit", extra?: Partial<CEETournamentShot>];
/**
 * 依次记下几题，读出这一场的数据；没写明的次数按本方在这一题里的先后算。
 * `games` 依次写每题在第几局，不写都在第一局。
 */
function play(
  seats: string[],
  questions: Shot[][],
  {
    maxAttempts = 3,
    syncMode = false,
    earlier = { same: [], rest: [] } as CEETournamentEarlier,
    games = [] as readonly number[],
    points = { exact: 1, franchise: 0 },
  } = {}
): CEETournamentTalliedStats {
  const tally = questions.map((shots, number): CEETournamentShotSheet => {
    const used = new Map<string, number>();
    return {
      game: games[number] ?? 1,
      seats: seats.map((seatId) => ({ seatId, entrantId: teamOf(seatId) })),
      shots: shots.map(([seatId, closeness, extra], index) => {
        const attempt = (used.get(teamOf(seatId)) ?? 0) + 1;
        used.set(teamOf(seatId), attempt);
        return {
          seatId,
          entrantId: teamOf(seatId),
          correct: closeness === "hit",
          franchise: false,
          closeness: closeness === "hit" ? 100 : closeness,
          attempt,
          elapsedMs: (index + 1) * 1_000,
          syncRound: attempt,
          ...extra,
        };
      }),
      points,
      maxAttempts,
      syncMode,
    };
  });
  return readCEETournamentTally("m1", tally, teamOf, earlier);
}
const lineOf = (stats: CEETournamentStatSheet, memberId: string): CEETournamentStatLine =>
  stats.lines.find((line) => line.memberId === memberId)!;

describe("谁算在场", () => {
  const total = ({ lines }: CEETournamentStatSheet) =>
    lines.reduce((sum, { swing }) => sum + swing, 0);
  const questions: Shot[][] = [
    [
      ["a1", "hit"],
      ["b1", 20],
      ["b2", 30],
    ],
    [
      ["b1", "hit"],
      ["a1", 10],
      ["a2", 40],
    ],
    [
      ["b2", "hit"],
      ["a2", 25],
    ],
  ];

  test("整场没出过手的不算：名单里多几个替补，各人的数字一点不变，各方摆动加起来是零", () => {
    const stats = play(["a1", "a2", "b1", "b2"], questions);
    expect(play(["a1", "a2", "a3", "a4", "b1", "b2"], questions)).toEqual(stats);
    expect(stats.lines).toHaveLength(4);
    expect(total(stats)).toBeCloseTo(0, 3);
  });

  test("一整方都没出手的也不算一方：赢没来的人不加分", () => {
    const shots: Shot[][] = [[["a1", "hit"]], [["a1", 30]]];
    const stats = play(["a1", "b1"], shots);
    expect(stats).toEqual(play(["a1"], shots));
    expect(lineOf(stats, "a1")).toMatchObject({ hits: 1, swing: 0 });
  });

  test("按局看：只打了其中一局的只算那一局的题，队友的人数也按那一局算", () => {
    const stats = play(
      ["a1", "a2", "b1"],
      [
        [
          ["a1", "hit"],
          ["b1", 10],
        ],
        [
          ["b1", "hit"],
          ["a1", 20],
        ],
        [
          ["b1", "hit"],
          ["a2", 20],
          ["a1", 10],
        ],
      ],
      { games: [1, 1, 2] }
    );
    expect(lineOf(stats, "a1").questions).toBe(3);
    expect(lineOf(stats, "a2").questions).toBe(1);
    // 第一局只有一个人，跌的全归他；第二局两个人平摊。
    expect(lineOf(stats, "a1").swing).toBeCloseTo(0.5 - 0.5 - 0.25, 4);
    expect(lineOf(stats, "a2").swing).toBeCloseTo(-0.25, 4);
    expect(stats.games.map(({ lines }) => lines.length)).toEqual([2, 3]);
    for (const sheet of [stats, ...stats.games]) expect(total(sheet)).toBeCloseTo(0, 3);
  });
});

describe("每题记账", () => {
  test("先猜中的记首中，只有一方猜中的记独中，用完最后一次机会才中的记残局", () => {
    const stats = play(
      ["a1", "b1"],
      [
        [
          ["a1", "hit"],
          ["b1", "hit"],
        ],
        [
          ["b1", 10],
          ["a1", 20],
          ["b1", 20],
          ["a1", 30],
          ["b1", "hit"],
          ["a1", 40],
        ],
      ]
    );
    expect(stats.questions).toBe(2);
    expect(lineOf(stats, "a1")).toMatchObject({
      questions: 2,
      guesses: 4,
      hits: 1,
      firsts: 1,
      soles: 0,
      clutches: 0,
      push: 140,
      hitAttempts: 1,
      hitMs: 1_000,
    });
    expect(lineOf(stats, "b1")).toMatchObject({
      hits: 2,
      firsts: 1,
      soles: 1,
      clutches: 1,
      streak: 2,
      push: 200,
      hitAttempts: 4,
      hitMs: 7_000,
    });
  });

  test("推进只记比本方此前更近的那一段，全队一题最多 100", () => {
    const stats = play(
      ["a1", "a2", "a3", "b1"],
      [
        [
          ["a1", 50],
          ["a2", 30],
          ["a3", "hit"],
          ["b1", 20],
        ],
      ]
    );
    expect(["a1", "a2", "a3"].map((id) => lineOf(stats, id).push)).toEqual([50, 0, 50]);
    // 带队友走到一半的记助攻；没推进的那次不算出力。
    expect(["a1", "a2", "a3"].map((id) => lineOf(stats, id).assists)).toEqual([1, 0, 0]);
    expect(["a1", "a2", "a3", "b1"].map((id) => lineOf(stats, id).helped)).toEqual([1, 0, 1, 0]);
  });

  test("没猜中时，本方第一个猜到同系列的人记一次；队友已经猜中就不记", () => {
    const near = { franchise: true };
    const stats = play(
      ["a1", "a2", "b1", "b2"],
      [
        [
          ["a1", 40, near],
          ["a2", 45, near],
          ["b1", 40, near],
          ["b2", "hit"],
        ],
      ]
    );
    expect(["a1", "a2", "b1", "b2"].map((id) => lineOf(stats, id).franchise)).toEqual([1, 0, 0, 0]);
  });

  test("同步作答时同一轮猜中的并列首中", () => {
    const round = (syncRound: number) => ({ syncRound });
    const shots: Shot[] = [
      ["a1", "hit", round(1)],
      ["b1", "hit", round(1)],
      ["c1", "hit", round(2)],
    ];
    const firstsOf = (syncMode: boolean) =>
      play(["a1", "b1", "c1"], [shots], { syncMode }).lines.map((line) => line.firsts);
    expect(firstsOf(true)).toEqual([1, 1, 0]);
    expect(firstsOf(false)).toEqual([1, 0, 0]);
  });

  test("连中断了就重新数，只有一次机会时不算残局", () => {
    const hit: Shot[] = [["a1", "hit"]];
    const miss: Shot[] = [["a1", 10]];
    const stats = play(["a1", "b1"], [hit, hit, miss, hit], { maxAttempts: 1 });
    expect(lineOf(stats, "a1")).toMatchObject({ hits: 3, streak: 2, clutches: 0 });
  });

  test("整场没猜过的人不列；猜过一次的，之后没出手的题也算在内", () => {
    const stats = play(["a1", "a2", "b1"], [[["a1", 10]], [["b1", 10]]]);
    expect(stats.lines.map((line) => [line.memberId, line.questions, line.entrantId])).toEqual([
      ["a1", 2, "a"],
      ["b1", 2, "b"],
    ]);
  });
});

describe("摆动与效率", () => {
  const swingsOf = (stats: CEETournamentStatSheet) => stats.lines.map((line) => line.swing);

  test("只有自己猜中多一半赢面，两边都中或都没中不变，只有对手猜中少一半", () => {
    const stats = play(
      ["a1", "b1"],
      [
        [
          ["a1", "hit"],
          ["b1", 10],
        ],
      ]
    );
    expect(swingsOf(stats)).toEqual([0.5, -0.5]);
    const even = play(
      ["a1", "b1"],
      [
        [
          ["a1", "hit"],
          ["b1", "hit"],
        ],
        [
          ["a1", 60],
          ["b1", 10],
        ],
      ]
    );
    expect(swingsOf(even)).toEqual([0, 0]);
  });

  test("混战里猜中的人越少，摆动越大，各方加起来是零", () => {
    const seats = ["a1", "b1", "c1", "d1"];
    const swings = (...solved: string[]) =>
      swingsOf(play(seats, [seats.map((id): Shot => [id, solved.includes(id) ? "hit" : 10])]));
    expect(swings("a1")).toEqual([0.75, -0.25, -0.25, -0.25]);
    expect(swings("a1", "b1")).toEqual([0.25, 0.25, -0.25, -0.25]);
  });

  test("组队时拿分的人先得一半，另一半按推进分；丢掉的在场的人平摊", () => {
    const stats = play(
      ["a1", "a2", "b1", "b2"],
      [
        [
          ["a1", 60],
          ["a2", "hit"],
          ["b1", 30],
          ["b2", 30],
        ],
      ]
    );
    expect(swingsOf(stats)).toEqual([0.15, 0.35, -0.25, -0.25]);
  });

  test("同系列也给分时，按这一题各方拿到的分算", () => {
    const shots: Shot[] = [
      ["a1", "hit"],
      ["b1", 40, { franchise: true }],
    ];
    const swings = (franchise: number) =>
      swingsOf(play(["a1", "b1"], [shots], { points: { exact: 3, franchise } }));
    expect(swings(1)).toEqual([0.25, -0.25]);
    expect(swings(0)).toEqual([0.5, -0.5]);
  });

  test("效率看猜中时还剩几成机会，没猜中为零", () => {
    const stats = play(
      ["a1", "b1"],
      [
        [
          ["a1", "hit"],
          ["b1", 10],
          ["b1", 20],
          ["b1", "hit"],
        ],
        [
          ["a1", 10],
          ["b1", 10],
        ],
      ],
      { maxAttempts: 4 }
    );
    expect(stats.lines.map((line) => line.speed)).toEqual([1, 0.5]);
    const [a] = stats.lines;
    expect(ceeTournamentMetricOf(a!, a!.rating, "speed")).toBe(50);
    expect(ceeTournamentMetricOf(a!, a!.rating, "swing")).toBe(0);
  });

  test("对手也猜中的题分量轻一些：四分之三，不少到一半", () => {
    const both: Shot[] = [
      ["a1", "hit"],
      ["b1", "hit"],
    ];
    const alone: Shot[] = [
      ["a1", "hit"],
      ["b1", 10],
    ];
    const [a, b] = play(["a1", "b1"], [both, alone]).lines;
    expect(a!.parts.hits / b!.parts.hits).toBeCloseTo((0.75 + 1) / 0.75);
    expect(a!.rating).toBeGreaterThan(b!.rating);
  });
});

test("离答案多近：同系列与共同登场占大头，没猜中的不会到顶", () => {
  const settings = createDefaultCEESettings(2026);
  const answer = tournamentCharacter(101);
  const closenessOf = (id: number, franchise: boolean) => {
    const guess = tournamentCharacter(id);
    const correct = id === 101;
    return ceeTournamentCloseness(
      { correct, feedback: buildCEEFeedback(guess, answer, settings) },
      franchise
    );
  };
  expect(closenessOf(101, true)).toBe(100);
  const [kin, stranger] = [closenessOf(102, true), closenessOf(301, false)];
  expect(kin).toBeLessThanOrEqual(90);
  expect(kin - closenessOf(102, false)).toBe(30);
  expect(kin).toBeGreaterThan(stranger);
});

describe("排名次的题数门槛", () => {
  const floor = (...questions: number[]) =>
    ceeTournamentQuestionFloor(questions.map((count) => ({ stats: { questions: count } })));
  test("打得最多的人的四分之一，向上取整，至少 3 题", () => {
    expect([floor(40, 9), floor(21, 1), floor(5, 1)]).toEqual([10, 6, 3]);
  });
  test("大家都不到 3 题时，打得最多的人仍有名次；一题没打为 0", () => {
    expect([floor(2, 1), floor(1), floor()]).toEqual([2, 1, 0]);
  });
});

describe("Rating", () => {
  const five = (value: number) => ({
    hits: value,
    swing: value,
    speed: value,
    push: value,
    helped: value,
  });
  /** 每题都做到平均水平的 `level` 倍。 */
  const line = (memberId: string, questions: number, level: number): CEETournamentStatLine => ({
    ...blankCEETournamentStats(),
    memberId,
    entrantId: memberId,
    rating: level,
    questions,
    parts: five(questions * level),
  });
  const totalOf = (...lines: CEETournamentStatLine[]) =>
    totalCEETournamentStats(lines.map((own) => ({ lines: [own] })))[0]!;

  test("做到平均的两倍就是 2.00，只有一项做到的按那一项的比重算；一题没打不给分", () => {
    expect(rateCEETournament(line("a", 10, 2))).toBe(2);
    expect(rateCEETournament({ questions: 10, parts: { ...five(0), hits: 10 } })).toBe(0.3);
    expect(rateCEETournament(blankCEETournamentStats())).toBe(0);
  });

  test("一场里大家平均就是 1.00；谁都没做到的一项分不出高下，按平均算", () => {
    const { lines } = play(
      ["a1", "b1", "c1"],
      [
        [
          ["a1", "hit"],
          ["b1", 40],
          ["c1", 10],
        ],
        [
          ["b1", "hit"],
          ["a1", 10],
          ["c1", "hit"],
        ],
      ]
    );
    expect(lines.reduce((sum, { rating }) => sum + rating, 0) / 3).toBeCloseTo(1);
    const blank = play(
      ["a1", "b1"],
      [
        [
          ["a1", 0],
          ["b1", 0],
        ],
      ]
    );
    expect(blank.lines.map(({ rating }) => rating)).toEqual([1, 1]);
  });

  test("组队时一题只有一个人能猜中：两个人对半分的，不比一个人全包的低", () => {
    const { lines } = play(
      ["a1", "a2", "b1"],
      [
        [
          ["a1", "hit"],
          ["b1", "hit"],
        ],
        [
          ["a2", "hit"],
          ["b1", "hit"],
        ],
      ]
    );
    const [a1, a2, b1] = lines.map(({ parts }) => parts.hits);
    expect([a1, a2]).toEqual([b1, b1]);
  });

  test("赛事榜就是各场按题数平均，再补十题的 1.00：只打了一题的人冲不到榜首", () => {
    expect(totalOf(line("a", 10, 1.5), line("a", 30, 0.9)).rating).toBe(1.04);
    const regular = [line("steady", 40, 1.5), line("other", 40, 0.5)];
    const totals = totalCEETournamentStats([{ lines: [...regular, line("lucky", 1, 2)] }]);
    expect(totals.map((row) => row.memberId)).toEqual(["steady", "lucky", "other"]);
    expect(totals[1]!.rating).toBeLessThan(1.2);
  });

  test("同一个人的各场合在一起算，连中取最长的一场", () => {
    const total = totalOf(
      { ...line("a", 10, 1), hits: 5, push: 500, streak: 4 },
      { ...line("a", 10, 1), hits: 9, push: 900, streak: 2 }
    );
    expect(total).toMatchObject({ memberId: "a", matches: 2 });
    expect(total!.stats).toMatchObject({ questions: 20, hits: 14, streak: 4 });
    expect(ceeTournamentMetricOf(total!.stats, total!.rating, "hitRate")).toBe(70);
    expect(ceeTournamentMetricOf(total!.stats, total!.rating, "push")).toBe(70);
    expect(ceeTournamentMetricOf(total!.stats, total!.rating, "hits")).toBe(14);
  });

  test("单场 Rating 以此前各场加这一场当尺子：同阶段的分量重，别的阶段只垫一点", () => {
    const shots: Shot[][] = [[["a1", "hit"]], [["b1", 10]]];
    const alone = play(["a1", "b1"], shots);
    const strong = [{ yardstick: { questions: 400, parts: five(800) } }];
    const among = play(["a1", "b1"], shots, { earlier: { same: strong, rest: [] } });
    const after = play(["a1", "b1"], shots, { earlier: { same: [], rest: strong } });
    const ratings = [alone, after, among].map((stats) => lineOf(stats, "a1").rating);
    expect(ratings[0]!).toBeGreaterThan(ratings[1]!);
    expect(ratings[1]!).toBeGreaterThan(ratings[2]!);
    // 这一阶段自己打得多了，别的阶段就几乎不算数。
    const own = [{ yardstick: { questions: 4_000, parts: five(2_000) } }];
    const [mixed, pure] = [strong, []].map(
      (rest) => lineOf(play(["a1", "b1"], shots, { earlier: { same: own, rest } }), "a1").rating
    );
    expect(Math.abs(mixed! - pure!)).toBeLessThan(0.05);
    // 只有和平均比出来的数会变，做到了几次不变。
    const facts = ({ rating: _, parts: __, ...rest }: CEETournamentStatLine) => rest;
    expect(facts(lineOf(alone, "a1"))).toEqual(facts(lineOf(among, "a1")));
    expect(among.yardstick).toEqual(alone.yardstick);
  });

  test("推送用的紧凑写法能原样还原", () => {
    const stats = play(
      ["a1", "a2", "b1"],
      [
        [
          ["a1", 30],
          ["a2", "hit"],
          ["b1", 10, { franchise: true }],
        ],
        [["b1", "hit"]],
      ]
    );
    const { lines } = packCEETournamentStats(stats);
    expect(lines.every((row) => row.length === lines[0]!.length)).toBe(true);
    expect(unpackCEETournamentLines(lines)).toEqual(stats.lines);
    expect(packCEETournamentLines(unpackCEETournamentLines(lines))).toEqual(lines);
  });
});

describe("分小局的数据", () => {
  /** 第一局 a 连中三题，第二局 a 先中一题，第三局只有 b2 出手。 */
  const series = () =>
    play(
      ["a1", "b1", "b2"],
      [
        [["a1", "hit"]],
        [["a1", "hit"]],
        [
          ["a1", "hit"],
          ["b1", 20],
        ],
        [["a1", "hit"]],
        [["b1", "hit"]],
        [["b2", "hit"]],
      ],
      { games: [1, 1, 1, 2, 2, 3] }
    );

  test("每局各算各的，加起来就是整场；连中从那一局重新数", () => {
    const { questions, lines, games } = series();
    expect(questions).toBe(6);
    expect(games.map(({ game, questions: count }) => [game, count])).toEqual([
      [1, 3],
      [2, 2],
      [3, 1],
    ]);
    const hits = (sheet: CEETournamentStatSheet) =>
      sheet.lines.map(({ memberId, hits: count }) => [memberId, count]);
    expect(games.map(hits)).toEqual([
      [
        ["a1", 3],
        ["b1", 0],
      ],
      [
        ["a1", 1],
        ["b1", 1],
      ],
      [["b2", 1]],
    ]);
    expect(lineOf({ questions, lines }, "a1")).toMatchObject({ hits: 4, streak: 4 });
    expect(games.slice(0, 2).map((game) => lineOf(game, "a1").streak)).toEqual([3, 1]);
  });

  test("各局与整场用同一把尺子：Rating 按题数平均起来就是整场的", () => {
    const { lines, games } = series();
    const whole = lineOf({ questions: 6, lines }, "a1");
    const rated = games.flatMap(({ lines: own }) =>
      own.filter(({ memberId }) => memberId === "a1")
    );
    // 第三局他没出手，那一局的题不算他的。
    expect(whole.questions).toBe(5);
    const average = rated.reduce((sum, line) => sum + line.rating * line.questions, 0) / 5;
    expect(Math.abs(average - whole.rating)).toBeLessThan(0.02);
    expect(rated[0]!.rating).toBeGreaterThan(rated[1]!.rating);
  });

  test("只有一局有数据时与整场一样，不另列", () => {
    const shots: Shot[][] = [[["a1", "hit"]], [["b1", 10]]];
    expect(play(["a1", "b1"], shots).games).toEqual([]);
    expect(play(["a1", "b1"], shots, { games: [2, 2] }).games).toEqual([]);
    expect(play(["a1", "b1"], shots, { games: [1, 2] }).games).toHaveLength(2);
  });

  test("打包后各局也带着，与整场同一种写法", () => {
    const stats = series();
    const { games } = packCEETournamentStats(stats);
    expect(
      games.map(({ lines, ...game }) => ({ ...game, lines: unpackCEETournamentLines(lines) }))
    ).toEqual(stats.games);
  });
});
