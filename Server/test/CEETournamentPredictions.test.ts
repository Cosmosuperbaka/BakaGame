import { describe, expect, test } from "bun:test";
import {
  arrangeCEETournamentMatches,
  awardCEETournamentMatch,
  finishCEETournamentMatch,
  freezeCEETournamentMatch,
  rearrangeCEETournamentMatch,
  removeCEETournamentMatch,
} from "../src/domain/tournament/CEETournamentArrangement";
import {
  changeCEETournamentStages,
  lockCEETournament,
} from "../src/domain/tournament/CEETournamentDirectory";
import {
  answerCEETournamentPrediction,
  closeCEETournamentPrediction,
  countOpenCEETournamentPredictions,
  countUnansweredCEETournamentPredictions,
  createCEETournamentPredictions,
  limitCEETournamentPrediction,
  readCEETournamentPrediction,
  removeCEETournamentPrediction,
  syncCEETournamentPredictions,
} from "../src/domain/tournament/CEETournamentPredictions";
import {
  ceeTournamentScheduleOf,
  type CEETournamentRecord,
} from "../src/domain/tournament/CEETournamentRecord";
import {
  betCEETournament,
  blankCEETournamentWallet,
  claimCEETournament,
  openCEETournamentMarket,
  isCEETournamentPredictionJoined,
  pickCEETournament,
  rankCEETournamentPurses,
  readCEETournamentPurse,
  type CEETournamentWallet,
} from "../src/domain/tournament/CEETournamentWallets";
import {
  blankCEETournamentStats,
  type CEETournamentGameScore,
  type CEETournamentMatchDraft,
  type CEETournamentMatchStats,
  type CEETournamentPicks,
  type CEETournamentPredictionSpec,
  type CEETournamentStage,
  type CEETournamentStatLine,
} from "../src/shared/CEETournament";
import {
  ANY_CREW,
  HOUR,
  TOURNAMENT_NOW as NOW,
  matchDraft,
  nodeContest,
  sequence,
  tournamentWithTeams,
  withStages,
} from "./support/CEETournamentRecords";
import { ranksOf, seedsOf, stageOf } from "./support/CEETournamentSimulator";
import { codeOf } from "./support/CodeOf";

const TEAMS = ["team1", "team2", "team3", "team4"];
const NOTHING: CEETournamentPicks = { advance: [], perfect: [], winless: [] };
const game = (first: number, second: number, extra: CEETournamentGameScore["extra"] = null) => ({
  scores: [first, second],
  extra,
});
/** 没写的数据都是 0。 */
const statsOf = (
  matchId: string,
  rows: Record<string, Partial<CEETournamentStatLine>>,
  questions = 10
): CEETournamentMatchStats => ({
  matchId,
  questions,
  lines: Object.entries(rows).map(([memberId, row]) => ({
    ...blankCEETournamentStats(),
    memberId,
    entrantId: memberId.split("-")[0]!,
    rating: 1,
    questions,
    ...row,
  })),
  games: [],
});

/** 一个赛事和它的预测台：每次改动都像运行时那样顺带处理预测，再按此刻的记录读结果。 */
class Booth {
  now = NOW;
  readonly stats = new Map<string, CEETournamentMatchStats>();
  readonly wallets = new Map<string, CEETournamentWallet>();
  private readonly createId = sequence("p");
  constructor(public record: CEETournamentRecord) {}

  change(change: (record: CEETournamentRecord) => CEETournamentRecord): void {
    this.record = syncCEETournamentPredictions(this.record, change(this.record), this.now, (id) =>
      isCEETournamentPredictionJoined(this.wallets, id)
    );
  }
  /** 换上赛制；已经锁定的先解锁再换。 */
  stages(...stages: CEETournamentStage[]): void {
    this.change((record) =>
      withStages(lockCEETournament(record, record.revision, false, this.now), ...stages)
    );
  }
  place(
    id: string,
    contest: CEETournamentMatchDraft["contest"],
    changes: Partial<CEETournamentMatchDraft> = {}
  ): void {
    const match = matchDraft(contest, changes);
    this.change((record) =>
      arrangeCEETournamentMatches(record, [{ match, crew: ANY_CREW }], this.now, () => id)
    );
  }
  begin(id: string): void {
    this.change((record) => freezeCEETournamentMatch(record, id));
  }
  /** 打完已经开打的一场：`ranking` 从第一名排起，写在一起的并列。 */
  finish(id: string, ranking: Array<string | string[]>, games = [game(30, 20)], wins?: number[]) {
    const { entrantIds } = this.record.matches.find((match) => match.id === id)!;
    const batches = ranking.map((entry) => [entry].flat());
    this.change((record) =>
      finishCEETournamentMatch(record, id, {
        ranking: batches,
        wins: wins ?? entrantIds.map((entrantId) => (batches[0]!.includes(entrantId) ? 1 : 0)),
        games,
        endedAt: this.now,
      })
    );
  }
  rearrange(
    id: string,
    contest: CEETournamentMatchDraft["contest"],
    changes: Partial<CEETournamentMatchDraft> = {}
  ): void {
    this.change((record) =>
      rearrangeCEETournamentMatch(record, id, matchDraft(contest, changes), this.now)
    );
  }
  award(id: string, ranking: string[]): void {
    const { result } = this.record.matches.find((match) => match.id === id)!;
    const award = {
      ranking: ranking.map((entrantId) => [entrantId]),
      note: "对手缺席",
      by: ["主办方"],
    };
    this.change((record) => awardCEETournamentMatch(record, id, award, result, this.now));
  }

  open(...specs: CEETournamentPredictionSpec[]): string[] {
    const known = this.record.predictions.length;
    this.change((record) => createCEETournamentPredictions(record, specs, this.now, this.createId));
    return this.record.predictions.slice(known).map(({ id }) => id);
  }
  openCode(...specs: CEETournamentPredictionSpec[]) {
    return codeOf(() => this.open(...specs));
  }
  read(id: string) {
    const prediction = this.record.predictions.find((entry) => entry.id === id)!;
    return readCEETournamentPrediction(this.record, this.stats, prediction, this.now);
  }
  /** 状态，后面跟着押对的选项。 */
  outcome(id: string) {
    const { status, outcome } = this.read(id);
    return [status, ...(outcome?.winners ?? [])];
  }

