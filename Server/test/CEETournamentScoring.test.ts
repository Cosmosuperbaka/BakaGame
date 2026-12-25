import { describe, expect, test } from "bun:test";
import {
  createCEETournamentGame,
  createCEETournamentSeries,
  isCEETournamentMatchPoint,
  nextCEETournamentGame,
  rankCEETournamentGame,
  settleCEETournamentGame,
  settleCEETournamentSeries,
  type CEETournamentGame,
  type CEETournamentGameRules,
  type CEETournamentHit,
} from "../src/domain/tournament/CEETournamentScoring";
import { CEE_TOURNAMENT_SCORING, type CEETournamentScoring } from "../src/shared/CEETournament";

const rulesOf = (patch: Partial<CEETournamentScoring> = {}, cuts: number[] = [1]) =>
  ({
    scoring: {
      ...CEE_TOURNAMENT_SCORING,
      win: { mode: "matchPoint", target: 6, clinch: true },
      ...patch,
    },
    cuts,
  }) satisfies CEETournamentGameRules;

/** 每个字符是一方这一题的命中：`x` 猜中、`f` 同系列、其余没中；次序同参赛方。 */
const hitsOf = (row: string): ReadonlyMap<string, CEETournamentHit> =>
  new Map(
    [...row].map((mark, index) => [
      "abcdefgh"[index]!,
      mark === "x" ? "exact" : mark === "f" ? "franchise" : "miss",
    ])
  );
const play = (
  count: number,
  rules: CEETournamentGameRules,
  rows: string[],
  spentMs = 1000
): CEETournamentGame =>
  rows.reduce(
    (game, row) => settleCEETournamentGame(game, rules, hitsOf(row), spentMs),
    createCEETournamentGame([..."abcdefgh"].slice(0, count))
  );
const scoresOf = (game: CEETournamentGame) => game.scores.map((entry) => entry.score);
const extraOf = (game: CEETournamentGame) =>
  Object.fromEntries([...game.extra]) as Record<string, number>;

describe("赛点制，两方", () => {
  const rules = rulesOf();

  test("刚到赛点不算赢，之后再猜中才赢；猜到同系列不能赢", () => {
    expect(play(2, rules, ["x.", "x."])).toMatchObject({ phase: "regulation", ranking: null });
    expect(play(2, rules, ["x.", "x.", "f."]).phase).toBe("regulation");
    expect(play(2, rules, ["x.", "x.", "x."])).toMatchObject({
      phase: "finished",
      ranking: [["a"], ["b"]],
    });
  });

  test("两方都到赛点先进加时，哪怕其中一方这题本来能赢", () => {
    const game = play(2, rules, ["x.", "xx", "xx"]);
    expect(scoresOf(game)).toEqual([9, 6]);
    expect(game).toMatchObject({ phase: "overtime", contenders: ["a", "b"] });
  });

  test("不用再猜一题时到分就赢；同时到分比谁高，一样高才加时", () => {
    const direct = rulesOf({ win: { mode: "matchPoint", target: 6, clinch: false } });
    expect(play(2, direct, ["x.", "x."]).ranking).toEqual([["a"], ["b"]]);
    expect(play(2, direct, ["x.", "ff", ".f", "xx"]).ranking).toEqual([["a"], ["b"]]);
    expect(play(2, direct, ["xx", "xx"]).phase).toBe("overtime");
  });
});

describe("开局带分", () => {
  const rules = rulesOf();
  const lead = new Map([["a", 3]]);
  const play = (rows: string[], headStarts = lead) =>
    rows.reduce(
      (game, row) => settleCEETournamentGame(game, rules, hitsOf(row), 1000),
      createCEETournamentGame(["a", "b"], headStarts)
    );

  test("从带的分起算，少猜一题就到赛点；带的分不算猜中", () => {
    expect(scoresOf(createCEETournamentGame(["a", "b"], lead))).toEqual([3, 0]);
    expect(createCEETournamentGame(["a", "b"], lead).scores[0]!.hits).toBe(0);
    expect(play(["x."]).phase).toBe("regulation");
    expect(play(["x.", "x."])).toMatchObject({ phase: "finished", ranking: [["a"], ["b"]] });
    // 带到赛点分的开局就在赛点上，再猜中一题就赢。
    expect(play(["x."], new Map([["a", 6]])).ranking).toEqual([["a"], ["b"]]);
  });

  test("打几局的每一局都带着", () => {
    const winner = { ...play(["x.", "x."]) };
    const series = { ...createCEETournamentSeries(["a", "b"], 3, lead), game: winner };
    expect(scoresOf(nextCEETournamentGame(series).game)).toEqual([3, 0]);
  });
});

