import { describe, expect, test } from "bun:test";
import {
  ceeTournamentCloseness,
  createCEETournamentTally,
  readCEETournamentTally,
  tallyCEETournamentQuestion,
  type CEETournamentShot,
} from "../src/domain/tournament/CEETournamentTally";
import { buildCEEFeedback } from "../src/domain/CEERules";
import {
  blankCEETournamentStats,
  ceeTournamentBaseline,
  ceeTournamentMetricOf,
  ceeTournamentQuestionFloor,
  rateCEETournament,
  sumCEETournamentStats,
  totalCEETournamentStats,
  packCEETournamentStats,
  unpackCEETournamentLines,
  type CEETournamentMatchStats,
  type CEETournamentStatLine,
  type CEETournamentStatSheet,
} from "../src/shared/CEETournamentStats";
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
    others = [] as readonly CEETournamentMatchStats[],
    games = [] as readonly number[],
  } = {}
): CEETournamentMatchStats {
  const tally = createCEETournamentTally();
  for (const [number, shots] of questions.entries()) {
    const used = new Map<string, number>();
    tallyCEETournamentQuestion(tally, {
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
      maxAttempts,
      syncMode,
    });
  }
  return readCEETournamentTally("m1", tally, teamOf, others);
}
const lineOf = (stats: CEETournamentStatSheet, memberId: string): CEETournamentStatLine =>
  stats.lines.find((line) => line.memberId === memberId)!;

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
  const line = (memberId: string, questions: number, hits: number): CEETournamentStatLine => ({
    ...blankCEETournamentStats(),
    memberId,
    entrantId: memberId,
    rating: 1,
    questions,
    hits,
    push: hits * 100,
    parts: { hits, push: hits, helped: hits, impact: hits, speed: hits },
  });

  test("全体合起来就是 1.00，发挥两倍于平均的就是 2.00", () => {
    const lines = [line("strong", 10, 8), line("weak", 10, 0)];
    const baseline = ceeTournamentBaseline(lines);
    expect(rateCEETournament(sumCEETournamentStats(lines), baseline)).toBe(1);
    expect(lines.map((row) => rateCEETournament(row, baseline))).toEqual([2, 0]);
  });

  test("谁都没做到的一项分不出高下，按平均算；一题没打不给分", () => {
    const row = {
      ...line("a", 10, 5),
      parts: { hits: 5, push: 5, helped: 5, impact: 0, speed: 5 },
    };
    expect(rateCEETournament(row, ceeTournamentBaseline([row]))).toBe(1);
    expect(rateCEETournament(blankCEETournamentStats(), ceeTournamentBaseline([]))).toBe(0);
  });

  test("赛事榜补十题平均：只打了一题的人冲不到榜首", () => {
    const regular = [line("steady", 40, 28), line("other", 40, 8)];
    const totals = totalCEETournamentStats([{ lines: [...regular, line("lucky", 1, 1)] }]);
    expect(totals.map((row) => row.memberId)).toEqual(["steady", "lucky", "other"]);
    expect(totals[1]!.rating).toBeLessThan(1.2);
  });

  test("同一个人的各场合在一起算，连中取最长的一场", () => {
    const [total] = totalCEETournamentStats([
      { lines: [{ ...line("a", 10, 5), streak: 4 }] },
      { lines: [{ ...line("a", 10, 9), streak: 2 }] },
    ]);
    expect(total).toMatchObject({ memberId: "a", matches: 2 });
    expect(total!.stats).toMatchObject({ questions: 20, hits: 14, streak: 4 });
    expect(ceeTournamentMetricOf(total!.stats, total!.rating, "hitRate")).toBe(70);
    expect(ceeTournamentMetricOf(total!.stats, total!.rating, "push")).toBe(70);
    expect(ceeTournamentMetricOf(total!.stats, total!.rating, "hits")).toBe(14);
  });

  test("单场 Rating 以此前各场加这一场当尺子：对手越强的赛事，同样的发挥分越低", () => {
    const shots: Shot[][] = [[["a1", "hit"]], [["b1", 10]]];
    const alone = play(["a1", "b1"], shots);
    const strong: CEETournamentMatchStats = {
      matchId: "m0",
      questions: 10,
      lines: [line("c", 10, 10), line("d", 10, 10)],
      games: [],
    };
    const among = play(["a1", "b1"], shots, { others: [strong] });
    expect(lineOf(alone, "a1").rating).toBeGreaterThan(lineOf(among, "a1").rating);
    expect({ ...lineOf(alone, "a1"), rating: 0 }).toEqual({ ...lineOf(among, "a1"), rating: 0 });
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
    // 第三局他没出手，那一题在整场里照算，所以分母是整场的题数。
    const average = rated.reduce((sum, line) => sum + line.rating * line.questions, 0) / 6;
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