  market() {
    return openCEETournamentMarket(this.record, this.stats, this.wallets, this.now);
  }
  private wallet(name: string): CEETournamentWallet {
    return this.wallets.get(name) ?? blankCEETournamentWallet(name);
  }
  bet(name: string, predictionId: string, option: string, stake: number, allowed?: string[]) {
    const bet = { predictionId, option, stake };
    const wallet = betCEETournament(this.market(), this.wallet(name), bet, allowed ?? null);
    this.wallets.set(name, wallet);
  }
  betCode(...bet: Parameters<Booth["bet"]>) {
    return codeOf(() => this.bet(...bet));
  }
  pick(name: string, predictionId: string, picks: Partial<CEETournamentPicks>) {
    const all = { ...NOTHING, ...picks };
    this.wallets.set(name, pickCEETournament(this.market(), this.wallet(name), predictionId, all));
  }
  claim(name: string) {
    this.wallets.set(name, claimCEETournament(this.wallet(name), this.now));
  }
  balance(name: string): number {
    return readCEETournamentPurse(this.market(), this.wallet(name)).balance;
  }
}

/** 四队单败，每队两人，决赛三局两胜；首轮两场 m1（1 对 4）、m2（2 对 3）已经排好。 */
function bracket(): Booth {
  const booth = new Booth(tournamentWithTeams(4, 2));
  booth.stages(
    stageOf("a", "single", [seedsOf(TEAMS)], { size: 2, bestOf: 1, finalBestOf: 3 }, {})
  );
  booth.place("m1", nodeContest("a-u1-0"));
  booth.place("m2", nodeContest("a-u1-1"));
  return booth;
}
/** 三方混战的表演赛 `show`。 */
const exhibition = (booth: Booth, changes: Partial<CEETournamentMatchDraft> = {}) =>
  booth.place(
    "show",
    {
      mode: "exhibition",
      stageId: "a",
      sides: ["team1-1", "team2-1", "team3-1"].map((id) => ({
        name: `代表${id}`,
        memberIds: [id],
      })),
    },
    changes
  );
const custom = (changes = {}): CEETournamentPredictionSpec => ({
  kind: "custom",
  title: "决赛会不会打满三局",
  options: ["会", "不会"],
  closeAt: NOW + HOUR,
  ...changes,
});

describe("开预测", () => {
  test("一样的不能重复开；有一项开不了，整批都不开", () => {
    const booth = bracket();
    booth.open({ kind: "winner", matchId: "m1" });
    expect(
      booth.openCode({ kind: "winner", matchId: "m2" }, { kind: "winner", matchId: "m1" })
    ).toBe("PREDICTION_EXISTS");
    expect(booth.record.predictions).toHaveLength(1);
  });

  test("与打法、名单对不上的开不了", () => {
    const booth = bracket();
    exhibition(booth);
    const rejected: CEETournamentPredictionSpec[] = [
      { kind: "winner", matchId: "missing" },
      { kind: "score", matchId: "show", margin: 5 },
      { kind: "place", matchId: "m1", entrantId: "team1", top: 1 },
      { kind: "place", matchId: "show", entrantId: "side1", top: 3 },
      { kind: "place", matchId: "show", entrantId: "team1", top: 1 },
      { kind: "statLine", matchId: "m1", metric: "hits", memberId: "team2-1", line: 3.5 },
      { kind: "totalLine", metric: "hits", memberId: "host", line: 3.5 },
      { kind: "pickem", stageId: "a", cut: 2, perfect: 1, winless: 0 },
      { kind: "pickem", stageId: "a", cut: 4, perfect: 0, winless: 0 },
      { kind: "champion", stageId: "z" },
      custom({ closeAt: NOW }),
      custom({ options: ["会", " 会 "] }),
    ];
    for (const spec of rejected)
      expect([spec, booth.openCode(spec)]).toEqual([spec, "INVALID_PREDICTION"]);
    booth.open(
      { kind: "place", matchId: "show", entrantId: "side1", top: 2 },
      { kind: "pickem", stageId: "a", cut: 2, perfect: 0, winless: 0 },
      { kind: "statTop", matchId: "m1", metric: "rating", memberIds: ["team1-1", "team4-2"] }
    );
  });

  test("开打之后不能再开；猜头名在两场之间还能开，只列还有机会的", () => {
    const booth = bracket();
    booth.begin("m1");
    expect(booth.openCode({ kind: "winner", matchId: "m1" })).toBe("INVALID_PREDICTION");
    expect(booth.openCode({ kind: "champion", stageId: "a" })).toBe("INVALID_PREDICTION");
    booth.finish("m1", ["team1", "team4"]);
    const [id] = booth.open({ kind: "champion", stageId: "a" });
    expect([...booth.read(id!).options].sort()).toEqual(["team1", "team2", "team3"]);
    expect(booth.openCode({ kind: "pickem", stageId: "a", cut: 2, perfect: 0, winless: 0 })).toBe(
      "INVALID_PREDICTION"
    );
  });

  test("下游阶段还空着时，猜头名的候选从上游里找", () => {
    const booth = new Booth(tournamentWithTeams(4));
    booth.stages(
      stageOf("a", "single", [seedsOf(TEAMS)], { size: 2, bestOf: 1, finalBestOf: 1 }),
      stageOf("b", "single", [ranksOf("a", 1, 2)], { size: 2, bestOf: 1, finalBestOf: 1 })
    );
    const [champion, pickem] = booth.open(
      { kind: "champion", stageId: "b" },
      { kind: "pickem", stageId: "b", cut: 1, perfect: 0, winless: 0 }
    );
    expect([...booth.read(champion!).options].sort()).toEqual(TEAMS);
    // 出线竞猜要等各方都坐进来才能挑。
    expect(booth.read(pickem!).status).toBe("waiting");
    expect(countOpenCEETournamentPredictions(booth.record, NOW)).toBe(1);
    booth.place("m1", nodeContest("a-u1-0"));
    booth.begin("m1");
    expect(booth.read(champion!).status).toBe("closed");
  });
});