describe("总计时与固定题数", () => {
  test("打满题数按得分，同分直接加时，不看猜中几题", () => {
    const rules = rulesOf({ win: { mode: "questions", count: 3 } });
    expect(play(2, rules, ["x.", "x."]).phase).toBe("regulation");
    expect(play(2, rules, ["x.", ".x", "f."]).ranking).toEqual([["a"], ["b"]]);
    // 一方三分全靠猜中，另一方三分全是同系列。
    expect(play(2, rules, ["xf", ".f", ".f"])).toMatchObject({ phase: "overtime" });
  });

  test("只累计答题时间，到点后按得分；加时不再走表", () => {
    const rules = rulesOf({ win: { mode: "clock", minutes: 1 } });
    expect(play(2, rules, ["x.", ".f"], 29_999).phase).toBe("regulation");
    expect(play(2, rules, ["x.", ".f"], 30_000).ranking).toEqual([["a"], ["b"]]);
    const overtime = play(2, rules, ["x.", ".x", "x."], 30_000);
    expect(overtime).toMatchObject({ phase: "overtime", usedMs: 60_000, questions: 2 });
  });
});

describe("两方加时", () => {
  const tied = ["xx", "xx"];
  test("抢分：先猜中够数且领先者胜，同时够数就打到有人领先", () => {
    const rules = rulesOf({ overtime: { mode: "race", target: 2 } });
    expect(play(2, rules, [...tied, "x.", ".x", "xx"])).toMatchObject({ phase: "overtime" });
    const game = play(2, rules, [...tied, "x.", ".x", "xx", ".x"]);
    expect(game.ranking).toEqual([["b"], ["a"]]);
    expect(extraOf(game)).toEqual({ a: 2, b: 3 });
    // 加时只数猜中答案，常规得分不再变。
    expect(scoresOf(game)).toEqual([6, 6]);
  });

  test("回合制：都中或都没中重赛，先赢四回合者胜，三比三另起一段", () => {
    const rules = rulesOf({ overtime: { mode: "mr3" } });
    const even = [...tied, "x.", ".x", "x.", ".x", "x.", ".x"];
    expect(extraOf(play(2, rules, [...tied, "xx", "..", "f."]))).toEqual({ a: 0, b: 0 });
    expect(play(2, rules, [...tied, "x.", "x.", "x.", "x."]).ranking).toEqual([["a"], ["b"]]);
    expect(play(2, rules, [...even, "x."]).phase).toBe("overtime");
    const game = play(2, rules, [...even, "x.", ".x", ".x", ".x", ".x"]);
    expect(game.ranking).toEqual([["b"], ["a"]]);
    expect(extraOf(game)).toEqual({ a: 4, b: 7 });
  });
});

describe("混战", () => {
  test("到赛点的人里只有一个猜中才取胜，其余按得分再按猜中题数排", () => {
    const rules = rulesOf({}, [1]);
    // 甲乙都到赛点，同时猜中不算赢；没到赛点的丙单独猜中也不算赢。
    expect(play(4, rules, ["xx..", "xx..", "xx..", "..x."]).phase).toBe("regulation");
    const game = play(4, rules, ["xx..", "xx..", "..xf", "...f", "...f", "x..."]);
    expect(game).toMatchObject({ phase: "finished", ranking: [["a"], ["b"], ["c"], ["d"]] });
    expect(scoresOf(game)).toEqual([9, 6, 3, 3]);
  });

  test("名次线上打平的几方加赛，一题一题地分，其余的不上场", () => {
    const rules = rulesOf({ win: { mode: "questions", count: 1 } }, [2]);
    const tied = play(5, rules, ["xfff."]);
    expect(tied).toMatchObject({ phase: "overtime", contenders: ["b", "c", "d"] });
    // 乙丙猜中、丁没中：名额只剩一个，乙丙接着打。场外的甲猜中也不算。
    const next = settleCEETournamentGame(tied, rules, hitsOf("xxx.."), 1000);
    expect(next).toMatchObject({ phase: "overtime", contenders: ["b", "c"] });
    const done = settleCEETournamentGame(next, rules, hitsOf("..x"), 1000);
    expect(done.ranking).toEqual([["a"], ["c"], ["b"], ["d"], ["e"]]);
    expect(extraOf(done)).toEqual({ b: 1, c: 2, d: 0 });
  });

  test("上下两条线可以同时加赛，各分各的", () => {
    const rules = rulesOf({ win: { mode: "questions", count: 1 } }, [1, 3]);
    const tied = play(4, rules, ["xxff"]);
    expect(tied.contenders).toEqual(["a", "b", "c", "d"]);
    const half = settleCEETournamentGame(tied, rules, hitsOf(".x.."), 1000);
    expect(half.contenders).toEqual(["c", "d"]);
    expect(settleCEETournamentGame(half, rules, hitsOf("...x"), 1000).ranking).toEqual([
      ["b"],
      ["a"],
      ["d"],
      ["c"],
    ]);
  });

  test("不在名次线上的并列照样并列，不要求分先后的整场都可以并列", () => {
    const questions = { win: { mode: "questions", count: 1 } } as const;
    expect(play(4, rulesOf(questions, [2]), ["xx.."]).ranking).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(play(3, rulesOf(questions, []), ["..."])).toMatchObject({
      phase: "finished",
      ranking: [["a", "b", "c"]],
    });
  });
});

