import { describe, expect, test } from "bun:test";
import { freezeCEETournamentMatch } from "../src/domain/tournament/CEETournamentArrangement";
import { changeCEETournamentStages } from "../src/domain/tournament/CEETournamentDirectory";
import {
  closeCEETournamentPrediction,
  removeCEETournamentPrediction,
} from "../src/domain/tournament/CEETournamentPredictions";
import {
  rankCEETournamentPurses,
  readCEETournamentKillLine,
} from "../src/domain/tournament/CEETournamentWallets";
import type { CEETournamentPickemStage, CEETournamentPicks } from "../src/shared/CEETournament";
import { Booth, NO_PICKS, TEAMS } from "./support/CEETournamentBooth";
import {
  HOUR,
  TOURNAMENT_NOW as NOW,
  nodeContest,
  tournamentWithTeams,
} from "./support/CEETournamentRecords";
import { ranksOf, seedsOf, stageOf } from "./support/CEETournamentSimulator";
import { codeOf } from "./support/CodeOf";

const swiss = stageOf("s", "swiss", [seedsOf(TEAMS)], { wins: 2, losses: 2 });
/** 瑞士轮 s 打完，前两名去 b 决胜负，后两名去 c。 */
const STAGES = [
  swiss,
  stageOf("b", "single", [ranksOf("s", 1, 2)]),
  stageOf("c", "single", [ranksOf("s", 3, 4)]),
];
const swissPicks: CEETournamentPickemStage = {
  stageId: "s",
  cut: 2,
  perfect: 1,
  winless: 1,
  pass: 2,
};
const duel = (stageId: string): CEETournamentPickemStage => ({
  stageId,
  cut: 1,
  perfect: 0,
  winless: 0,
  pass: 1,
});
const PLAN = [swissPicks, duel("b"), duel("c")];
function major(): Booth {
  const booth = new Booth(tournamentWithTeams(4));
  booth.stages(...STAGES);
  return booth;
}
const setCode = (booth: Booth, ...plan: Parameters<Booth["pickem"]>) =>
  codeOf(() => booth.pickem(...plan));

describe("硬币", () => {
  test("参加就有铜币；一个阶段猜对够多才算过，过的阶段越多硬币越高级，每升一级发一次奖励", () => {
    const booth = major();
    const [s, b, c] = booth.pickem(PLAN, [1, 2, 3]) as [string, string, string];
    booth.pick("神算", s, { advance: ["team2"], perfect: ["team1"], winless: ["team4"] });
    booth.pick("半桶水", s, { advance: ["team1"], perfect: ["team2"], winless: ["team3"] });
    expect(booth.market().entries.get(s)!.pools.get("team1")).toEqual({ amount: 0, backers: 2 });
    expect(booth.purse("神算")).toMatchObject({ coin: "bronze", balance: 1_000 });
    expect(booth.purse("路人").coin).toBeNull();
    expect(booth.purse("神算").picks[0]).toMatchObject({ right: null, passed: false });

    booth.playStage("s");
    expect(booth.read(s)).toMatchObject({
      status: "settled",
      outcome: { winners: ["team1", "team2"], perfect: ["team1"], winless: ["team4"] },
    });
    expect(booth.purse("神算")).toMatchObject({ coin: "silver", balance: 1_200 });
    // 猜全胜没中，那一队出线了也不算猜对。
    expect(booth.purse("半桶水").picks[0]).toMatchObject({ right: 1, passed: false });
    expect(booth.purse("半桶水")).toMatchObject({ coin: "bronze", balance: 1_000 });

    for (const name of ["神算", "半桶水"]) booth.pick(name, b, { advance: ["team1"] });
    booth.pick("神算", c, { advance: ["team3"] });
    booth.playStage("b");
    booth.playStage("c");
    expect(booth.purse("神算")).toMatchObject({
      coin: "diamond",
      balance: 1_000 + 200 + 400 + 800,
    });
    expect(booth.purse("半桶水")).toMatchObject({ coin: "silver", balance: 1_200 });
    // 竞猜不是下注，不计入猜中几项。
    expect(
      [...rankCEETournamentPurses(booth.market(), booth.wallets).values()][0]!.purse
    ).toMatchObject({ won: 0, settled: 0 });
  });

  test("有阶段从赛制里去掉，升级的要求跟着降到剩下的个数", () => {
    const booth = major();
    const [s] = booth.pickem(PLAN, [1, 2, 3]);
    booth.pick("我", s!, { perfect: ["team1"] });
    booth.stages(...STAGES.slice(0, 2));
    expect(booth.market().tiers).toEqual([1, 2, 2]);
    // 赛制对不上、已经有人参加过的作废留着，同样不再计入；铜币还在手里。
    booth.stages(stageOf("s", "single", [seedsOf(TEAMS)], { size: 2 }));
    expect(booth.read(s!)).toMatchObject({
      status: "void",
      outcome: { note: "赛制改过，这一项对不上了" },
    });
    expect(booth.record.predictions[0]!.cancelled!.names).toHaveLength(4);
    expect(booth.market().tiers).toEqual([1, 1, 1]);
    expect(booth.purse("我")).toMatchObject({ coin: "bronze", balance: 1_000 });
    // 改回来重新设置，作废的不再留着。
    booth.stages(swiss);
    booth.pickem([swissPicks]);
    expect(booth.record.predictions).toHaveLength(1);
    expect(booth.purse("我").coin).toBeNull();
  });

  test("赛事到点了还没打完的阶段作废，升级的要求一样跟着降", () => {
    const booth = major();
    const [s, b, c] = booth.pickem(PLAN, [1, 2, 3]) as [string, string, string];
    booth.pick("我", s, { advance: ["team2"], perfect: ["team1"], winless: ["team4"] });
    booth.playStage("s");
    booth.pick("我", b, { advance: ["team1"] });
    booth.playStage("b");
    expect(booth.purse("我")).toMatchObject({ coin: "gold", balance: 1_600 });
    booth.now = booth.record.info.endAt + HOUR;
    expect(booth.read(c).status).toBe("void");
    expect(booth.market().tiers).toEqual([1, 2, 2]);
    expect(booth.purse("我")).toMatchObject({ coin: "diamond", balance: 2_400 });
  });
});