describe("截止", () => {
  test("相关的对局开打就截止；还没开打时给出预计时刻", () => {
    const booth = bracket();
    const [winner, hits, rating] = booth.open(
      { kind: "winner", matchId: "m1" },
      { kind: "totalLine", metric: "hits", memberId: "team2-1", line: 3.5 },
      { kind: "totalTop", metric: "rating", memberIds: ["team2-1", "team3-1"] }
    );
    expect(booth.read(winner!)).toMatchObject({ status: "open", closesAt: NOW });
    booth.now += 5_000;
    booth.begin("m1");
    expect(booth.read(winner!)).toMatchObject({ status: "closed", closesAt: NOW + 5_000 });
    // 猜中数只看本人上场的；Rating 拿全体当尺子，哪一场都算。
    expect(booth.read(hits!).status).toBe("open");
    expect(booth.read(rating!).status).toBe("closed");
  });

  test("表演赛只影响自己那一场的预测", () => {
    const booth = bracket();
    exhibition(booth);
    const [show, champion, rating] = booth.open(
      { kind: "winner", matchId: "show" },
      { kind: "champion", stageId: "a" },
      { kind: "totalTop", metric: "rating", memberIds: ["team2-1", "team3-1"] }
    );
    booth.begin("show");
    expect([show, champion, rating].map((id) => booth.read(id!).status)).toEqual([
      "closed",
      "open",
      "open",
    ]);
  });

  test("自定义的到点就截止，也可以提前；截止了不能再截", () => {
    const booth = bracket();
    const [first, second] = booth.open(custom(), custom({ title: "谁先掉线" }));
    const unanswered = () => countUnansweredCEETournamentPredictions(booth.record, booth.now);
    expect(unanswered()).toBe(0);
    booth.change((record) => closeCEETournamentPrediction(record, first!, booth.now));
    expect(unanswered()).toBe(1);
    expect(booth.read(first!)).toMatchObject({ status: "closed", closesAt: NOW });
    expect(booth.read(second!)).toMatchObject({ status: "open", closesAt: NOW + HOUR });
    booth.now = NOW + HOUR;
    expect(booth.read(second!).status).toBe("closed");
    expect(unanswered()).toBe(2);
    const answer = { winners: ["0"], note: null };
    booth.change((record) => answerCEETournamentPrediction(record, first!, answer, booth.now));
    expect(unanswered()).toBe(1);
    expect(codeOf(() => closeCEETournamentPrediction(booth.record, second!, booth.now))).toBe(
      "PREDICTION_CLOSED"
    );
  });
});

