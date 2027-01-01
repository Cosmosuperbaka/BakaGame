import { describe, expect, test } from "bun:test";
import { Value } from "@sinclair/typebox/value";
import {
  CEETournamentEventSchema,
  type CEETournamentEvent,
} from "../src/domain/tournament/CEETournamentEvents";
import {
  ceeTournamentActiveSeats,
  ceeTournamentEntrantStatus,
  ceeTournamentPlayDeadline,
  ceeTournamentUnitOf,
  copyCEETournamentPlay,
  createCEETournamentPlay,
  isCEETournamentBenched,
  isCEETournamentBetweenGames,
} from "../src/domain/tournament/CEETournamentPlay";
import {
  applyCEETournamentEvent,
  canCEETournamentGuess,
  ceeTournamentPlayProblem,
  requireCEETournamentAction,
  requireCEETournamentGuess,
} from "../src/domain/tournament/CEETournamentPlayFlow";
import { readCEETournamentTally } from "../src/domain/tournament/CEETournamentTally";
import { judgeCEEGuess } from "../src/domain/CEERound";
import type { CEETournamentFrozen } from "../src/domain/tournament/CEETournamentRecord";
import type { CEETournamentScoring } from "../src/shared/CEETournament";
import {
  TOURNAMENT_NOW as NOW,
  tournamentCharacter as character,
  tournamentFrozen,
  tournamentRules,
} from "./support/CEETournamentRecords";
import { codeOf } from "./support/CodeOf";

/** 编号的百位就是作品系列；九百号段查不到归属。 */
const franchiseOf = (id: number) => {
  const key = Math.floor(id / 100);
  return key === 9 ? null : { id: `f${key}`, name: `系列${key}` };
};

const JUDGES = ["裁判1", "裁判2"];

/** 一场对局：每一步先过检查再应用，和线上的次序一致；顺带记下事件供重放。 */
class Match {
  readonly play;
  readonly events: CEETournamentEvent[] = [];
  now = NOW;
  constructor(
    entrants: number,
    players: number,
    { maxAttempts = 3, ...scoring }: Partial<CEETournamentScoring> & { maxAttempts?: number } = {},
    changes: Partial<CEETournamentFrozen> = {}
  ) {
    const rules = tournamentRules({ scoring, settings: { maxAttempts, timeLimit: 60 } });
    this.play = createCEETournamentPlay(
      "m1",
      tournamentFrozen(entrants, players, { rules, ...changes }),
      NOW
    );
  }
  emit(event: CEETournamentEvent) {
    this.events.push(event);
    applyCEETournamentEvent(this.play, event);
  }
  start(answerId: number, waived: string | null = null) {
    requireCEETournamentAction(this.play, "start");
    this.emit({
      type: "started",
      at: this.now,
      answer: character(answerId),
      franchise: franchiseOf(answerId),
      by: JUDGES,
      waived,
      ...(this.play.frozen.rules.scoring.bans?.every === 1 && { independentBans: true as const }),
    });
  }
  guess(seatId: string, characterId: number) {
    requireCEETournamentGuess(this.play, seatId, characterId);
    const { answer, settings } = this.play.room.round!;
    this.emit({
      type: "guessed",
      at: this.now,
      seatId,
      ...judgeCEEGuess(character(characterId), answer, settings),
      franchise: franchiseOf(characterId),
    });
  }
  /** 一题打完：每方依次提交给定的角色，次数用完或猜中为止。 */
  question(answerId: number, guesses: Record<string, number[]>) {
    this.start(answerId);
    for (const [seatId, ids] of Object.entries(guesses))
      for (const id of ids) this.guess(seatId, id);
    expect(this.play.question!.phase).toBe("settled");
  }
}
const scoresOf = ({ play }: Match) => play.series.game.scores.map((entry) => entry.score);
const NO_CLINCH = { mode: "matchPoint", target: 3, clinch: false } as const;
/** 三次都猜错，且不碰任何系列。 */
const MISS = [901, 902, 903];
const [A, B] = ["team1-1", "team2-1"] as const;