test("赛点标记：下一题只有自己猜中就拿下本局", () => {
  const flags = (rules: CEETournamentGameRules, game: CEETournamentGame) =>
    game.scores
      .filter((entry) => isCEETournamentMatchPoint(game, rules, entry.entrantId))
      .map((entry) => entry.entrantId)
      .join("");
  const rules = rulesOf({ overtime: { mode: "race", target: 2 } });
  expect(flags(rules, play(2, rules, ["x."]))).toBe("");
  expect(flags(rules, play(2, rules, ["x.", "x."]))).toBe("a");
  expect(flags(rules, play(2, rules, ["xx", "xx"]))).toBe("");
  expect(flags(rules, play(2, rules, ["xx", "xx", "xx"]))).toBe("ab");
  expect(flags(rules, play(2, rules, ["x.", "x.", "x."]))).toBe("");
  const direct = rulesOf({ win: { mode: "matchPoint", target: 6, clinch: false } });
  expect(flags(direct, play(2, direct, ["x."]))).toBe("a");
  const questions = rulesOf({ win: { mode: "questions", count: 2 } }, [2]);
  expect(flags(questions, play(4, questions, ["x..."]))).toBe("");
  expect(flags(questions, play(4, questions, ["x...", "...."]))).toBe("");
});

test("进行中的名次随得分变，加时里先比加时", () => {
  const rules = rulesOf({ overtime: { mode: "race", target: 4 } });
  expect(rankCEETournamentGame(play(3, rules, ["x.f"]))).toEqual([["a"], ["c"], ["b"]]);
  expect(rankCEETournamentGame(play(2, rules, ["xx", "xx"]))).toEqual([["a", "b"]]);
  expect(rankCEETournamentGame(play(2, rules, ["xx", "xx", ".x"]))).toEqual([["b"], ["a"]]);
});

describe("整场", () => {
  const rules = rulesOf({
    win: { mode: "questions", count: 1 },
    overtime: { mode: "race", target: 1 },
  });
  const settle = (series: ReturnType<typeof createCEETournamentSeries>, row: string) =>
    settleCEETournamentSeries(series, rules, hitsOf(row), 1000);

  test("三局两胜：赢下一局后等开下一局，先赢两局者胜", () => {
    const first = settle(createCEETournamentSeries(["a", "b"], 3), "x.");
    expect(first).toMatchObject({ number: 1, wins: [1, 0], ranking: null });
    expect(first.game.phase).toBe("finished");
    const second = settle(nextCEETournamentGame(first), ".x");
    expect(second).toMatchObject({ number: 2, wins: [1, 1], ranking: null });
    const tied = settle(nextCEETournamentGame(second), "ff");
    expect(tied).toMatchObject({ wins: [1, 1], games: [{}, {}], ranking: null });
    expect(settle(tied, ".x")).toMatchObject({
      wins: [1, 2],
      ranking: [["b"], ["a"]],
      games: [
        { scores: [3, 0], extra: null },
        { scores: [0, 3], extra: null },
        { scores: [1, 1], extra: [0, 1] },
      ],
    });
  });

  test("混战固定一局，局数不起作用；没进加赛的一方没有加赛分", () => {
    const melee = { ...rules, cuts: [2] };
    const series = createCEETournamentSeries(["a", "b", "c"], 5);
    const tied = settleCEETournamentSeries(series, melee, hitsOf("xff"), 1000);
    expect(tied.ranking).toBeNull();
    expect(settleCEETournamentSeries(tied, melee, hitsOf("..x"), 1000)).toMatchObject({
      bestOf: 1,
      wins: [1, 0, 0],
      ranking: [["a"], ["c"], ["b"]],
      games: [{ scores: [3, 1, 1], extra: [null, 0, 1] }],
    });
  });
});
