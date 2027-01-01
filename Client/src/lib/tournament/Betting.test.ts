import { describe, expect, it } from "vitest";
import type { CEETournamentStageView, CEETournamentWalletView } from "@bakagame/shared";
import {
  betStanding,
  combinationStanding,
  expectedOdds,
  expectedPayout,
  groupPredictions,
  isChoiceValid,
  isSameChoice,
  keepPicks,
  marketGroups,
  multipleOptionStats,
  nextTray,
  NO_PICKS,
  optionOdds,
  pickClashes,
  pickHit,
  pickShareText,
  pickTrays,
  samePicks,
  sharedNote,
  stakePresets,
  stakeProblem,
  trayRule,
  withoutPick,
} from "./Betting";
import type { BetPrediction } from "./Predictions";

const prediction = (patch: Partial<BetPrediction>): BetPrediction => ({
  id: "p1",
  spec: { kind: "winner", matchId: "m1" },
  createdAt: 0,
  status: "open",
  closesAt: 1000,
  options: [
    { id: "a", pool: 300, backers: 2 },
    { id: "b", pool: 100, backers: 0 },
  ],
  backers: 2,
  winners: [],
  perfect: [],
  winless: [],
  note: null,
  cancelled: null,
  ...patch,
});
const wallet = (patch: Partial<CEETournamentWalletView> = {}): CEETournamentWalletView => ({
  tournamentId: "t",
  balance: 500,
  staked: 0,
  claimable: false,
  rank: 1,
  name: "晴子",
  bets: [],
  picks: [],
  coin: null,
  limits: {},
  ...patch,
});

describe("已有结果", () => {
  it("同一场的归在一起，次序照给的来", () => {
    const rows = [
      prediction({ id: "a", spec: { kind: "winner", matchId: "m1" } }),
      prediction({ id: "b", spec: { kind: "winner", matchId: "m2" } }),
      prediction({ id: "c", spec: { kind: "score", matchId: "m1", margin: 2 } }),
    ];
    expect(groupPredictions(rows).map((group) => group.predictions.map(({ id }) => id))).toEqual([
      ["a", "c"],
      ["b"],
    ]);
  });
  it("两项以上都写着的说明才提到开头", () => {
    expect(sharedNote([{ note: "改判了" }, { note: null }, { note: "改判了" }])).toBe("改判了");
    expect(sharedNote([{ note: "改判了" }, { note: "取消了" }])).toBeNull();
    expect(sharedNote([{ note: null }, { note: null }])).toBeNull();
  });
});

describe("赛事通行证的人数", () => {
  it("人少时写几个人，十个人起写百分比", () => {
    expect(pickShareText(2, 9)).toBe("2 人选了");
    expect(pickShareText(7, 10)).toBe("70% 的人选了");
    expect(pickShareText(0, 10)).toBe("没人选");
    expect(pickShareText(0, 0)).toBeNull();
  });
});

describe("行情", () => {
  it("倍率是整个池子除以这一项，押得多的倍率低", () => {
    expect(optionOdds(prediction({}))).toEqual([
      { id: "a", odds: 400 / 300, share: 0.75, backers: 2 },
      { id: "b", odds: 4, share: 0.25, backers: 0 },
    ]);
  });

  it("预估派彩把自己押进去的也算上：越押越稀释", () => {
    const market = prediction({});
    expect(expectedPayout(market, "b", 0, 100)).toBe(250);
    expect(expectedPayout(market, "b", 0, 300)).toBe(525);
    // 已经押着的那份早就在池子里，不再加一遍。
    expect(expectedPayout(market, "a", 200, 100)).toBe(375);
  });

  it("押下后的倍率按押进去之后算，和拿回多少对得上", () => {
    const payout = expectedPayout(prediction({}), "b", 0, 100);
    expect(expectedOdds(payout, 100)).toBe(2.5);
    expect(expectedOdds(0, 0)).toBe(1);
  });

  it("押中至少拿回本金", () => {
    const alone = prediction({ options: [{ id: "a", pool: 900, backers: 9 }] });
    expect(expectedPayout(alone, "a", 0, 50)).toBe(50);
  });
});

