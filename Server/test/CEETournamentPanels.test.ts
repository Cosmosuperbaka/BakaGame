import { afterEach, describe, expect, test } from "bun:test";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  unpackCEETournamentLines,
  type CEETournamentPackedLine,
  type CEETournamentBetSpec,
  type CEETournamentStatsView,
} from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  openPlaying,
  QUICK,
  settle,
  SITE_ADMIN,
  withScoring,
  type ArenaClient,
  type ArenaCup,
  type ArenaCupOptions,
} from "./support/CEETournamentArena";
import { HOUR, TOURNAMENT_NOW } from "./support/CEETournamentRecords";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});
const setup = () => (arena = new CEETournamentArena());
/** 彩池与大厅把一秒里的变化并成一次推送。 */
const MERGE = 1_000;

/** 打开赛事并看着其中一页。 */
async function watch(client: ArenaClient, cup: ArenaCup, panel: "stats" | "predictions") {
  await client.send("cee.tournament.open", { tournamentId: cup.id });
  await client.send("cee.tournament.panel", { panel });
  return client;
}
/** 主办方开一批预测，返回它们的编号。 */
async function post(cup: ArenaCup, ...specs: CEETournamentBetSpec[]): Promise<string[]> {
  await cup.owner.send("cee.tournament.predictionCreate", { tournamentId: cup.id, specs });
  await cup.owner.send("cee.tournament.panel", { panel: "predictions" });
  return cup.owner.predictions!.predictions.slice(-specs.length).map(({ id }) => id);
}
const custom = (title: string, closeAt = arena.now + 600_000): CEETournamentBetSpec => ({
  kind: "custom",
  title,
  options: ["会", "不会"],
  closeAt,
});
/** 第一队两题拿下一局，第二队一直没猜中。 */
async function sweep(cup: ArenaCup, answers = [101, 201]) {
  const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
  for (const answer of answers) {
    arena.answers = [answer];
    await cup.owner.start();
    await b.guess(...MISS);
    await a.guess(answer);
  }
}
const quick = (options: ArenaCupOptions = {}) =>
  openCup(setup(), { rules: withScoring(QUICK), ...options });
const hitsOf = (lines: readonly CEETournamentPackedLine[]) =>
  unpackCEETournamentLines(lines).map(({ hits }) => hits);
const linesOf = (view: CEETournamentStatsView | null | undefined) =>
  view!.matches.map(({ matchId, questions, lines }) => ({
    matchId,
    questions,
    hits: hitsOf(lines),
  }));
const statusOf = (client: ArenaClient, id: string) =>
  client.predictions!.predictions.find((entry) => entry.id === id)!.status;

describe("赛事页另要的一页", () => {
  test("没打开赛事要不到；换一页、关掉赛事时收回上一页", async () => {
    const cup = await quick();
    const fan = arena.client("观众");
    expect(await fan.code("cee.tournament.panel", { panel: "stats" })).toBe("TOURNAMENT_NOT_OPEN");
    await watch(fan, cup, "stats");
    expect(fan.stats).toEqual({ tournamentId: cup.id, matches: [] });
    expect(fan.predictions).toBeUndefined();
    await fan.send("cee.tournament.panel", { panel: "predictions" });
    expect(fan.stats).toBeNull();
    expect(fan.predictions).toMatchObject({ tournamentId: cup.id, predictions: [], gamblers: 0 });
    expect(fan.wallet).toMatchObject({ balance: 1_000, claimable: true, rank: null, name: null });
    await fan.send("cee.tournament.close", {});
    expect([fan.predictions, fan.wallet]).toEqual([null, null]);
  });

  test("赛况不对外的赛事，外人两页都是空的，也不能参加", async () => {
    const cup = await quick({ info: { visibility: "members" } });
    const [id] = await post(cup, custom("会不会加时"));
    const fan = await watch(arena.client("观众"), cup, "stats");
    expect(fan.stats).toBeNull();
    await fan.send("cee.tournament.panel", { panel: "predictions" });
    expect([fan.predictions, fan.wallet]).toEqual([null, null]);
    const bet = { tournamentId: cup.id, predictionId: id!, option: "0", stake: 10 };
    expect(await fan.code("cee.tournament.bet", bet)).toBe("FORBIDDEN");
    const player = await watch(cup.teams[0]![0]!, cup, "predictions");
    expect(player.predictions!.predictions).toHaveLength(1);
  });
});