describe("赛事对局：计分", () => {
  test("关闭血战后首位命中立即结题，同系列照计，其他方不能继续提交", () => {
    const rules = tournamentRules({ settings: { nonstopMode: false } });
    const match = new Match(2, 1, {}, { rules });
    match.start(101);
    match.guess(B, 102);
    match.guess(A, 101);
    expect(match.play.question!.phase).toBe("settled");
    expect(scoresOf(match)).toEqual([3, 1]);
    expect(canCEETournamentGuess(match.play, B)).toBe(false);
  });

  test("每题每方只取最好的一次：猜中三分，同系列一分，两者不叠加", () => {
    const match = new Match(2, 1);
    match.question(101, { [A]: [102, 101], [B]: [103, 104, 105] });
    expect(scoresOf(match)).toEqual([3, 1]);
  });

  test("查不到系列的题没有同系列分；作废的题不计分也不锁系列", () => {
    const match = new Match(2, 1);
    match.question(950, { [A]: [951, 952, 953], [B]: MISS });
    expect(scoresOf(match)).toEqual([0, 0]);
    match.start(101);
    match.guess(A, 201);
    match.emit({ type: "voided", note: "题目有误", by: JUDGES, at: match.now });
    expect(match.play.question).toMatchObject({ phase: "voided", number: 2 });
    expect(match.play.bans.locked.team1).toEqual([]);
    expect(ceeTournamentPlayProblem(match.play, "start")).toBeNull();
  });

  test("加时里同系列不得分，数据里的摆动也不动；猜中的一方照常涨", () => {
    const swings = ({ play }: Match) =>
      readCEETournamentTally("m1", play.tally, (seatId) => seatId, {
        same: [],
        rest: [],
      }).lines.map(({ swing }) => swing);
    const regular = new Match(2, 1);
    regular.question(201, { [A]: [202, 901, 902], [B]: MISS });
    expect(swings(regular)).toEqual([0.5, -0.5]);

    const match = new Match(2, 1, { win: { mode: "questions", count: 1 } });
    match.question(101, { [A]: MISS, [B]: MISS });
    match.question(201, { [A]: [202, 901, 902], [B]: MISS });
    expect(match.play.question!.overtime).toBe(true);
    expect(swings(match)).toEqual([0, 0]);
    match.question(301, { [A]: [302, 901, 902], [B]: [301] });
    expect(swings(match)).toEqual([-0.5, 0.5]);
  });

  test("在副本上接着打，原来那一份连同选手数据都停在原处", () => {
    const [match, next] = [new Match(2, 1), new Match(2, 1)];
    match.question(101, { [A]: [101], [B]: MISS });
    next.question(201, { [A]: MISS, [B]: [201] });
    const copy = copyCEETournamentPlay(match.play);
    for (const event of next.events) applyCEETournamentEvent(copy, event);
    const hits = (play: typeof copy) =>
      readCEETournamentTally("m1", play.tally, (seatId) => seatId, {
        same: [],
        rest: [],
      }).lines.map((line) => line.hits);
    expect(hits(copy)).toEqual([1, 1]);
    expect(hits(match.play)).toEqual([1, 0]);
    expect(scoresOf(match)).toEqual([3, 0]);
  });

  test("到赛点后再猜中才赢下这一局；三局两胜打满两胜为止", () => {
    const win = { mode: "matchPoint", target: 3, clinch: true } as const;
    const match = new Match(2, 1, { win }, { bestOf: 3 });
    const winGame = (seat: string, other: string, base: number) => {
      match.question(base, { [seat]: [base], [other]: MISS });
      expect(isCEETournamentBetweenGames(match.play)).toBe(false);
      match.question(base + 1, { [seat]: [base + 1], [other]: MISS });
    };
    winGame(A, B, 101);
    expect(match.play.series).toMatchObject({ number: 1, wins: [1, 0], ranking: null });
    expect(isCEETournamentBetweenGames(match.play)).toBe(true);
    expect(codeOf(() => match.start(301))).toBe("INVALID_PHASE");
    requireCEETournamentAction(match.play, "nextGame");
    match.emit({ type: "gameStarted", by: JUDGES, at: match.now });
    winGame(B, A, 301);
    match.emit({ type: "gameStarted", by: JUDGES, at: match.now });
    winGame(B, A, 401);
    expect(match.play.series).toMatchObject({ ranking: [["team2"], ["team1"]], wins: [1, 2] });
    expect(isCEETournamentBetweenGames(match.play)).toBe(false);
    expect(codeOf(() => match.start(501))).toBe("INVALID_PHASE");
  });

  test("名次线上打平的几方加赛，其余的坐在场外看，不能再猜", () => {
    const seats = ["team3-1", "team4-1"] as const;
    const match = new Match(4, 1, { win: { mode: "questions", count: 1 } }, { cuts: [1] });
    match.question(101, { [A]: [101], [B]: [101], [seats[0]]: MISS, [seats[1]]: MISS });
    expect(match.play.series.game).toMatchObject({
      phase: "overtime",
      contenders: ["team1", "team2"],
    });
    expect(isCEETournamentBenched(match.play, "team3")).toBe(true);
    match.start(201);
    expect(ceeTournamentActiveSeats(match.play)).toEqual([A, B]);
    expect(canCEETournamentGuess(match.play, seats[0])).toBe(false);
    expect(codeOf(() => match.guess(seats[0], 201))).toBe("CANNOT_GUESS");
    match.guess(B, 201);
    for (const id of MISS) match.guess(A, id);
    expect(match.play.series).toMatchObject({
      ranking: [["team2"], ["team1"], ["team3", "team4"]],
      wins: [0, 1, 0, 0],
    });
  });

  test("总计时只算答题中的时间：出题间隙、暂停和作废的题都不算", () => {
    const match = new Match(2, 1, { win: { mode: "clock", minutes: 1 } });
    const spend = (ms: number) => (match.now += ms);
    match.start(101);
    spend(20_000);
    match.emit({ type: "paused", at: match.now });
    spend(300_000);
    match.emit({ type: "resumed", by: JUDGES, waived: null, at: match.now });
    spend(10_000);
    match.guess(A, 101);
    for (const id of MISS) match.guess(B, id);
    expect(match.play.series.game).toMatchObject({ usedMs: 30_000, phase: "regulation" });
    spend(500_000);
    match.start(201);
    spend(40_000);
    match.emit({ type: "voided", note: "题目有误", by: JUDGES, at: match.now });
    expect(match.play.series.game.usedMs).toBe(30_000);
    match.start(301);
    spend(30_000);
    for (const id of MISS) match.guess(A, id);
    for (const id of MISS) match.guess(B, id);
    expect(match.play.series).toMatchObject({
      ranking: [["team1"], ["team2"]],
      game: { usedMs: 60_000 },
    });
  });
});