describe("设置", () => {
  test("与赛制对不上的、升级要求不递增或达不到的，都不收", () => {
    const booth = major();
    const rejected: Array<Parameters<Booth["pickem"]>> = [
      [[{ ...swissPicks, stageId: "z" }]],
      [[{ ...swissPicks, cut: 4 }]],
      [[{ ...swissPicks, perfect: 3 }]],
      [[{ ...swissPicks, pass: 4 }]],
      [[{ ...duel("b"), perfect: 1 }]],
      [[swissPicks, swissPicks]],
      [PLAN, [2, 2]],
      [PLAN, [3, 1]],
      [PLAN, [1, 4]],
    ];
    for (const plan of rejected)
      expect([plan, setCode(booth, ...plan)]).toEqual([plan, "INVALID_PREDICTION"]);
    expect(booth.record.coin).toBeUndefined();
    booth.pickem(PLAN, [1, 3]);
    expect(booth.record.coin).toEqual({ tiers: [1, 3] });
  });

  test("只改猜对几个算过，挑好的照旧；要挑的个数变了就重新来过；关掉全部清空", () => {
    const booth = major();
    const [before] = booth.pickem(PLAN);
    booth.pick("我", before!, { perfect: ["team1"] });
    const [same] = booth.pickem([{ ...swissPicks, pass: 3 }, duel("b")]);
    expect(same).toBe(before!);
    expect(booth.purse("我").picks).toHaveLength(1);
    const [fresh] = booth.pickem([{ ...swissPicks, winless: 0 }, duel("b")]);
    expect(fresh).not.toBe(before!);
    expect(booth.purse("我")).toMatchObject({ picks: [], coin: null });
    booth.setPickem(null);
    expect(booth.record.predictions).toEqual([]);
    expect(booth.record).not.toHaveProperty("coin");
    expect(booth.market().tiers).toBeNull();
  });

  test("有阶段开打之后：那个阶段与升级要求不能动、不能关，后面的阶段还能改", () => {
    const booth = major();
    const [s, , c] = booth.pickem(PLAN, [1, 2]) as [string, string, string];
    booth.place("m1", nodeContest("s-r1-0"));
    booth.change((record) => freezeCEETournamentMatch(record, "m1"));
    expect(codeOf(() => booth.setPickem(null))).toBe("INVALID_PREDICTION");
    expect(setCode(booth, PLAN, [1, 3])).toBe("INVALID_PREDICTION");
    expect(setCode(booth, PLAN.slice(1), [1, 2])).toBe("INVALID_PREDICTION");
    expect(setCode(booth, [{ ...swissPicks, pass: 1 }, duel("b"), duel("c")], [1, 2])).toBe(
      "INVALID_PREDICTION"
    );
    expect(booth.pickem([swissPicks, duel("b")], [1, 2])[0]).toBe(s);
    expect(booth.pickem(PLAN, [1, 2])[2]).not.toBe(c);
    // 开打之后才想起来开的，那个阶段放不进来。
    const late = major();
    late.place("m1", nodeContest("s-r1-0"));
    late.change((record) => freezeCEETournamentMatch(record, "m1"));
    expect(setCode(late, PLAN)).toBe("INVALID_PREDICTION");
    late.pickem(PLAN.slice(1));
  });

  test("开打之后赛制被强行去掉一个阶段，剩下的不够升满也还能改，只是不能再少", () => {
    const booth = major();
    booth.pickem(PLAN, [1, 2, 3]);
    booth.place("m1", nodeContest("s-r1-0"));
    booth.begin("m1");
    booth.change((record) =>
      changeCEETournamentStages(record, record.revision, STAGES.slice(0, 2), "forced")
    );
    const left = [swissPicks, duel("b")];
    expect(booth.pickem(left, [1, 2, 3])).toHaveLength(2);
    expect(booth.record.coin).toEqual({ tiers: [1, 2, 3] });
    expect(setCode(booth, left, [1, 2])).toBe("INVALID_PREDICTION");
    expect(setCode(booth, [swissPicks], [1, 2, 3])).toBe("INVALID_PREDICTION");
  });

  test("各阶段只跟着整份设置走，不能单独截止或删掉", () => {
    const booth = major();
    const [s] = booth.pickem(PLAN) as [string];
    expect(codeOf(() => closeCEETournamentPrediction(booth.record, s, NOW))).toBe(
      "INVALID_PREDICTION"
    );
    expect(codeOf(() => removeCEETournamentPrediction(booth.record, booth.stats, s))).toBe(
      "INVALID_PREDICTION"
    );
  });
});