describe("赛事数据", () => {
  test("打完一场才进数据页，与赛果一起落库；重开之后还在，改判也不变", async () => {
    const cup = await quick();
    const matchId = await openMatch(cup);
    const fan = await watch(arena.client("观众"), cup, "stats");
    arena.answers = [101];
    await cup.owner.start();
    await cup.teams[0]![0]!.guess(101);
    // 正打着的一场只在对局页里看得到。
    expect(fan.stats!.matches).toEqual([]);
    expect(cup.owner.match!.stats).toBeNull();
    await cup.teams[1]![0]!.guess(...MISS);
    expect(cup.owner.match!.stats!.questions).toBe(1);
    arena.answers = [201];
    await cup.owner.start();
    await cup.teams[1]![0]!.guess(...MISS);
    await cup.teams[0]![0]!.guess(201);
    const played = [{ matchId, questions: 2, hits: [2, 0] }];
    expect(linesOf(fan.stats)).toEqual(played);
    expect(cup.owner.match!.stats).toEqual({ ...fan.stats!.matches[0]!, games: [] });

    await cup.owner.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: [[cup.entrantIds[1]!], [cup.entrantIds[0]!]],
      note: "开赛前已经弃权",
    });
    expect(linesOf(fan.stats)).toEqual(played);
    await arena.restart("crash");
    const again = await watch(arena.client("观众"), cup, "stats");
    expect(linesOf(again.stats)).toEqual(played);
    expect(again.tournament!.matches[0]!.result!.reason).toBe("awarded");
  });

  test("没开打就裁定的没有数据；表演赛有自己的数据，但不进赛事数据", async () => {
    const cup = await quick();
    const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
    const fan = await watch(arena.client("观众"), cup, "stats");
    const show = await openMatch(cup, {
      contest: {
        mode: "exhibition",
        stageId: null,
        sides: [
          { name: "甲", memberIds: [cup.memberId("选手1之1")] },
          { name: "乙", memberIds: [cup.memberId("选手2之1")] },
        ],
      },
    });
    await sweep(cup);
    expect(a.match!.id).toBe(show);
    expect(hitsOf(b.match!.stats!.lines)).toEqual([2, 0]);
    const matchId = await openMatch(cup);
    await cup.owner.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: cup.entrantIds.map((id) => [id]),
      note: "对手缺席",
    });
    expect(b.match).toMatchObject({ id: matchId, stats: null });
    expect(fan.stats!.matches).toEqual([]);
    const target = { tournamentId: cup.id, matchId };
    expect(await fan.send("cee.tournament.matchStats", target)).toEqual({ stats: null });
  });

  test("打到第二局起另分小局：对局里与单看一场时带着，数据页只有合计", async () => {
    const cup = await quick();
    const matchId = await openMatch(cup, { draft: { bestOf: 3 } });
    const target = { tournamentId: cup.id, matchId };
    const fan = await watch(arena.client("观众"), cup, "stats");
    await sweep(cup);
    expect(cup.owner.match!.stats).toMatchObject({ questions: 2, games: [] });
    expect(await fan.code("cee.tournament.matchStats", target)).toBe("MATCH_NOT_FINISHED");
    await cup.owner.rule({ kind: "nextGame", game: 2 });
    // 有人猜中之后才作废的一题，整场与这一局都不算。
    arena.answers = [501];
    await cup.owner.start();
    await cup.teams[0]![0]!.guess(501);
    await cup.owner.rule({ kind: "void", number: cup.owner.number, note: "题目有误" });
    await sweep(cup, [301, 401]);

    const { stats } = await fan.send("cee.tournament.matchStats", target);
    expect(stats).toEqual(cup.owner.match!.stats);
    expect(hitsOf(stats!.lines)).toEqual([4, 0]);
    expect(stats!.games.map(({ lines, ...game }) => ({ ...game, hits: hitsOf(lines) }))).toEqual([
      { game: 1, questions: 2, hits: [2, 0] },
      { game: 2, questions: 2, hits: [2, 0] },
    ]);
    expect(linesOf(fan.stats)).toEqual([{ matchId, questions: 4, hits: [4, 0] }]);
    expect(fan.stats!.matches[0]).not.toHaveProperty("games");
    await arena.restart("crash");
    expect(await arena.client().send("cee.tournament.matchStats", target)).toEqual({ stats });
  });

  test("赛况不对外的赛事，外人单要一场的数据也要不到", async () => {
    const cup = await quick({ info: { visibility: "members" } });
    const target = { tournamentId: cup.id, matchId: await openMatch(cup) };
    await sweep(cup);
    expect(await arena.client().code("cee.tournament.matchStats", target)).toBe("MATCH_NOT_FOUND");
    const { stats } = await cup.teams[1]![0]!.send("cee.tournament.matchStats", target);
    expect(hitsOf(stats!.lines)).toEqual([2, 0]);
  });
});