describe("赛事对局：每题的结果", () => {
  const outcomesOf = ({ play }: Match) =>
    play.question!.outcomes.map(({ kind, attempt, gain }) => [kind, attempt, gain]);

  test("写明第几次猜中、加了几分；同系列有分才说，一次没猜的与猜错的分开", () => {
    const match = new Match(4, 1);
    const [third, fourth] = ["team3-1", "team4-1"];
    match.start(101);
    expect(outcomesOf(match)).toEqual([]);
    for (const id of [102, 101]) match.guess(A, id);
    for (const id of [103, 901, 902]) match.guess(B, id);
    for (const id of MISS) match.guess(third, id);
    for (let left = 3; left > 0; left -= 1) {
      match.now += 60_000;
      match.emit({ type: "elapsed", at: match.now, offline: [] });
    }
    expect(match.play.question!.phase).toBe("settled");
    expect(match.play.question!.outcomes.map(({ entrantId }) => entrantId)).toEqual([
      "team1",
      "team2",
      "team3",
      fourth.slice(0, -2),
    ]);
    expect(outcomesOf(match)).toEqual([
      ["exact", 2, 3],
      ["franchise", null, 1],
      ["miss", null, 0],
      ["idle", null, 0],
    ]);
  });

  test("同系列没得分的只说没猜中：规则不给分、猜的是已锁系列、打在加时里都一样", () => {
    const free = new Match(2, 1, { franchisePoints: 0 });
    free.question(101, { [A]: [102, 901, 902], [B]: MISS });
    expect(outcomesOf(free)).toEqual([
      ["miss", null, 0],
      ["miss", null, 0],
    ]);

    const locked = new Match(2, 1);
    locked.question(101, { [A]: [101], [B]: MISS });
    locked.question(102, { [A]: [103, 901, 902], [B]: MISS });
    expect(outcomesOf(locked)[0]).toEqual(["miss", null, 0]);

    const extra = new Match(2, 1, { win: { mode: "questions", count: 1 } });
    extra.question(101, { [A]: MISS, [B]: MISS });
    expect(extra.play.question!.overtime).toBe(false);
    extra.question(201, { [A]: [202, 901, 902], [B]: [201] });
    expect(extra.play.question!.overtime).toBe(true);
    expect(outcomesOf(extra)).toEqual([
      ["miss", null, 0],
      ["exact", 1, 0],
    ]);
  });

  test("加赛里不上场的没有结果；作废的题谁都没有", () => {
    const seats = ["team3-1", "team4-1"] as const;
    const match = new Match(4, 1, { win: { mode: "questions", count: 1 } }, { cuts: [1] });
    match.question(101, { [A]: [101], [B]: [101], [seats[0]]: MISS, [seats[1]]: MISS });
    match.start(201);
    match.guess(B, 201);
    match.emit({ type: "voided", note: "题目有误", by: JUDGES, at: match.now });
    expect(outcomesOf(match)).toEqual([]);
    match.question(301, { [A]: MISS, [B]: [301] });
    expect(match.play.question!.outcomes.map(({ entrantId }) => entrantId)).toEqual([
      "team1",
      "team2",
    ]);
  });
});