test("可以只挑一部分、随时改；挑多了、重复了不收，清空就算没参加", () => {
  const booth = major();
  const [id] = booth.pickem(PLAN) as [string];
  const code = (picks: Partial<CEETournamentPicks>) => codeOf(() => booth.pick("我", id, picks));
  expect(code({ advance: ["team1", "team2"] })).toBe("INVALID_PICKS");
  expect(code({ advance: ["team1"], perfect: ["team1"] })).toBe("INVALID_PICKS");
  expect(code({ winless: ["team9"] })).toBe("INVALID_PICKS");
  expect(booth.betCode("我", id, "team1", 10)).toBe("INVALID_BET");
  booth.pick("我", id, { perfect: ["team1"] });
  booth.pick("我", id, { advance: ["team2"] });
  expect(booth.wallets.get("我")!.picks).toEqual([
    { predictionId: id, picks: { ...NO_PICKS, advance: ["team2"] } },
  ]);
  booth.pick("我", id, {});
  expect(booth.wallets.get("我")!.picks).toEqual([]);
  expect(booth.purse("我").coin).toBeNull();
});

test("斩杀线从开赛那天起每过一天涨一次保底，赛事结束就停住", () => {
  const booth = major();
  const { startAt, endAt } = booth.record.info;
  const line = (now: number) => readCEETournamentKillLine(booth.record, now);
  // 开赛时刻是北京时间早上八点。
  const midnight = startAt + 16 * HOUR;
  expect([startAt - 72 * HOUR, startAt, midnight - 1].map(line)).toEqual([1_000, 1_000, 1_000]);
  expect([midnight, midnight + 24 * HOUR].map(line)).toEqual([1_100, 1_200]);
  // 天天捡、一注不押的人不会掉到线下。
  booth.claim("捡钱的");
  expect(booth.balance("捡钱的")).toBeGreaterThanOrEqual(line(midnight));
  expect(line(endAt + 720 * HOUR)).toBe(line(endAt));

  // 提前打完的，停在打完那天。
  booth.playStage("s");
  booth.now = midnight + HOUR;
  booth.playStage("b");
  booth.playStage("c");
  expect(line(endAt)).toBe(1_100);
});

test("拖过约好的结束时间才打完：那几天未必领得到保底，斩杀线不往上涨", () => {
  const booth = major();
  const { endAt } = booth.record.info;
  const line = () => readCEETournamentKillLine(booth.record, booth.now);
  booth.playStage("s");
  booth.playStage("b");
  booth.now = endAt;
  const last = line();
  expect(last).toBeGreaterThan(1_000);
  booth.now = endAt + 72 * HOUR;
  booth.place("late", nodeContest("c-u1-0"), { startAt: booth.now, endAt: booth.now + HOUR });
  booth.begin("late");
  expect(line()).toBe(last);
  booth.finish("late", ["team3", "team4"]);
  expect(line()).toBe(last);
});