describe("能押哪几项", () => {
  const allowed = (...args: Parameters<typeof betStanding>) => [...betStanding(...args).allowed];

  it("没押过都能押，押过只能在同一项上加注", () => {
    expect(allowed(prediction({}), wallet())).toEqual(["a", "b"]);
    const bets = [{ predictionId: "p1", option: "b", stake: 40, payout: null }];
    expect(allowed(prediction({}), wallet({ bets }))).toEqual(["b"]);
  });

  it("押过的选项后来没了，可以重新押", () => {
    const bets = [{ predictionId: "p1", option: "gone", stake: 40, payout: null }];
    const standing = betStanding(prediction({}), wallet({ bets }));
    expect(standing.bet).toBeNull();
    expect([...standing.allowed]).toEqual(["a", "b"]);
  });

  it("截止之后都不能押，自己那一注还看得到", () => {
    const bets = [{ predictionId: "p1", option: "b", stake: 40, payout: 90 }];
    const standing = betStanding(prediction({ status: "settled" }), wallet({ bets }));
    expect(standing.allowed.size).toBe(0);
    expect(standing.bet?.payout).toBe(90);
  });

  it("多选组合：校验合法性、忽略顺序、按共享组合派彩公式预估加注", () => {
    const multi = prediction({
      spec: {
        kind: "custom",
        selection: "multiple",
        title: "哪些队获奖",
        options: ["甲", "乙", "丙"],
        closeAt: 1000,
      },
      options: [
        { id: "0", pool: 0, backers: 3 },
        { id: "1", pool: 0, backers: 1 },
        { id: "2", pool: 0, backers: 2 },
      ],
      combinations: { total: 650, stakes: { "0,2": 100, "0": 150, "0,1,2": 100 } },
      backers: 3,
    });
    expect(isChoiceValid(multi, ["2", "0"])).toBe(true);
    expect(isChoiceValid(multi, "0")).toBe(false);
    expect(isChoiceValid(multi, [])).toBe(false);
    expect(isChoiceValid(multi, ["0", "0"])).toBe(false);
    expect(isChoiceValid(multi, ["0", "9"])).toBe(false);
    expect(isSameChoice(["2", "0"], ["0", "2"])).toBe(true);
    expect(isSameChoice(["0", "2"], ["0"])).toBe(false);
    expect(multipleOptionStats(multi)).toEqual([
      { id: "0", backers: 3, share: 1 },
      { id: "1", backers: 1, share: 1 / 3 },
      { id: "2", backers: 2, share: 2 / 3 },
    ]);
    expect(combinationStanding(multi.combinations!, ["2", "0"])).toEqual({
      staked: 100,
      odds: 650 / 200,
    });
    // 与服务端 15de40fc 单测一致：已有 100 在池里，再追加 100（累计 200）预估派回 500。
    expect(expectedPayout(multi, ["2", "0"], 100, 100)).toBe(500);
    // 已押原组合时只能追加原组合，allowed 锁定在原组合内的选项。
    const bets = [{ predictionId: "p1", option: ["0", "2"], stake: 100, payout: null }];
    expect([...betStanding(multi, wallet({ bets })).allowed]).toEqual(["0", "2"]);
  });

  it("受限制时说清楚为什么", () => {
    const reason = (spec: BetPrediction["spec"], limit: string[]) =>
      betStanding(prediction({ spec }), wallet({ limits: { p1: limit } })).reason;
    const winner = { kind: "winner", matchId: "m1" } as const;
    expect(reason(winner, ["a"])).toBe("这一场有你，只能押自己这一方");
    expect(reason({ kind: "champion", stageId: "a" }, ["a"])).toBe("只能押自己代表的一方拿第一");
    expect(reason(winner, [])).toBe("结果和你有关，不能押");
    expect(reason({ kind: "custom", title: "会吗", options: ["会", "不会"], closeAt: 9 }, [])).toBe(
      "结果由主办方公布，能管理赛事的人不能押"
    );
    expect(betStanding(prediction({}), wallet()).reason).toBeNull();
  });

  it("同一场只有胜负受限时，比分和自己的高低预测仍能选全部选项", () => {
    const mine = wallet({ limits: { win: ["a"] } });
    const fields = (id: string) => ({ id, pool: 100, backers: 0 });
    const score = prediction({
      spec: { kind: "score", matchId: "m1", margin: 5 },
      options: ["wide1", "narrow1", "overtime", "narrow2", "wide2"].map(fields),
    });
    const line = prediction({
      id: "line",
      spec: { kind: "statLine", matchId: "m1", memberId: "me", metric: "hits", line: 3.5 },
      options: ["over", "under"].map(fields),
    });
    for (const p of [score, line]) {
      const { allowed, reason } = betStanding(p, mine);
      expect([...allowed]).toEqual(p.options.map(({ id }) => id));
      expect(reason).toBeNull();
    }
    expect([...betStanding(prediction({ id: "win" }), mine).allowed]).toEqual(["a"]);
  });
});

it("快捷金额不列押不起的；填错了说哪里不对", () => {
  expect(stakePresets(120)).toEqual([10, 50, 100]);
  expect(stakePresets(10)).toEqual([]);
  expect([0, 9, 10.5].map((stake) => stakeProblem(stake, 500))).toEqual(
    Array.from({ length: 3 }, () => "至少押 10")
  );
  expect(stakeProblem(501, 500)).toBe("余额只有 500");
  expect(stakeProblem(500, 500)).toBeNull();
});