describe("赛事对局：作答", () => {
  test("同队共用次数，重复猜同一个角色被拦下且不扣次数", () => {
    const match = new Match(2, 2);
    match.start(101);
    match.guess(A, 201);
    expect(codeOf(() => match.guess("team1-2", 201))).toBe("CHARACTER_REPEATED");
    match.guess(B, 201);
    match.guess("team1-2", 202);
    expect(ceeTournamentUnitOf(match.play, "team1")!.attempts).toBe(2);
    match.guess(A, 203);
    expect(ceeTournamentEntrantStatus(match.play, "team1")).toBe("exhausted");
    expect(codeOf(() => match.guess(A, 204))).toBe("CANNOT_GUESS");
    match.guess("team2-2", 101);
    expect(ceeTournamentEntrantStatus(match.play, "team2")).toBe("solved");
    expect(codeOf(() => match.guess(B, 204))).toBe("INVALID_PHASE");
  });

  test("猜已锁的系列照样扣一次、不计同系列分，但答案本身可以猜中", () => {
    const match = new Match(2, 1);
    match.question(501, { [A]: [101, 201, 301], [B]: MISS });
    expect(match.play.bans.locked).toEqual({ team1: ["f1", "f2", "f3"], team2: [] });
    match.start(102);
    match.guess(A, 103);
    expect([...match.play.question!.marks.values()]).toEqual([
      { entrantId: "team1", franchise: "f1", banned: true, attempt: 1, elapsedMs: 0 },
    ]);
    expect(ceeTournamentUnitOf(match.play, "team1")!.attempts).toBe(1);
    match.guess(A, 104);
    match.guess(A, 105);
    match.guess(B, 103);
    match.guess(B, 102);
    expect(scoresOf(match)).toEqual([0, 3]);
    match.question(106, { [A]: [106], [B]: MISS });
    expect(scoresOf(match)).toEqual([3, 3]);
  });

  test("每题独立 BP 只锁本方，本题内队友共用，猜中始终计分，下题重新给线索", () => {
    const bans = { every: 1, onOvertime: false, betweenGames: false };
    const match = new Match(2, 2, { bans });
    match.start(101);
    match.guess(A, 102);
    expect(match.play.question!.shownBans.locked).toEqual({ team1: ["f1"], team2: [] });
    match.guess("team1-2", 103);
    match.guess(B, 103);
    match.guess(A, 101);
    match.guess(B, 901);
    match.guess(B, 902);
    const { shots } = match.play.tally[0]!;
    expect(shots[0]).toMatchObject({ franchise: true, attempt: 1 });
    expect(shots[1]).toMatchObject({ franchise: false, closeness: 0, attempt: 2 });
    expect(shots[2]).toMatchObject({ franchise: true, attempt: 1 });
    expect(shots[3]).toMatchObject({ correct: true, attempt: 3 });
    expect(scoresOf(match)).toEqual([3, 1]);
    expect(match.play.question!.shownBans.locked.team1).toEqual([]);
    match.start(104);
    match.guess(A, 102);
    expect([...match.play.question!.marks.values()][0]!.banned).toBe(false);
    match.emit({ type: "voided", note: "作废", by: JUDGES, at: match.now });
    expect(match.play.question!.shownBans.locked.team1).toEqual([]);
    match.start(105);
    match.guess(A, 103);
    expect([...match.play.question!.marks.values()][0]!.banned).toBe(false);
  });

  test("每题独立 BP 在暂停和日志恢复后照旧，旧版开题不追溯屏蔽", () => {
    const bans = { every: 1, onOvertime: false, betweenGames: true };
    const match = new Match(2, 1, { bans });
    match.start(101);
    match.guess(A, 201);
    match.emit({ type: "paused", at: match.now });
    match.emit({ type: "resumed", at: match.now, by: JUDGES, waived: null });
    const restored = new Match(2, 1, { bans });
    const legacy = new Match(2, 1, { bans });
    for (const event of match.events) {
      expect(Value.Check(CEETournamentEventSchema, event)).toBe(true);
      restored.emit(structuredClone(event));
      const old = structuredClone(event);
      if (old.type === "started") delete old.independentBans;
      expect(Value.Check(CEETournamentEventSchema, old)).toBe(true);
      legacy.emit(old);
    }
    for (const game of [restored, legacy]) {
      game.guess(A, 202);
      game.guess(B, 901);
      game.guess(B, 902);
      expect(game.play.question!.shownBans.locked.team2).toEqual([]);
      expect([...game.play.question!.marks.values()].map((mark) => mark.banned)).toEqual([
        false,
        game === restored,
        false,
        false,
      ]);
    }
  });

  test("每两题清空仍在结题后锁系列，第二题结束时清空", () => {
    const bans = { every: 2, onOvertime: false, betweenGames: false };
    const match = new Match(2, 1, { bans });
    for (const id of [101, 102, 103]) {
      match.question(id, { [A]: [201, 202, id], [B]: MISS });
      const banned = [...match.play.question!.marks.values()].map((mark) => mark.banned);
      expect(banned.slice(0, 2)).toEqual([id === 102, id === 102]);
    }
  });

  test("对外显示的作品 BP 停在开题那一刻，下一题开题才更新；手动清空立即生效", () => {
    const match = new Match(2, 1);
    match.question(101, { [A]: [101], [B]: MISS });
    expect(match.play.bans.locked.team1).toEqual(["f1"]);
    expect(match.play.question!.shownBans.locked.team1).toEqual([]);
    match.start(201);
    expect(match.play.question!.shownBans.locked.team1).toEqual(["f1"]);
    expect(ceeTournamentPlayProblem(match.play, "resetBans")).toContain("答题中");
    match.emit({ type: "voided", note: "题目有误", by: JUDGES, at: match.now });
    match.emit({ type: "bansReset", by: JUDGES, at: match.now });
    expect(match.play.question!.shownBans.locked.team1).toEqual([]);
    expect(ceeTournamentPlayProblem(match.play, "resetBans")).toContain("还没有锁定");
  });

  test("作品 BP 可以关掉，也可以设成进加时或换局时清空", () => {
    const locked = (match: Match) => match.play.bans.locked.team1;
    const off = new Match(2, 1, { bans: null });
    off.question(101, { [A]: [102, 101], [B]: MISS });
    expect(locked(off)).toEqual([]);
    off.question(103, { [A]: [104, 905, 906], [B]: MISS });
    expect(scoresOf(off)).toEqual([4, 0]);

    const tie = { [A]: [101], [B]: [101] };
    const overtime = (onOvertime: boolean) => {
      const bans = { every: null, onOvertime, betweenGames: false };
      const match = new Match(2, 1, { win: { mode: "questions", count: 1 }, bans });
      match.question(101, tie);
      expect(match.play.series.game.phase).toBe("overtime");
      return locked(match);
    };
    expect([overtime(true), overtime(false)]).toEqual([[], ["f1"]]);

    const games = (betweenGames: boolean) => {
      const bans = { every: null, onOvertime: false, betweenGames };
      const match = new Match(2, 1, { win: NO_CLINCH, bans }, { bestOf: 3 });
      match.question(101, { [A]: [101], [B]: MISS });
      match.emit({ type: "gameStarted", by: JUDGES, at: match.now });
      return locked(match);
    };
    expect([games(true), games(false)]).toEqual([[], ["f1"]]);
  });
});