describe("结果", () => {
  test("一局定胜负按分差分五种，进了加时另算", () => {
    const results: Array<[CEETournamentGameScore, winner: number, margin: string]> = [
      [game(30, 10), 0, "wide1"],
      [game(30, 25), 0, "narrow1"],
      [game(28, 28, [4, 2]), 0, "overtime"],
      [game(25, 30), 1, "narrow2"],
      [game(3, 30), 1, "wide2"],
    ];
    for (const [result, winner, margin] of results) {
      const booth = bracket();
      const { entrantIds } = booth.record.matches[0]!;
      const [score, side] = booth.open(
        { kind: "score", matchId: "m1", margin: 10 },
        { kind: "winner", matchId: "m1" }
      );
      booth.begin("m1");
      booth.finish("m1", [entrantIds[winner]!, entrantIds[1 - winner]!], [result]);
      expect(booth.outcome(score!)).toEqual(["settled", margin]);
      expect(booth.outcome(side!)).toEqual(["settled", entrantIds[winner]!]);
    }
  });

  test("多局的猜局分；头名在决赛打完时结算", () => {
    const booth = bracket();
    const [champion] = booth.open({ kind: "champion", stageId: "a" });
    for (const [id, ranking] of [
      ["m1", ["team1", "team4"]],
      ["m2", ["team2", "team3"]],
    ] as const) {
      booth.begin(id);
      booth.finish(id, [...ranking]);
    }
    booth.place("final", nodeContest("a-u2-0"));
    const [score] = booth.open({ kind: "score", matchId: "final", margin: 5 });
    expect(booth.read(score!).options).toEqual(["2-0", "2-1", "1-2", "0-2"]);
    booth.begin("final");
    const games = [game(30, 20), game(10, 30), game(30, 28)];
    booth.finish("final", ["team1", "team2"], games, [2, 1]);
    expect(booth.outcome(score!)).toEqual(["settled", "2-1"]);
    expect(booth.outcome(champion!)).toEqual(["settled", "team1"]);
  });

  test("混战猜能不能进前几名；第一名并列时都算赢", () => {
    const booth = bracket();
    exhibition(booth);
    const [first, second, third, winner] = booth.open(
      { kind: "place", matchId: "show", entrantId: "side1", top: 1 },
      { kind: "place", matchId: "show", entrantId: "side2", top: 2 },
      { kind: "place", matchId: "show", entrantId: "side3", top: 2 },
      { kind: "winner", matchId: "show" }
    );
    booth.begin("show");
    booth.finish("show", [["side1", "side2"], "side3"]);
    expect([first, second, third].map((id) => booth.outcome(id!)[1])).toEqual([
      "over",
      "over",
      "under",
    ]);
    expect(booth.outcome(winner!)).toEqual(["settled", "side1", "side2"]);
  });

  test("选手数据与题数按这一场的统计结算；正好等于界线、没出过手的退回", () => {
    const booth = bracket();
    const line = { kind: "statLine", matchId: "m1", metric: "hits" } as const;
    const ids = booth.open(
      { ...line, memberId: "team1-1", line: 5.5 },
      { ...line, memberId: "team1-1", line: 6 },
      { ...line, memberId: "team4-2", line: 1.5 },
      { kind: "statTop", matchId: "m1", metric: "hits", memberIds: ["team1-1", "team4-1"] },
      { kind: "questions", matchId: "m1", line: 12.5 }
    );
    booth.begin("m1");
    booth.stats.set("m1", statsOf("m1", { "team1-1": { hits: 6 }, "team4-1": { hits: 6 } }, 12));
    booth.finish("m1", ["team1", "team4"]);
    expect(ids.map((id) => booth.outcome(id))).toEqual([
      ["settled", "over"],
      ["void"],
      ["void"],
      ["settled", "team1-1", "team4-1"],
      ["settled", "under"],
    ]);
  });

  test("整个赛事的数据等赛程打完才结算，表演赛的不算", () => {
    const booth = new Booth(tournamentWithTeams(2));
    booth.stages(
      stageOf("a", "single", [seedsOf(["team1", "team2"])], { size: 2, finalBestOf: 1 })
    );
    booth.place("m1", nodeContest("a-u1-0"));
    booth.place("show", {
      mode: "exhibition",
      stageId: null,
      sides: [
        { name: "甲", memberIds: ["team1-1"] },
        { name: "乙", memberIds: ["team2-1"] },
      ],
    });
    const [total] = booth.open({
      kind: "totalLine",
      metric: "hits",
      memberId: "team1-1",
      line: 8.5,
    });
    booth.stats.set("show", statsOf("show", { "team1-1": { hits: 9 } }));
    booth.begin("m1");
    expect(booth.outcome(total!)).toEqual(["closed"]);
    booth.stats.set("m1", statsOf("m1", { "team1-1": { hits: 7 }, "team2-1": { hits: 2 } }));
    booth.finish("m1", ["team1", "team2"]);
    expect(booth.outcome(total!)).toEqual(["settled", "under"]);
  });

  test("瑞士轮出线竞猜：出线的、全胜的、全败的各算各的", () => {
    const booth = new Booth(tournamentWithTeams(4));
    booth.stages(stageOf("s", "swiss", [seedsOf(TEAMS)], { wins: 2, losses: 2 }));
    const [id] = booth.open({ kind: "pickem", stageId: "s", cut: 2, perfect: 1, winless: 1 });
    booth.pick("神算", id!, { advance: ["team2"], perfect: ["team1"], winless: ["team4"] });
    booth.pick("半桶水", id!, { advance: ["team1"], perfect: ["team2"], winless: ["team3"] });
    expect(booth.market().get(id!)!.pools.get("team1")).toEqual({ amount: 0, backers: 2 });
    for (let index = 0; ; index += 1) {
      const node = ceeTournamentScheduleOf(booth.record).stages[0]!.run.nodes.find(
        (entry) => entry.status === "ready"
      );
      if (!node) break;
      booth.place(`m${index}`, nodeContest(node.id));
      booth.begin(`m${index}`);
      // 编号小的总是赢。
      booth.finish(`m${index}`, node.slots.map((slot) => slot.entrantId!).sort());
    }
    expect(booth.read(id!)).toMatchObject({
      status: "settled",
      outcome: { winners: ["team1", "team2"], perfect: ["team1"], winless: ["team4"] },
    });
    // 出线每个 50，全胜、全败每个 100；猜全胜没中，但那一队出线了也不给出线的奖励。
    expect(booth.balance("神算")).toBe(1_000 + 50 + 100 + 100);
    expect(booth.balance("半桶水")).toBe(1_000 + 50);
  });

  test("自定义的由主办方公布：可以改，可以撤回，没有胜者就是作废", () => {
    const booth = bracket();
    const [id, winner] = booth.open(custom(), { kind: "winner", matchId: "m1" });
    const answer = (winners: string[] | null) =>
      booth.change((record) =>
        answerCEETournamentPrediction(
          record,
          id!,
          winners && { winners, note: "见回放" },
          booth.now
        )
      );
    answer(["0"]);
    expect(booth.outcome(id!)).toEqual(["settled", "0"]);
    answer(["1"]);
    expect(booth.outcome(id!)).toEqual(["settled", "1"]);
    answer(null);
    // 公布时已经截止了，撤回也不会重新开放。
    expect(booth.outcome(id!)).toEqual(["closed"]);
    answer([]);
    expect(booth.read(id!)).toMatchObject({ status: "void", outcome: { note: "见回放" } });
    expect(codeOf(() => answer(["2"]))).toBe("INVALID_PREDICTION");
    const wrong = { winners: ["team1"], note: null };
    expect(
      codeOf(() => answerCEETournamentPrediction(booth.record, winner!, wrong, booth.now))
    ).toBe("INVALID_PREDICTION");
  });

  test("打完之后改判：猜胜负的重新派彩，打出来的比分与数据不变，改几次都一样", () => {
    const booth = bracket();
    const [winner, score, questions, hits] = booth.open(
      { kind: "winner", matchId: "m1" },
      { kind: "score", matchId: "m1", margin: 5 },
      { kind: "questions", matchId: "m1", line: 9.5 },
      { kind: "statLine", matchId: "m1", metric: "hits", memberId: "team1-1", line: 3.5 }
    );
    booth.bet("甲", winner!, "team1", 100);
    booth.bet("乙", winner!, "team4", 300);
    booth.begin("m1");
    booth.stats.set("m1", statsOf("m1", { "team1-1": { hits: 6 } }));
    booth.finish("m1", ["team1", "team4"]);
    expect(booth.read(winner!).outcome!.note).toBeNull();
    const before = booth.balance("甲");
    expect([before > 1_000, booth.balance("乙")]).toEqual([true, 700]);
    booth.award("m1", ["team4", "team1"]);
    expect(booth.outcome(winner!)).toEqual(["settled", "team4"]);
    expect(booth.read(winner!).outcome!.note).toBe(
      "这一场改判了：谁赢和名次按新赛果算，比分和数据仍按打出来的算"
    );
    expect([booth.balance("甲"), booth.balance("乙") > 1_000]).toEqual([900, true]);
    expect([score, questions, hits].map((id) => booth.outcome(id!))).toEqual([
      ["settled", "wide1"],
      ["settled", "over"],
      ["settled", "over"],
    ]);
    booth.award("m1", ["team1", "team4"]);
    expect(booth.outcome(winner!)).toEqual(["settled", "team1"]);
    expect(booth.balance("甲")).toBe(before);
  });

  describe("站点管理员强行改判，后面已经开打的阶段换了人", () => {
    const champion = { kind: "champion", stageId: "b" } as const;
    /** 四强 m1（1 胜 4）、m2（2 胜 3）打完，决赛开打；两个回调各在开赛前、决赛排好之后。 */
    const finals = (atStart: (booth: Booth) => void, atFinal: (booth: Booth) => void) => {
      const booth = new Booth(tournamentWithTeams(4));
      booth.stages(
        stageOf("a", "single", [seedsOf(TEAMS)], { until: 2 }),
        stageOf("b", "single", [ranksOf("a", 1, 2)])
      );
      atStart(booth);
      for (const [id, nodeId, ranking] of [
        ["m1", "a-u1-0", ["team1", "team4"]],
        ["m2", "a-u1-1", ["team2", "team3"]],
      ] as const) {
        booth.place(id, nodeContest(nodeId));
        booth.begin(id);
        booth.finish(id, [...ranking]);
      }
      booth.place("final", nodeContest("b-u1-0"));
      atFinal(booth);
      booth.begin("final");
      return booth;
    };
    const nothing = () => {};
    const back = (booth: Booth) => {
      const [id] = booth.open(champion);
      booth.bet("甲", id!, "team1", 300);
    };
    const force = (booth: Booth, ranking: string[]) =>
      booth.change((record) =>
        awardCEETournamentMatch(
          record,
          "m1",
          { ranking: ranking.map((id) => [id]), note: "资格有误", by: ["站点管理员"] },
          record.matches.find(({ id }) => id === "m1")!.result,
          booth.now,
          "forced"
        )
      );

    test("按旧名单截止的作废退回，之后可以按新名单重新开", () => {
      const pickem = { kind: "pickem", stageId: "b", cut: 1, perfect: 0, winless: 0 } as const;
      const booth = finals(nothing, (entry) => {
        back(entry);
        const [id] = entry.open(pickem);
        entry.pick("乙", id!, { advance: ["team1"] });
      });
      const ids = booth.record.predictions.map(({ id }) => id);
      expect(booth.balance("甲")).toBe(700);
      force(booth, ["team4", "team1"]);
      expect(ids.map((id) => booth.read(id).status)).toEqual(["void", "void"]);
      expect(ids.map((id) => booth.read(id).outcome!.note)).toEqual([
        "参赛的换了人，押的已退回",
        "参赛的换了人，这一项对不上了",
      ]);
      expect(booth.balance("甲")).toBe(1_000);
      const [again] = booth.open(champion);
      expect([...booth.read(again!).options].sort()).toEqual(["team2", "team4"]);
    });

    test("改判没换掉人，或当时四队都能选的，照旧留着", () => {
      const same = finals(nothing, back);
      force(same, ["team1", "team4"]);
      expect(same.read("p1").status).toBe("closed");
      const early = finals(back, nothing);
      force(early, ["team4", "team1"]);
      expect(early.read("p1").status).toBe("closed");
      expect(early.balance("甲")).toBe(700);
    });
  });

  test("截止时还空着的席位后来才填上人，之前押的照旧留着", () => {
    const booth = new Booth(tournamentWithTeams(3));
    const first = stageOf("a", "single", [seedsOf(["team1", "team2"])]);
    const last = (...entrantIds: string[]) =>
      stageOf("b", "single", [ranksOf("a", 1), { kind: "seeds", count: 1, entrantIds }]);
    booth.stages(first, last());
    const [id] = booth.open({ kind: "champion", stageId: "b" });
    booth.bet("甲", id!, "team1", 100);
    booth.place("m1", nodeContest("a-u1-0"));
    booth.begin("m1");
    booth.change((record) =>
      changeCEETournamentStages(record, record.revision, [first, last("team3")])
    );
    expect(booth.read(id!).status).toBe("closed");
  });

  test("没打完就裁定的一律退回；没开打就裁定的也已截止", () => {
    const booth = bracket();
    const [winner] = booth.open({ kind: "winner", matchId: "m1" });
    booth.award("m1", ["team4", "team1"]);
    expect(booth.read(winner!)).toMatchObject({
      status: "void",
      options: booth.record.matches[0]!.entrantIds,
      outcome: { note: "这一场没打完就裁定了，押的都退回" },
    });
    // 再改判一次也还是没打完过。
    booth.award("m1", ["team1", "team4"]);
    expect(booth.read(winner!).status).toBe("void");
  });

  test("对局取消时，有人押过的作废留着，名字照旧看得到；没人押过的撤掉", () => {
    const booth = bracket();
    const [winner, top] = booth.open(
      { kind: "winner", matchId: "m2" },
      { kind: "statTop", matchId: "m2", metric: "hits", memberIds: ["team2-1", "team3-1"] },
      { kind: "questions", matchId: "m2", line: 9.5 }
    );
    booth.bet("我", winner!, "team2", 100);
    booth.bet("我", top!, "team3-1", 50);
    booth.change((record) => removeCEETournamentMatch(record, "m2"));
    expect(booth.record.predictions.map(({ id }) => id)).toEqual([winner!, top!]);
    const { title } = matchDraft(nodeContest("a-u1-1"));
    expect(booth.record.predictions.map(({ cancelled }) => cancelled)).toEqual([
      {
        note: "对局取消了，押的已退回",
        place: `A · ${title}`,
        names: ["team2", "team3"].map((id) => ({
          id,
          name: booth.record.teams.find((team) => team.id === id)!.name,
        })),
      },
      {
        note: "对局取消了，押的已退回",
        place: `A · ${title}`,
        names: ["team2-1", "team3-1"].map((id) => ({
          id,
          name: booth.record.members.find((member) => member.id === id)!.label,
        })),
      },
    ]);
    expect(booth.read(winner!)).toMatchObject({
      status: "void",
      options: ["team2", "team3"],
      outcome: { note: "对局取消了，押的已退回" },
    });
    expect(booth.balance("我")).toBe(1_000);
    expect(booth.betCode("我", winner!, "team2", 10)).toBe("PREDICTION_CLOSED");
    const anyone = { memberId: "team2-1", manage: false };
    expect(limitCEETournamentPrediction(booth.record, booth.read(winner!), anyone)).toBeNull();
    expect(codeOf(() => removeCEETournamentPrediction(booth.record, booth.stats, winner!))).toBe(
      "PREDICTION_SETTLED"
    );
    // 同一个位置重新排一场，可以重新开。
    booth.place("m9", nodeContest("a-u1-1"));
    booth.open({ kind: "winner", matchId: "m9" });
  });

  test("对局换了对手，押过的退回；没人押过的照新安排接着开，只改时间与标题的不受影响", () => {
    const booth = bracket();
    const [winner, questions, idle, shut] = booth.open(
      { kind: "winner", matchId: "m1" },
      { kind: "questions", matchId: "m1", line: 9.5 },
      { kind: "questions", matchId: "m1", line: 12.5 },
      { kind: "questions", matchId: "m1", line: 15.5 }
    );
    booth.bet("我", winner!, "team1", 100);
    booth.bet("我", questions!, "over", 50);
    booth.change((record) => closeCEETournamentPrediction(record, shut!, booth.now));
    booth.rearrange("m1", nodeContest("a-u1-0"), { title: "揭幕战", startAt: NOW + HOUR });
    expect([winner, questions].map((id) => booth.read(id!).status)).toEqual(["open", "open"]);

    booth.change((record) => removeCEETournamentMatch(record, "m2"));
    booth.rearrange("m1", nodeContest("a-u1-1"));
    const note = "对局改了安排，押的已退回";
    for (const id of [winner!, questions!])
      expect(booth.read(id)).toMatchObject({ status: "void", outcome: { note } });
    expect(booth.read(winner!).options).toEqual(["team1", "team4"]);
    expect(booth.balance("我")).toBe(1_000);
    expect(booth.read(idle!).status).toBe("open");
    // 提前截止又没人押的没有留着的必要：里面抄的还是原来那两队。
    expect(booth.record.predictions.some(({ id }) => id === shut)).toBe(false);
    booth.open({ kind: "winner", matchId: "m1" });
  });

  test("改了局数，能猜的比分跟着变，押过的退回；猜胜负的不受影响", () => {
    const booth = bracket();
    const [score, winner] = booth.open(
      { kind: "score", matchId: "m1", margin: 5 },
      { kind: "winner", matchId: "m1" }
    );
    booth.bet("我", score!, "wide1", 100);
    booth.bet("我", winner!, "team1", 100);
    booth.rearrange("m1", nodeContest("a-u1-0"), { bestOf: 3 });
    expect([score, winner].map((id) => booth.read(id!).status)).toEqual(["void", "open"]);
  });

  test("表演赛换了人，押过的退回；只改队名、同一边换个次序的不算", () => {
    const booth = bracket();
    const lineup = (...sides: string[][]): CEETournamentMatchDraft["contest"] => ({
      mode: "exhibition",
      stageId: "a",
      sides: sides.map((memberIds, index) => ({ name: `${index + 1} 边`, memberIds })),
    });
    booth.place("show", lineup(["team1-1", "team2-1"], ["team3-1"]));
    const [winner] = booth.open({ kind: "winner", matchId: "show" });
    booth.bet("我", winner!, "side1", 100);
    booth.rearrange("show", lineup(["team2-1", "team1-1"], ["team3-1"]), { title: "友谊赛" });
    expect(booth.read(winner!).status).toBe("open");
    booth.rearrange("show", lineup(["team3-1"], ["team1-1", "team2-1"]));
    expect(booth.read(winner!).status).toBe("void");
    expect(booth.balance("我")).toBe(1_000);
  });

  test("赛程打完了，约在后面的表演赛照样能开、能押；过了时间还没打的才退回", () => {
    const booth = new Booth(tournamentWithTeams(2));
    booth.stages(stageOf("a", "single", [seedsOf(["team1", "team2"])], { size: 2 }));
    booth.place("m1", nodeContest("a-u1-0"));
    const encore = { startAt: NOW + 3 * HOUR, endAt: NOW + 5 * HOUR };
    const sides = ["team1-1", "team2-1"].map((id) => ({ name: `代表${id}`, memberIds: [id] }));
    booth.place("show", { mode: "exhibition", stageId: null, sides }, encore);
    const [early] = booth.open({ kind: "winner", matchId: "show" });
    booth.bet("我", early!, "side1", 100);
    booth.begin("m1");
    booth.finish("m1", ["team1", "team2"]);
    expect(booth.read(early!).status).toBe("open");
    const [late] = booth.open({ kind: "questions", matchId: "show", line: 9.5 });
    expect(countOpenCEETournamentPredictions(booth.record, booth.now)).toBe(2);
    booth.now = encore.endAt;
    expect([early, late].map((id) => booth.read(id!).status)).toEqual(["void", "void"]);
    expect(booth.openCode({ kind: "questions", matchId: "show", line: 12.5 })).toBe(
      "INVALID_PREDICTION"
    );
  });

  test("赛制改了、出线竞猜对不上了，参加过的也作废留着；改回来能重新开", () => {
    const booth = new Booth(tournamentWithTeams(4));
    const swiss = stageOf("s", "swiss", [seedsOf(TEAMS)], { wins: 2, losses: 2 });
    booth.stages(swiss);
    const spec = { kind: "pickem", stageId: "s", cut: 2, perfect: 1, winless: 0 } as const;
    const [id] = booth.open(spec);
    booth.pick("我", id!, { perfect: ["team1"] });
    booth.stages(stageOf("s", "single", [seedsOf(TEAMS)], { size: 2 }));
    expect(booth.read(id!)).toMatchObject({
      status: "void",
      outcome: { note: "赛制改过，这一项对不上了" },
    });
    expect(booth.record.predictions[0]!.cancelled!.names).toHaveLength(4);
    booth.stages(swiss);
    expect(booth.read(id!).status).toBe("void");
    booth.open(spec);
  });

  test("押了夺冠的阶段被去掉：作废退回，写明押的已退回", () => {
    const booth = new Booth(tournamentWithTeams(4));
    const first = stageOf("a", "single", [seedsOf(["team1", "team2"])], { size: 2 });
    booth.stages(first, stageOf("b", "single", [seedsOf(["team3", "team4"])], { size: 2 }));
    const [id] = booth.open({ kind: "champion", stageId: "b" });
    booth.bet("我", id!, "team3", 100);
    booth.stages(first);
    expect(booth.read(id!)).toMatchObject({
      status: "void",
      outcome: { note: "赛制改过，押的已退回" },
    });
  });

  test("猜谁的平均数最高：题数到不了门槛的不能赢", () => {
    const booth = new Booth(tournamentWithTeams(2, 2));
    booth.stages(stageOf("a", "single", [seedsOf(["team1", "team2"])], { size: 2 }));
    booth.place("m1", nodeContest("a-u1-0"));
    const memberIds = ["team1-1", "team2-1"];
    const [rate, hits, short] = booth.open(
      { kind: "totalTop", metric: "hitRate", memberIds },
      { kind: "totalTop", metric: "hits", memberIds },
      { kind: "totalTop", metric: "hitRate", memberIds: ["team2-1", "team2-2"] }
    );
    booth.begin("m1");
    booth.stats.set(
      "m1",
      statsOf("m1", {
        "team1-1": { questions: 20, hits: 10 },
        "team2-1": { questions: 4, hits: 4 },
        "team2-2": { questions: 4, hits: 1 },
      })
    );
    booth.finish("m1", ["team1", "team2"]);
    expect(booth.outcome(rate!)).toEqual(["settled", "team1-1"]);
    expect(booth.outcome(hits!)).toEqual(["settled", "team1-1"]);
    expect(booth.read(short!)).toMatchObject({
      status: "void",
      outcome: { note: "能选的人题数都太少，排不了名次，押的都退回" },
    });
  });

  test("对局取消时没人押过的撤掉；赛事到时结束还没有结果的退回，正在打的等它打完", () => {
    const booth = bracket();
    const [gone, playing, waiting] = booth.open(
      { kind: "winner", matchId: "m2" },
      { kind: "winner", matchId: "m1" },
      { kind: "champion", stageId: "a" }
    );
    booth.change((record) => removeCEETournamentMatch(record, "m2"));
    expect(booth.record.predictions.map(({ id }) => id)).toEqual([playing!, waiting!]);
    expect(gone).toBe("p1");
    booth.begin("m1");
    booth.now = booth.record.info.endAt;
    expect(booth.read(playing!).status).toBe("closed");
    booth.finish("m1", ["team1", "team4"]);
    expect(booth.outcome(playing!)).toEqual(["settled", "team1"]);
    expect(booth.read(waiting!)).toMatchObject({
      status: "void",
      outcome: { note: "赛事结束时还没有结果，押的都退回" },
    });
    expect(booth.openCode({ kind: "champion", stageId: "a" })).toBe("PREDICTION_EXISTS");
    expect(countOpenCEETournamentPredictions(booth.record, booth.now)).toBe(0);
  });

  test("有了结果的不能删", () => {
    const booth = bracket();
    const [id, other] = booth.open({ kind: "winner", matchId: "m1" }, custom());
    booth.begin("m1");
    booth.finish("m1", ["team1", "team4"]);
    const remove = (target: string) =>
      booth.change((record) => removeCEETournamentPrediction(record, booth.stats, target));
    expect(codeOf(() => remove(id!))).toBe("PREDICTION_SETTLED");
    remove(other!);
    expect(booth.record.predictions.map((entry) => entry.id)).toEqual([id!]);
  });
});