it("同一场的归一组，最先截止的在前，说不准什么时候截止的在最后", () => {
  const groups = marketGroups([
    prediction({ id: "later", spec: { kind: "winner", matchId: "m2" }, closesAt: 900 }),
    prediction({ id: "unknown", spec: { kind: "champion", stageId: "p" }, closesAt: null }),
    prediction({ id: "first", spec: { kind: "questions", matchId: "m1", line: 5 }, closesAt: 100 }),
    prediction({ id: "same", spec: { kind: "winner", matchId: "m2" }, closesAt: 900 }),
  ]);
  expect(
    groups.map(({ matchId, predictions }) => [matchId, predictions.map(({ id }) => id)])
  ).toEqual([
    ["m1", ["first"]],
    ["m2", ["later", "same"]],
    [null, ["unknown"]],
  ]);
});

describe("赛事通行证", () => {
  const trays = pickTrays({ cut: 3, perfect: 1, winless: 1 });

  it("出线的名额里要先扣掉全胜的；没有的格子不列", () => {
    expect(trays).toEqual([
      { tray: "perfect", count: 1 },
      { tray: "advance", count: 2 },
      { tray: "winless", count: 1 },
    ]);
    expect(pickTrays({ cut: 2, perfect: 0, winless: 0 })).toEqual([{ tray: "advance", count: 2 }]);
  });

  it("往正选着的格子放，放满了跳到还有空的那格", () => {
    const picks = { ...NO_PICKS, perfect: ["a"] };
    expect(nextTray(trays, NO_PICKS, null)).toBe("perfect");
    expect(nextTray(trays, picks, "perfect")).toBe("advance");
    expect(nextTray(trays, picks, "winless")).toBe("winless");
    expect(
      nextTray(trays, { perfect: ["a"], advance: ["b", "c"], winless: ["d"] }, null)
    ).toBeNull();
  });

  it("挑的顺序不算改动，撤下一个才算", () => {
    const picks = { perfect: ["a"], advance: ["b", "c"], winless: [] };
    expect(samePicks(picks, { ...picks, advance: ["c", "b"] })).toBe(true);
    expect(samePicks(picks, withoutPick(picks, "c"))).toBe(false);
  });

  it("全胜要正好全胜才算对，猜出线的只要出线就算", () => {
    const result = { winners: ["a", "b"], perfect: ["a"], winless: ["z"] };
    expect(pickHit(result, "advance", "a")).toBe(true);
    expect(pickHit(result, "perfect", "b")).toBe(false);
    expect(pickHit(result, "winless", "z")).toBe(true);
  });
});

describe("赛事通行证怎样才算对", () => {
  const swiss = { kind: "swiss", wins: 3, losses: 2 } as CEETournamentStageView["format"];
  const slot = (entrantId: string) => ({ entrantId, source: null });
  const node = (round: number, ids: string[], up = 1) =>
    ({ round, slots: ids.map(slot), up }) as CEETournamentStageView["nodes"][number];
  const stage = {
    format: swiss,
    nodes: [node(1, ["a", "b"]), node(1, ["c", "d", "e"], 2), node(2, ["a", "c"])],
  };

  it("胜负数照赛制写；没有全胜这一格时不提全胜", () => {
    expect(trayRule("perfect", stage, { perfect: 1 })).toBe("要 3 胜 0 负才算对");
    expect(trayRule("winless", stage, { perfect: 1 })).toBe("要 0 胜 2 负才算对");
    expect(trayRule("advance", stage, { perfect: 1 })).toBe("晋级就算对，全胜也算");
    expect(trayRule("advance", stage, { perfect: 0 })).toBe("晋级就算对");
  });

  it("首轮就碰上的不能都全胜或都全败；第二轮才碰上的、只猜出线的不管", () => {
    expect(pickClashes("perfect", ["a", "b"], stage)).toEqual([{ ids: ["a", "b"], most: 1 }]);
    expect(pickClashes("winless", ["a", "b"], stage)).toEqual([{ ids: ["a", "b"], most: 1 }]);
    expect(pickClashes("perfect", ["a", "c"], stage)).toEqual([]);
    expect(pickClashes("advance", ["a", "b"], stage)).toEqual([]);
  });

  it("混战看前几名算胜：三方里两方能全胜，只有一方能全败", () => {
    expect(pickClashes("perfect", ["c", "d"], stage)).toEqual([]);
    expect(pickClashes("winless", ["c", "d"], stage)).toEqual([{ ids: ["c", "d"], most: 1 }]);
  });

  it("离开了名单的从挑好的里去掉", () => {
    const picks = { perfect: ["a"], advance: ["b", "gone"], winless: [] };
    expect(keepPicks(picks, [{ id: "a" }, { id: "b" }]).advance).toEqual(["b"]);
  });
});