describe("立刻捡钱", () => {
  test("换人保留预测：已截止的最高项与未截止的高低项按替补表现结算，彩池和钱包可恢复", async () => {
    const cup = await quick({ rules: withScoring({ win: { mode: "questions", count: 1 } }) });
    const { owner, id: tournamentId } = cup;
    const matchId = await openMatch(cup);
    const originalId = cup.memberId("选手1之1");
    const rival = cup.memberId("选手2之1");
    const [top, line, winner, total, rating] = await post(
      cup,
      { kind: "statTop", matchId, metric: "hits", memberIds: [originalId, rival] },
      { kind: "statLine", matchId, metric: "hits", memberId: originalId, line: 0.5 },
      { kind: "winner", matchId },
      { kind: "totalTop", metric: "hits", memberIds: [originalId, rival] },
      { kind: "statTop", matchId, metric: "rating", memberIds: [originalId, rival] }
    );
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const other = await watch(arena.client("另一位"), cup, "predictions");
    const sub = await watch(arena.client("替补"), cup, "predictions");
    const bet = (who: ArenaClient, predictionId: string, option: string) =>
      who.send("cee.tournament.bet", { tournamentId, predictionId, option, stake: 100 });
    await bet(fan, top!, originalId);
    await bet(fan, line!, "over");
    await bet(fan, winner!, cup.entrantIds[0]!);
    await bet(fan, total!, originalId);
    await bet(other, top!, rival);
    // 另一项只有对手被押过。换掉零注候选也不能影响这笔钱或原有彩池。
    await bet(other, rating!, rival);
    await bet(sub, top!, originalId);
    // 上场后本人数据仍开放。押原选手的跟随席位，押其他人以及高低方向都不变。
    await bet(sub, line!, "under");
    await bet(sub, rating!, rival);
    await owner.send("cee.tournament.predictionClose", { tournamentId, predictionId: top! });
    const closedAt = arena.now;
    await arena.advance(MERGE);
    const ratingOptions = fan.predictions!.predictions.find(({ id }) => id === rating)!.options;
    expect(
      await owner.code("cee.tournament.substitute", {
        tournamentId,
        matchId,
        originalId,
        replacement: { memberId: rival },
        keepPredictions: true,
      })
    ).toBe("INVALID_LINEUP");
    expect(fan.wallet!.bets[0]!.option).toBe(originalId);
    await owner.send("cee.tournament.substitute", {
      tournamentId,
      matchId,
      originalId,
      replacement: { qqNumber: arena.qqOf(sub.userId!), label: "替补" },
      keepPredictions: true,
    });
    const actual = cup.memberId("替补");
    await arena.advance(MERGE);
    expect(fan.predictions!.predictions).toMatchObject([
      {
        id: top,
        status: "closed",
        closesAt: closedAt,
        spec: { memberIds: [actual, rival] },
        options: [
          { id: actual, backers: 2 },
          { id: rival, backers: 1 },
        ],
      },
      { id: line, status: "open", spec: { memberId: actual, line: 0.5 } },
      { id: winner, status: "open" },
      { id: total, spec: { memberIds: [originalId, rival] } },
      {
        id: rating,
        status: "open",
        options: [{ ...ratingOptions[0], id: actual }, ratingOptions[1]],
      },
    ]);
    expect(fan.wallet).toMatchObject({
      balance: 600,
      staked: 400,
      bets: [
        { predictionId: top, option: actual, stake: 100 },
        { predictionId: line, option: "over", stake: 100 },
        { predictionId: winner, option: cup.entrantIds[0] },
        { predictionId: total, option: originalId },
      ],
    });
    expect(other.wallet!.bets).toMatchObject([
      { predictionId: top, option: rival, stake: 100 },
      { predictionId: rating, option: rival, stake: 100 },
    ]);
    expect(sub.wallet).toMatchObject({
      bets: [
        { predictionId: top, option: actual, stake: 100 },
        { predictionId: line, option: "under", stake: 100 },
        { predictionId: rating, option: rival, stake: 100 },
      ],
      balance: 700,
    });
    expect(sub.wallet!.limits).toEqual({ [winner!]: [cup.entrantIds[0]!] });
    await sub.enter(cup, matchId);
    arena.answers = [101];
    await owner.start();
    await cup.teams[1]![0]!.guess(...MISS);
    await sub.guess(101);
    await arena.advance(MERGE);
    expect(fan.predictions!.predictions.slice(0, 2)).toMatchObject([
      { status: "settled", winners: [actual] },
      { status: "settled", winners: ["over"] },
    ]);
    expect(fan.wallet!.bets[0]!.payout).toBeGreaterThan(100);
    expect(sub.wallet!.bets[0]!.payout).toBe(fan.wallet!.bets[0]!.payout);
    expect(sub.wallet!.bets.slice(1).map(({ payout }) => payout)).toEqual([0, 0]);
    expect(other.wallet!.bets[0]!.payout).toBe(0);
    await arena.restart("crash");
    const restored = await watch(arena.client(fan.userId), cup, "predictions");
    expect(restored.wallet).toEqual(fan.wallet);
    expect(restored.predictions).toEqual(fan.predictions);
    const back = await watch(arena.client(sub.userId), cup, "predictions");
    expect(back.wallet).toEqual(sub.wallet);
  });

  test("保留只跟随本次换人，改派和撤销可继续承接，省略选项按原规则退款且不复活", async () => {
    const cup = await quick({ directors: 1, unit: "solo" });
    const matchId = await openMatch(cup);
    const { owner, id: tournamentId, entrantIds } = cup;
    const originalId = entrantIds[0]!;
    const target = { tournamentId, matchId, originalId };
    const [id] = await post(cup, {
      kind: "statTop",
      matchId,
      metric: "rating",
      memberIds: entrantIds,
    });
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const bet = (option: string) =>
      fan.send("cee.tournament.bet", { tournamentId, predictionId: id!, option, stake: 100 });
    await bet(originalId);
    const first = { memberId: cup.memberId("导播1") };
    const second = { qqNumber: arena.qqOf("临时"), label: "临时" };
    const keep = async (replacement: typeof first | typeof second | null) => {
      await owner.send("cee.tournament.substitute", {
        ...target,
        replacement,
        keepPredictions: true,
      });
      await arena.advance(MERGE);
    };
    await keep(first);
    await bet(first.memberId);
    await keep(second);
    expect(fan.wallet!.bets).toMatchObject([{ option: cup.memberId("临时"), stake: 200 }]);
    await keep(null);
    expect(fan.wallet!.bets).toMatchObject([{ option: originalId, stake: 200 }]);
    expect(fan.predictions!.predictions[0]).toMatchObject({
      status: "open",
      spec: { memberIds: entrantIds },
    });
    await owner.send("cee.tournament.substitute", { ...target, replacement: first });
    await arena.advance(MERGE);
    expect(fan.wallet).toMatchObject({
      balance: 1_000,
      bets: [{ option: originalId, payout: 200 }],
    });
    expect(statusOf(fan, id!)).toBe("void");
    await keep(null);
    expect(statusOf(fan, id!)).toBe("void");
    expect(fan.wallet!.balance).toBe(1_000);
  });

  test("多选整组加注、派奖与重启恢复都沿用同一份选择，管理者不能押自己出的题", async () => {
    const cup = await quick();
    const [id] = await post(cup, {
      kind: "custom",
      selection: "multiple",
      title: "哪些队会获奖",
      options: ["一队", "二队", "三队"],
      closeAt: arena.now + HOUR,
    });
    const target = { tournamentId: cup.id, predictionId: id! };
    const bet = { ...target, option: ["2", "0"], stake: 100 };
    expect(await cup.owner.code("cee.tournament.bet", bet)).toBe("BET_NOT_ALLOWED");
    const player = await watch(arena.web("多选"), cup, "predictions");
    await player.send("cee.tournament.bet", bet);
    expect(player.wallet!.bets).toEqual([
      { predictionId: id!, option: ["0", "2"], stake: 100, payout: null },
    ]);
    expect(player.predictions!.predictions[0]).toMatchObject({
      backers: 1,
      combinations: { total: 400, stakes: { "0,2": 100 } },
    });
    await cup.owner.send("cee.tournament.predictionAnswer", {
      ...target,
      answer: { winners: ["2", "0"], note: null },
    });
    await arena.advance(MERGE);
    expect(player.wallet!.bets[0]!.payout).toBe(200);
    await arena.restart("crash");
    const back = await watch(arena.web("多选"), cup, "predictions");
    expect(back.wallet).toEqual(player.wallet);
    expect(back.predictions!.predictions[0]!.spec).toMatchObject({ selection: "multiple" });
  });

  test("只有管理赛事的人能开、能公布；选项、彩池大家都看得到，余额只给本人", async () => {
    const cup = await quick();
    const [id] = await post(cup, custom("会不会加时"));
    const target = { tournamentId: cup.id, predictionId: id! };
    const [rich, poor, guest] = [arena.client("大户"), arena.web("小赢"), arena.client()];
    for (const client of [rich, poor, guest]) await watch(client, cup, "predictions");
    expect(guest.wallet).toBeNull();
    expect(guest.tournament!.predictions).toBe(1);
    expect(
      await rich.code("cee.tournament.predictionCreate", {
        tournamentId: cup.id,
        specs: [custom("我也开一个")],
      })
    ).toBe("FORBIDDEN");
    const answer = { winners: ["0"], note: null };
    expect(await rich.code("cee.tournament.predictionAnswer", { ...target, answer })).toBe(
      "FORBIDDEN"
    );
    // 等着公布的有几项只告诉能管理的人。
    expect(cup.owner.tournament!.unanswered).toBe(0);
    expect(await guest.code("cee.tournament.bet", { ...target, option: "0", stake: 10 })).toBe(
      "LOGIN_REQUIRED"
    );

    await rich.send("cee.tournament.bet", { ...target, option: "1", stake: 300 });
    // 本人马上看到，别人那里等合并后的一次推送。
    expect(rich.wallet).toMatchObject({ balance: 700, staked: 300, rank: 1 });
    expect(rich.predictions!.gamblers).toBe(1);
    expect(poor.predictions!.gamblers).toBe(0);
    await poor.send("cee.tournament.bet", { ...target, option: "0", stake: 100 });
    await arena.advance(MERGE);
    expect(guest.predictions!.predictions[0]!.options).toEqual([
      { id: "0", pool: 200, backers: 1 },
      { id: "1", pool: 400, backers: 1 },
    ]);
    expect(guest.predictions!.board.map(({ name, worth }) => [name, worth])).toEqual([
      ["昵称-大户", 1_000],
      ["昵称-小赢", 1_000],
    ]);
    expect(poor.wallet!.bets).toEqual([
      { predictionId: id!, option: "0", stake: 100, payout: null },
    ]);

    await cup.owner.send("cee.tournament.predictionClose", target);
    expect(cup.owner.tournament!.unanswered).toBe(1);
    for (const client of [guest, rich]) expect(client.tournament!.unanswered).toBe(0);
    await cup.owner.send("cee.tournament.predictionAnswer", { ...target, answer });
    expect(cup.owner.tournament!.unanswered).toBe(0);
    await arena.advance(MERGE);
    expect(guest.predictions!.predictions[0]).toMatchObject({ status: "settled", winners: ["0"] });
    expect(guest.tournament!.predictions).toBe(0);
    expect(poor.wallet).toMatchObject({ balance: 900 + 300, staked: 0, rank: 1 });
    expect(rich.wallet).toMatchObject({ balance: 700, rank: 2 });
    for (const text of guest.frames) {
      expect(text).not.toContain('"balance"');
      expect(text).not.toContain(arena.qqOf("大户"));
    }
  });

  test("对局开打就截止，打完自动结算；重开之后钱包还在", async () => {
    const cup = await quick();
    const matchId = await openMatch(cup);
    const [winner, questions] = await post(
      cup,
      { kind: "winner", matchId },
      { kind: "questions", matchId, line: 2.5 }
    );
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const bet = (predictionId: string, option: string) =>
      fan.code("cee.tournament.bet", { tournamentId: cup.id, predictionId, option, stake: 100 });
    expect(await bet(winner!, cup.entrantIds[0]!)).toBeNull();
    arena.answers = [101];
    await cup.owner.start();
    expect(await bet(questions!, "under")).toBe("PREDICTION_CLOSED");
    await arena.advance(MERGE);
    expect(statusOf(fan, winner!)).toBe("closed");
    await cup.teams[1]![0]!.guess(...MISS);
    await cup.teams[0]![0]!.guess(101);
    arena.answers = [201];
    await cup.owner.start();
    await cup.teams[1]![0]!.guess(...MISS);
    await cup.teams[0]![0]!.guess(201);
    await arena.advance(MERGE);
    expect(fan.wallet).toMatchObject({ balance: 1_050, bets: [{ payout: 150 }] });
    expect(fan.predictions!.predictions.map(({ winners }) => winners)).toEqual([
      [cup.entrantIds[0]!],
      ["under"],
    ]);
    expect(
      await cup.owner.code("cee.tournament.predictionRemove", {
        tournamentId: cup.id,
        predictionId: winner!,
      })
    ).toBe("PREDICTION_SETTLED");

    await arena.restart("crash");
    const again = await watch(arena.client("观众"), cup, "predictions");
    expect(again.wallet).toEqual(fan.wallet!);
  });

  test("收尾截止时仍无赛果就退款，重启后沿用，迟到的裁定按新赛果重算", async () => {
    const endAt = TOURNAMENT_NOW + HOUR;
    const cup = await quick({
      info: { endAt },
      rules: (rules) => ({ ...rules, settings: { ...rules.settings, timeLimit: 0 } }),
    });
    const matchId = await openMatch(cup, { draft: { endAt } });
    const [winner, champion] = await post(
      cup,
      { kind: "winner", matchId },
      { kind: "champion", stageId: "a" }
    );
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const target = { tournamentId: cup.id };
    for (const id of [winner!, champion!])
      await fan.send("cee.tournament.bet", {
        ...target,
        predictionId: id,
        option: cup.entrantIds[0]!,
        stake: 100,
      });
    await cup.owner.start();
    await arena.advance(HOUR + LIMITS.drainMs - 1);
    await arena.housekeep();
    expect(cup.owner.match!.phase).toBe("draining");
    expect(fan.tournament).toMatchObject({ phase: "finished", predictions: 0 });
    expect(fan.wallet).toMatchObject({ balance: 800, staked: 200 });
    expect(fan.predictions!.predictions.map(({ status }) => status)).toEqual(["closed", "closed"]);
    await arena.advance(1);
    await arena.housekeep();
    expect(cup.owner.match!.phase).toBe("closed");
    expect(fan.predictions!.predictions.map(({ status }) => status)).toEqual(["void", "void"]);
    expect(fan.wallet).toMatchObject({
      balance: 1_000,
      staked: 0,
      bets: [{ payout: 100 }, { payout: 100 }],
    });
    await arena.restart("crash");
    const back = await watch(arena.client("观众"), cup, "predictions");
    expect(back.wallet).toEqual(fan.wallet);
    expect(back.predictions).toEqual(fan.predictions);
    const owner = arena.client(cup.owner.userId);
    await owner.send("cee.tournament.matchAward", {
      ...target,
      matchId,
      ranking: cup.entrantIds.map((id) => [id]),
      note: "协商裁定",
    });
    await arena.advance(MERGE);
    expect(statusOf(back, winner!)).toBe("void");
    expect(statusOf(back, champion!)).toBe("settled");
    expect(back.wallet).toMatchObject({
      balance: 1_050,
      staked: 0,
      bets: [{ payout: 100 }, { payout: 150 }],
    });
  });

  test("打过的一场被站点管理员强行删掉：结算过的也作废，押的退回、赢的收回", async () => {
    const cup = await quick();
    const matchId = await openMatch(cup);
    const [winner] = await post(cup, { kind: "winner", matchId });
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const bet = { predictionId: winner!, option: cup.entrantIds[0]!, stake: 100 };
    await fan.send("cee.tournament.bet", { tournamentId: cup.id, ...bet });
    await sweep(cup);
    await arena.advance(MERGE);
    expect(fan.wallet).toMatchObject({ balance: 1_050, bets: [{ payout: 150 }] });
    const site = arena.client(SITE_ADMIN);
    const target = { tournamentId: cup.id, matchId, force: true };
    expect(await site.code("cee.tournament.matchRemove", target)).toBeNull();
    await arena.advance(MERGE);
    expect(fan.wallet!.balance).toBe(1_000);
    expect(statusOf(fan, winner!)).toBe("void");
  });

  test("选手可押本场比分、题数与个人数据，胜负、加注与自定义题限制照旧", async () => {
    const cup = await quick();
    const matchId = await openMatch(cup);
    const player = cup.teams[0]![0]!;
    const memberId = cup.memberId("选手1之1");
    const [winner, hits, asked, questions, score, other, top] = await post(
      cup,
      { kind: "winner", matchId },
      { kind: "statLine", matchId, metric: "hits", memberId, line: 2.5 },
      custom("会不会加时"),
      { kind: "questions", matchId, line: 7.5 },
      { kind: "score", matchId, margin: 2 },
      { kind: "statLine", matchId, metric: "hits", memberId: cup.memberId("选手2之1"), line: 1.5 },
      { kind: "statTop", matchId, metric: "hits", memberIds: [memberId, cup.memberId("选手2之1")] }
    );
    await watch(player, cup, "predictions");
    expect(player.wallet!.limits).toEqual({ [winner!]: [cup.entrantIds[0]!] });
    expect(cup.owner.wallet!.limits).toEqual({ [asked!]: [] });
    const bet = (client: ArenaClient, predictionId: string, option: string) =>
      client.code("cee.tournament.bet", { tournamentId: cup.id, predictionId, option, stake: 10 });
    expect(await bet(player, winner!, cup.entrantIds[1]!)).toBe("BET_NOT_ALLOWED");
    expect(await bet(player, hits!, "under")).toBeNull();
    expect(await bet(player, hits!, "under")).toBeNull();
    expect(await bet(player, hits!, "over")).toBe("BET_PLACED");
    expect(await bet(player, top!, cup.memberId("选手2之1"))).toBeNull();
    expect(await bet(player, other!, "under")).toBeNull();
    expect(await bet(player, questions!, "under")).toBeNull();
    expect(await bet(player, score!, "overtime")).toBeNull();
    expect(await bet(player, score!, "wide1")).toBe("BET_PLACED");
    expect(await bet(cup.owner, asked!, "0")).toBe("BET_NOT_ALLOWED");
    expect(await bet(player, winner!, cup.entrantIds[0]!)).toBeNull();
  });

  test("先押了再编进对面、或成了管理员的，那一注撤掉、本金回来；开打之后换队不再追", async () => {
    const cup = await quick();
    const matchId = await openMatch(cup);
    const [winner, asked] = await post(cup, { kind: "winner", matchId }, custom("会不会加时"));
    const [first, second] = cup.entrantIds as [string, string];
    const enlist = (client: ArenaClient, teamId: string | null) =>
      cup.owner.send("cee.tournament.rosterAdd", {
        tournamentId: cup.id,
        entries: [
          {
            qqNumber: arena.qqOf(client.userId!),
            label: client.userId!,
            grant: { staff: teamId ? [] : ["admin"], player: teamId !== null, teamId },
          },
        ],
      });
    const [turncoat, promoted, late] = ["换边", "管事", "后来"].map((name) =>
      arena.client(name)
    ) as [ArenaClient, ArenaClient, ArenaClient];
    const bet = (client: ArenaClient, predictionId: string, option: string) =>
      client.send("cee.tournament.bet", { tournamentId: cup.id, predictionId, option, stake: 100 });
    for (const client of [turncoat, promoted, late]) await watch(client, cup, "predictions");
    await bet(turncoat, winner!, second);
    await bet(promoted, winner!, first);
    await bet(promoted, asked!, "0");
    await bet(late, winner!, second);
    await enlist(turncoat, first);
    await enlist(promoted, null);
    await arena.advance(MERGE);
    expect(turncoat.wallet).toMatchObject({
      balance: 1_000,
      bets: [],
      limits: { [winner!]: [first] },
    });
    // 猜胜负的不归他公布，那一注留着。
    expect(promoted.wallet).toMatchObject({ balance: 900, bets: [{ predictionId: winner! }] });

    arena.answers = [101];
    await cup.owner.start();
    await enlist(late, first);
    await arena.advance(MERGE);
    expect(late.wallet).toMatchObject({ balance: 900, bets: [{ option: second }] });
    await arena.restart("crash");
    const back = await watch(arena.client(turncoat.userId), cup, "predictions");
    expect(back.wallet).toMatchObject({ balance: 1_000, bets: [] });
  });

  test("赛事通行证按阶段开，选好的能再改，参加了就有铜币", async () => {
    const cup = await quick({ teams: 4 });
    await cup.owner.send("cee.tournament.pickem", {
      tournamentId: cup.id,
      revision: cup.owner.tournament!.revision,
      pickem: { tiers: [1], stages: [{ stageId: "a", cut: 2, perfect: 0, winless: 0, pass: 1 }] },
    });
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const { id } = fan.predictions!.predictions[0]!;
    expect(fan.predictions).toMatchObject({ coin: { tiers: [1] }, killLine: 1_000 });
    expect(fan.wallet!.coin).toBeNull();
    const [first, second, third] = cup.entrantIds as [string, string, string];
    const pick = (advance: string[]) =>
      fan.code("cee.tournament.pick", {
        tournamentId: cup.id,
        predictionId: id,
        picks: { advance, perfect: [], winless: [] },
      });
    expect(await pick([first, second, third])).toBe("INVALID_PICKS");
    expect(await pick([first, second])).toBeNull();
    expect(await pick([third])).toBeNull();
    expect(fan.wallet!.picks).toEqual([
      {
        predictionId: id,
        picks: { advance: [third], perfect: [], winless: [] },
        right: null,
        passed: false,
      },
    ]);
    expect(fan.wallet!.coin).toBe("bronze");
    expect(fan.predictions!.predictions[0]!.options.map(({ backers }) => backers)).toEqual([
      0, 0, 1, 0,
    ]);
  });

  test("自定义的到点截止，不用等别的动静；提前截止与删除也马上推出去", async () => {
    const cup = await quick();
    const [soon, late] = await post(
      cup,
      custom("会不会加时", arena.now + 60_000),
      custom("谁先掉线")
    );
    const fan = await watch(arena.client("观众"), cup, "predictions");
    await arena.advance(60_000);
    await arena.housekeep();
    expect([soon, late].map((id) => statusOf(fan, id!))).toEqual(["closed", "open"]);
    const target = { tournamentId: cup.id, predictionId: late! };
    await cup.owner.send("cee.tournament.predictionClose", target);
    await arena.advance(MERGE);
    expect(statusOf(fan, late!)).toBe("closed");
    await cup.owner.send("cee.tournament.predictionRemove", target);
    await arena.advance(MERGE);
    expect(fan.predictions!.predictions.map(({ id }) => id)).toEqual([soon!]);
  });

  test("开赛之后每天捡一次钱；开赛之前、赛事结束都没得捡", async () => {
    const cup = await quick({ info: { startAt: TOURNAMENT_NOW + HOUR } });
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const target = { tournamentId: cup.id };
    expect(fan.wallet).toMatchObject({ balance: 1_000, claimable: false });
    expect(await fan.code("cee.tournament.claim", target)).toBe("TOURNAMENT_NOT_STARTED");
    await arena.advance(HOUR);
    await arena.housekeep();
    expect(fan.wallet!.claimable).toBe(true);
    await fan.send("cee.tournament.claim", target);
    expect(fan.wallet).toMatchObject({ balance: 1_100, claimable: false });
    expect(await fan.code("cee.tournament.claim", target)).toBe("ALREADY_CLAIMED");
    await arena.advance(24 * 3_600_000);
    await arena.housekeep();
    expect(fan.wallet!.claimable).toBe(true);
    arena.now = cup.owner.tournament!.info.endAt;
    await arena.housekeep();
    expect(fan.wallet!.claimable).toBe(false);
    expect(await fan.code("cee.tournament.claim", target)).toBe("TOURNAMENT_FINISHED");
  });

  test("下注有频率上限；没写进库的钱包稍后补写", async () => {
    const cup = await quick();
    const [id] = await post(cup, custom("会不会加时"));
    const fan = await watch(arena.client("观众"), cup, "predictions");
    const recover = arena.failWrites();
    const bet = () =>
      fan.code("cee.tournament.bet", {
        tournamentId: cup.id,
        predictionId: id!,
        option: "0",
        stake: 10,
      });
    const codes: Array<string | null> = [];
    for (let turn = 0; turn < 31; turn += 1) codes.push(await bet());
    expect(codes.filter((code) => code === null)).toHaveLength(30);
    expect(codes.at(-1)).toBe("RATE_LIMITED");
    await settle();
    expect(arena.takeErrors()[0]).toBe("赛事改动没写进数据库，稍后重试");
    recover();
    await arena.advance(60_000);
    arena.takeErrors();
    await arena.restart("crash");
    const again = await watch(arena.client("观众"), cup, "predictions");
    expect(again.wallet).toMatchObject({ balance: 700, staked: 300 });
  });

  test("没人开着这一页时不去算", async () => {
    const { cup } = await openPlaying(setup());
    const fan = arena.client("观众");
    await fan.send("cee.tournament.open", { tournamentId: cup.id });
    const { fired } = arena;
    await fan.send("cee.tournament.claim", { tournamentId: cup.id });
    await arena.advance(MERGE);
    expect(arena.fired).toBe(fired);
    expect(fan.wallet).toBeUndefined();
  });
});