test("选手只能押自己赢，自己上场的比分与数据不能押；主办方不能押由他公布结果的", () => {
  const booth = bracket();
  const ids = booth.open(
    { kind: "winner", matchId: "m1" },
    { kind: "score", matchId: "m1", margin: 5 },
    { kind: "statLine", matchId: "m1", metric: "hits", memberId: "team4-1", line: 3.5 },
    { kind: "totalLine", metric: "hits", memberId: "team1-1", line: 3.5 },
    { kind: "champion", stageId: "a" },
    { kind: "pickem", stageId: "a", cut: 2, perfect: 0, winless: 0 },
    custom()
  );
  const limits = (memberId: string | null, manage = false) =>
    ids.map((id) =>
      limitCEETournamentPrediction(booth.record, booth.read(id), { memberId, manage })
    );
  expect(limits(null)).toEqual(ids.map(() => null));
  expect(limits("team1-1")).toEqual([["team1"], [], [], [], ["team1"], null, null]);
  // 队友的数据可以押，别的场次、别队的数据随便押。
  expect(limits("team1-2")).toEqual([["team1"], [], [], null, ["team1"], null, null]);
  expect(limits("team2-1")).toEqual([null, null, null, null, ["team2"], null, null]);
  expect(limits("host", true)).toEqual([null, null, null, null, null, null, []]);
});