describe("赛事对局：计时与暂停", () => {
  test("到时按在线人数扣次；整队掉线也按一人扣，不会一直等下去", () => {
    const match = new Match(2, 2, { maxAttempts: 4 });
    match.start(101);
    expect(ceeTournamentPlayDeadline(match.play)).toBe(NOW + 60_000);
    match.now = NOW + 60_000;
    match.emit({ type: "elapsed", at: match.now, offline: ["team2-1", "team2-2"] });
    expect(ceeTournamentUnitOf(match.play, "team1")!.attempts).toBe(2);
    expect(ceeTournamentUnitOf(match.play, "team2")!.attempts).toBe(1);
    match.now += 60_000;
    match.emit({ type: "elapsed", at: match.now, offline: ["team2-1"] });
    expect(ceeTournamentEntrantStatus(match.play, "team1")).toBe("exhausted");
    match.now += 60_000;
    match.emit({ type: "elapsed", at: match.now, offline: [] });
    expect(match.play.question!.phase).toBe("settled");
    expect(ceeTournamentPlayDeadline(match.play)).toBeNull();
  });

  test("暂停冻结剩余时间并拦下猜测，继续后原样接上", () => {
    const match = new Match(2, 1);
    match.start(101);
    match.now += 20_000;
    match.guess(A, 201);
    match.now += 10_000;
    match.emit({ type: "paused", at: match.now });
    expect(ceeTournamentPlayDeadline(match.play)).toBeNull();
    expect(codeOf(() => match.guess(A, 202))).toBe("MATCH_PAUSED");
    match.now += 500_000;
    match.emit({ type: "resumed", by: JUDGES, waived: null, at: match.now });
    expect(ceeTournamentUnitOf(match.play, "team1")!.deadlineAt).toBe(match.now + 50_000);
    expect(ceeTournamentUnitOf(match.play, "team2")!.deadlineAt).toBe(match.now + 30_000);
  });

  test("暂停中作废当前题会一并解除暂停", () => {
    const match = new Match(2, 1);
    match.start(101);
    match.emit({ type: "paused", at: match.now });
    match.emit({ type: "voided", note: "题目有误", by: JUDGES, at: match.now });
    expect(match.play.pause).toBeNull();
    expect(ceeTournamentPlayProblem(match.play, "start")).toBeNull();
  });
});