describe("钱包", () => {
  /** 两个自定义预测，互不相干。 */
  const table = () => {
    const booth = bracket();
    const [first, second] = booth.open(
      custom({ options: ["甲", "乙", "丙"] }),
      custom({ title: "谁先掉线" })
    );
    const answer = (id: string, winners: string[] | null) =>
      booth.change((record) =>
        answerCEETournamentPrediction(record, id, winners && { winners, note: null }, booth.now)
      );
    return { booth, first: first!, second: second!, answer };
  };

  test("押对的按彩池分，每个选项都垫着底；押错归零，作废退回", () => {
    const { booth, first, answer } = table();
    booth.bet("小赢", first, "0", 100);
    booth.bet("大户", first, "1", 300);
    const entry = booth.market().get(first)!;
    expect([...entry.pools.values()].map(({ amount }) => amount)).toEqual([200, 400, 100]);
    expect(entry.backers).toBe(2);
    expect(["小赢", "大户"].map((name) => booth.balance(name))).toEqual([900, 700]);
    answer(first, ["0"]);
    // 总池 700，押中的那一份 200：一百变三百五。
    expect(["小赢", "大户"].map((name) => booth.balance(name))).toEqual([1_250, 700]);
    answer(first, []);
    expect(["小赢", "大户"].map((name) => booth.balance(name))).toEqual([1_000, 1_000]);
  });

  test("几个选项都押对时平分彩池，但至少拿回本金", () => {
    const { booth, first, answer } = table();
    booth.bet("大户", first, "0", 1_000);
    booth.bet("小赢", first, "1", 10);
    answer(first, ["0", "1"]);
    expect(booth.balance("大户")).toBe(1_000);
    expect(booth.balance("小赢")).toBe(1_000 - 10 + Math.floor((10 * 1_310) / (2 * 110)));
  });

  test("只能加注不能改押，不能押得比余额多；截止之后不收", () => {
    const { booth, first, second } = table();
    booth.bet("我", first, "0", 400);
    expect(booth.betCode("我", first, "1", 10)).toBe("BET_PLACED");
    booth.bet("我", first, "0", 500);
    expect(booth.wallets.get("我")!.bets).toEqual([
      { predictionId: first, option: "0", stake: 900 },
    ]);
    expect(booth.betCode("我", second, "0", 101)).toBe("BALANCE_SHORT");
    expect(booth.betCode("我", second, "9", 10)).toBe("INVALID_BET");
    expect(booth.betCode("我", second, "0", 10, ["1"])).toBe("BET_NOT_ALLOWED");
    expect(booth.betCode("我", "p99", "0", 10)).toBe("PREDICTION_NOT_FOUND");
    booth.now += HOUR;
    expect(booth.betCode("我", second, "0", 10)).toBe("PREDICTION_CLOSED");
  });

  test("主办方改了公布的结果就重算，花掉的会变成欠着", () => {
    const { booth, first, second, answer } = table();
    booth.bet("我", first, "0", 1_000);
    answer(first, ["0"]);
    const won = booth.balance("我");
    expect(won).toBe(Math.floor((1_000 * 1_300) / 1_100));
    booth.bet("我", second, "0", won);
    answer(first, ["1"]);
    expect(booth.balance("我")).toBe(-won);
    expect(booth.betCode("我", second, "0", 10)).toBe("BALANCE_SHORT");
  });

  test("预测删掉、押的选项没了，都当没押过", () => {
    const { booth, second } = table();
    booth.bet("我", second, "0", 600);
    booth.change((record) => removeCEETournamentPrediction(record, booth.stats, second));
    expect(booth.balance("我")).toBe(1_000);

    const other = new Booth(tournamentWithTeams(4));
    const seeds = (...teams: string[]) => stageOf("a", "single", [seedsOf(teams)], { size: 2 });
    other.stages(seeds(...TEAMS));
    const [champion] = other.open({ kind: "champion", stageId: "a" });
    other.bet("我", champion!, "team4", 300);
    other.stages(seeds("team1", "team2", "team3"));
    expect(other.balance("我")).toBe(1_000);
    other.bet("我", champion!, "team1", 200);
    expect(other.balance("我")).toBe(800);
  });

  test("出线竞猜可以只挑一部分、随时改；挑多了、重复了不收，清空就算没参加", () => {
    const booth = new Booth(tournamentWithTeams(4));
    booth.stages(stageOf("s", "swiss", [seedsOf(TEAMS)], { wins: 2, losses: 2 }));
    const [id] = booth.open({ kind: "pickem", stageId: "s", cut: 2, perfect: 1, winless: 1 });
    const code = (picks: Partial<CEETournamentPicks>) => codeOf(() => booth.pick("我", id!, picks));
    expect(code({ advance: ["team1", "team2"] })).toBe("INVALID_PICKS");
    expect(code({ advance: ["team1"], perfect: ["team1"] })).toBe("INVALID_PICKS");
    expect(code({ winless: ["team9"] })).toBe("INVALID_PICKS");
    expect(booth.betCode("我", id!, "team1", 10)).toBe("INVALID_BET");
    booth.pick("我", id!, { perfect: ["team1"] });
    booth.pick("我", id!, { advance: ["team2"] });
    expect(booth.wallets.get("我")!.picks).toEqual([
      { predictionId: id!, picks: { ...NOTHING, advance: ["team2"] } },
    ]);
    booth.pick("我", id!, {});
    expect(booth.wallets.get("我")!.picks).toEqual([]);
  });

  test("每天只能捡一次钱，按北京时间换日", () => {
    const { booth } = table();
    booth.claim("我");
    expect(booth.balance("我")).toBe(1_100);
    // 开赛时刻是北京时间早上八点。
    booth.now = NOW + 16 * HOUR - 1;
    expect(codeOf(() => booth.claim("我"))).toBe("ALREADY_CLAIMED");
    booth.now += 1;
    booth.claim("我");
    expect(booth.balance("我")).toBe(1_200);
  });

  test("财富榜按身家排：没有结果的下注也算在内，身家一样的名次相同", () => {
    const { booth, first, second, answer } = table();
    booth.bet("押着", first, "0", 400);
    booth.claim("捡过");
    booth.bet("输了", second, "1", 200);
    booth.bet("赢了", second, "0", 100);
    booth.claim("也捡过");
    answer(second, ["0"]);
    const ranked = [...rankCEETournamentPurses(booth.market(), booth.wallets).values()];
    expect(ranked.map(({ name, rank, worth }) => [name, rank, worth])).toEqual([
      ["赢了", 1, 1_000 - 100 + Math.floor((100 * 500) / 200)],
      ["捡过", 2, 1_100],
      ["也捡过", 2, 1_100],
      ["押着", 4, 1_000],
      ["输了", 5, 800],
    ]);
    expect(ranked.map(({ purse }) => [purse.won, purse.settled])).toEqual([
      [1, 1],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 1],
    ]);
  });
});