describe("赛事对局：重放", () => {
  /** 猜测编号每次随机生成，比较前换成次序。 */
  const snapshot = (match: Match["play"]) => {
    const order = new Map(
      (match.room.round?.guesses ?? []).map((guess, index) => [guess.id, index])
    );
    const plain = JSON.stringify(match, (key, value: unknown) =>
      key === "id" && typeof value === "string" && order.has(value)
        ? order.get(value)
        : value instanceof Map
          ? [...value].map(([entry, item]) => [order.get(entry as string) ?? entry, item])
          : key === "round" && value
            ? { ...value, id: "round" }
            : value
    );
    return JSON.parse(plain) as unknown;
  };

  test("事件原样重放得到同一个状态，且每条都符合落盘格式", () => {
    const bans = { every: 3, onOvertime: true, betweenGames: false };
    const match = new Match(
      2,
      2,
      { win: { ...NO_CLINCH, clinch: true }, bans, maxAttempts: 5 },
      { bestOf: 3 }
    );
    match.question(101, { [A]: [101], [B]: [...MISS, 904, 905] });
    match.start(201);
    match.guess("team1-2", 205);
    match.now += 30_000;
    match.emit({ type: "paused", at: match.now });
    match.now += 5_000;
    match.emit({ type: "resumed", by: JUDGES, waived: null, at: match.now });
    match.now += 60_000;
    match.emit({ type: "elapsed", at: match.now, offline: ["team2-2"] });
    match.guess(A, 201);
    for (const id of [206, 207, 208, 209]) match.guess(B, id);
    match.emit({ type: "xray", on: true, by: ["导播1"], at: match.now });
    match.emit({ type: "gameStarted", by: JUDGES, at: match.now });
    match.start(301);
    match.guess(B, 302);

    const stored = JSON.parse(JSON.stringify(match.events)) as CEETournamentEvent[];
    for (const event of stored) expect(Value.Check(CEETournamentEventSchema, event)).toBe(true);
    const replayed = createCEETournamentPlay("m1", match.play.frozen, NOW);
    for (const event of stored) applyCEETournamentEvent(replayed, event);
    expect(snapshot(replayed)).toEqual(snapshot(match.play));
    expect(replayed).toMatchObject({ usedAnswers: [101, 201, 301], xray: true });
    expect(replayed.series.number).toBe(2);
  });
});
