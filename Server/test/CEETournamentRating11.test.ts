import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replayCEETournamentPlay } from "../src/application/tournament/CEETournamentMatches";
import {
  loadCEETournamentRatingWindow,
  readCEETournamentRatingWindow,
  type CEETournamentRatingWindow,
} from "../src/config/env/Tournament";
import {
  blankCEETournamentStats,
  packCEETournamentLines,
  rateCEETournament,
  sumCEETournamentStats,
  totalCEETournamentStats,
  unpackCEETournamentLines,
} from "../src/shared/CEETournamentStats";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  QUICK,
  withScoring,
  type ArenaClient,
  type ArenaCup,
} from "./support/CEETournamentArena";

let arena: CEETournamentArena | undefined;
afterEach(() => {
  arena?.finish();
  arena = undefined;
});

type Options = { rating11?: CEETournamentRatingWindow };
async function setup() {
  const options: Options = {};
  const table = (arena = new CEETournamentArena(options));
  const cup = await openCup(table, { rules: withScoring(QUICK) });
  return { options, table, cup };
}

async function reconnect(table: CEETournamentArena, cup: ArenaCup, matchId: string) {
  const [owner, a, b] = [cup.owner, ...cup.teams.flat()].map((client) =>
    table.client(client.userId)
  );
  for (const client of [owner, a, b]) await client.enter(cup, matchId);
  return { owner, a, b };
}

async function play(
  table: CEETournamentArena,
  { owner, a, b }: Record<"owner" | "a" | "b", ArenaClient>,
  base = 100
) {
  for (const id of [base + 1, base + 101]) {
    table.answers = [id];
    await owner.start();
    await a.guess(id);
    await b.guess(...MISS);
  }
  await table.advance(1_000);
}

async function viewer(table: CEETournamentArena, cup: ArenaCup, panel: "stats" | "predictions") {
  const fan = table.client("观众");
  await fan.send("cee.tournament.open", { tournamentId: cup.id });
  await fan.send("cee.tournament.panel", { panel });
  return fan;
}

async function bet(table: CEETournamentArena, cup: ArenaCup, matchId: string) {
  const tournamentId = cup.id;
  const memberId = cup.memberId("选手1之1");
  await cup.owner.send("cee.tournament.predictionCreate", {
    tournamentId,
    specs: [
      { kind: "statLine", matchId, metric: "rating", memberId, line: 1.6 },
      { kind: "totalLine", metric: "rating", memberId, line: 1.1 },
    ],
  });
  const fan = await viewer(table, cup, "predictions");
  for (const { id } of fan.predictions!.predictions) {
    await fan.send("cee.tournament.bet", {
      tournamentId,
      predictionId: id,
      option: "over",
      stake: 100,
    });
  }
  return fan;
}

describe("按届启用 Rating1.1", () => {
  test("发布设置从独立文件读取，缺失兼容原有环境，损坏或冲突不能静默换版", () => {
    const dir = mkdtempSync(join(tmpdir(), "rating-window-"));
    const file = join(dir, "setting");
    const raw = "ABCD2345@1700000000000";
    const window = readCEETournamentRatingWindow(raw);
    try {
      expect(loadCEETournamentRatingWindow(undefined, file)).toBeUndefined();
      expect(loadCEETournamentRatingWindow(raw, file)).toEqual(window);
      writeFileSync(file, raw);
      expect(loadCEETournamentRatingWindow(undefined, file)).toEqual(window);
      expect(loadCEETournamentRatingWindow(raw, file)).toEqual(window);
      expect(() => loadCEETournamentRatingWindow(raw + "-1700000000100", file)).toThrow("不一致");
      for (const value of ["", "invalid", raw + "\n"]) {
        writeFileSync(file, value);
        expect(() => loadCEETournamentRatingWindow(undefined, file)).toThrow("赛事 Rating");
      }
      expect(() => loadCEETournamentRatingWindow(undefined, dir)).toThrow("读取失败");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("默认关闭，只接受明确的赛事编号和固定的起止时刻", () => {
    expect(readCEETournamentRatingWindow(" ")).toBeUndefined();
    expect(() => readCEETournamentRatingWindow("ABCD2345@1700000000000", 1699999999999)).toThrow(
      "已生效"
    );
    expect(() =>
      readCEETournamentRatingWindow("ABCD2345@1700000000000-1700000000100", 1700000000001)
    ).toThrow("已生效");
    expect(readCEETournamentRatingWindow("ABCD2345@1700000000000-1700000000100")).toEqual({
      tournamentId: "ABCD2345",
      from: 1700000000000,
      until: 1700000000100,
    });
    for (const raw of [
      "*",
      "ABCD2345",
      "ABCD2345@1",
      "ABCD2345@1700000000000-1699999999999",
      "ABCD0000@1700000000000",
    ])
      expect(() => readCEETournamentRatingWindow(raw)).toThrow("赛事 Rating");
  });

  test("四项贡献与协作次数完整往返，缺观测的历史行不拼成零次，传输中没有逐手判据", () => {
    const raw = {
      ...blankCEETournamentStats(),
      memberId: "a",
      entrantId: "red",
      questions: 3,
      rating: 1,
    };
    const units = { resultUnits: 3, progressUnits: 3, speedUnits: 3, setupUnits: 3 };
    const older = { ...raw, rating11: units };
    const row = {
      ...raw,
      rating11: { ...units, opportunities: 2, disciplineQuestions: 3, conflicts: 1 },
    };
    const lines = [raw, older, row];
    expect(unpackCEETournamentLines(packCEETournamentLines(lines))).toEqual(lines);
    expect(sumCEETournamentStats([row, row]).rating11).toMatchObject({
      opportunities: 4,
      disciplineQuestions: 6,
      conflicts: 2,
    });
    expect(sumCEETournamentStats([row, older]).rating11).not.toHaveProperty("conflicts");
    expect(() => sumCEETournamentStats([row, raw])).toThrow("混用");
  });

  test("只重放指定赛事，原单场与整届预测、排名、钱包、奖项和存盘保持不变", async () => {
    const { options, table, cup } = await setup();
    const matchId = await openMatch(cup);
    const fan = await bet(table, cup, matchId);
    const [a, b] = cup.teams.flat();
    await play(table, { owner: cup.owner, a, b });
    const target = { tournamentId: cup.id, matchId };
    const before = await fan.send("cee.tournament.matchStats", target);
    const previous = unpackCEETournamentLines(before.stats!.lines);
    expect(previous.every((row) => !row.rating11)).toBe(true);
    expect(fan.predictions!.predictions.map((p) => p.status)).toEqual(["settled", "settled"]);
    const original = structuredClone({
      stats: table.disk.stats,
      events: table.disk.events,
      wallets: table.disk.wallets,
    });
    const stars = fan.tournament!.stars;
    await table.advance(10);
    options.rating11 = { tournamentId: cup.id, from: table.now };
    await table.restart();
    const watched = await viewer(table, cup, "predictions");
    const after = await watched.send("cee.tournament.matchStats", target);
    const next = unpackCEETournamentLines(after.stats!.lines);
    expect(next.every((row) => row.rating11 && rateCEETournament(row) === row.rating)).toBe(true);
    expect(next.map((row) => row.rating)).not.toEqual(previous.map((row) => row.rating));
    const winner = cup.memberId("选手1之1");
    const firstRating = (lines: typeof next) =>
      lines.find((row) => row.memberId === winner)!.rating;
    expect(firstRating(previous)).toBeGreaterThan(1.6);
    expect(firstRating(next)).toBeLessThan(1.6);
    expect(watched.predictions!.predictions[0].winners).toEqual(["over"]);
    expect(watched.wallet).toEqual(fan.wallet);
    expect(watched.predictions).toEqual(fan.predictions);
    expect(watched.tournament!.stars).toEqual(stars);
    expect((await watched.send("cee.tournament.matchLog", target)).match.stats).toEqual(
      after.stats
    );
    await watched.send("cee.tournament.panel", { panel: "stats" });
    expect(watched.stats!.matches[0].lines).toEqual(after.stats!.lines);
    await table.restart("crash");
    const again = await viewer(table, cup, "predictions");
    expect((await again.send("cee.tournament.matchStats", target)).stats).toEqual(after.stats);
    expect(again.wallet).toEqual(fan.wallet);
    expect(again.predictions).toEqual(fan.predictions);
    expect({
      stats: table.disk.stats,
      events: table.disk.events,
      wallets: table.disk.wallets,
    }).toEqual(original);
    options.rating11 = { tournamentId: "ABCD2345", from: table.now };
    await table.restart();
    const other = await viewer(table, cup, "stats");
    expect(other.stats!.matches[0].lines).toEqual(before.stats!.lines);
    expect(table.store.calls.events ?? 0).toBe(0);
  });

  test("重放暂不可读时不混发旧榜，也不重写原统计；恢复后能完整重试", async () => {
    const { options, table, cup } = await setup();
    const matchId = await openMatch(cup);
    const [a, b] = cup.teams.flat();
    await play(table, { owner: cup.owner, a, b });
    const original = structuredClone(table.disk.stats);
    options.rating11 = { tournamentId: cup.id, from: table.now };
    await table.restart("shutdown", (op) => op === "events");
    const fan = table.client("观众");
    expect(await fan.code("cee.tournament.open", { tournamentId: cup.id })).toBe(
      "TOURNAMENT_UNAVAILABLE"
    );
    expect(fan.stats).toBeUndefined();
    expect(table.disk.stats).toEqual(original);
    expect(table.takeErrors().some((message) => message.includes("赛事读取失败"))).toBe(true);
    table.store.fails = () => false;
    const back = await viewer(table, cup, "stats");
    const rows = unpackCEETournamentLines(back.stats!.matches[0].lines);
    expect(rows.every((line) => line.rating11)).toBe(true);
    expect(table.disk.stats).toEqual(original);
    expect(table.disk.events.has(matchId)).toBe(true);
  });

  test("结算前不暴露评分，回放只给当时放行的反馈，并保留提交时刻、同步轮和禁猜", async () => {
    const table = (arena = new CEETournamentArena());
    const cup = await openCup(table, {
      rules: (rules) => ({
        ...rules,
        clues: ["gender"],
        scoring: { ...rules.scoring, bans: { every: 1, onOvertime: false, betweenGames: true } },
      }),
    });
    const matchId = await openMatch(cup);
    const [a, b] = cup.teams.flat();
    table.answers = [101];
    await cup.owner.start();
    const at = table.now;
    await a.guess(201);
    expect(cup.owner.match!.stats).toBeNull();
    await table.advance(1_100);
    await a.guess(202, 101);
    await b.guess(...MISS);
    await table.advance(1);
    const saved = await table.store.load(cup.id);
    const events = await table.store.events(matchId);
    const match = saved!.record.matches.find((row) => row.id === matchId)!;
    const play = replayCEETournamentPlay(match, events, true);
    const rating = play.tally[0].rating11!;
    expect(rating.syncMode).toBe(false);
    expect(rating.guesses[0]).toMatchObject({
      createdAt: at,
      syncRound: 1,
      banned: false,
      feedback: { popularity: { comparison: "?" }, tags: [], extraTags: [], sharedAppearances: [] },
    });
    expect(rating.guesses[1]).toMatchObject({
      createdAt: at + 1_100,
      banned: true,
      feedback: null,
    });
    expect(rating.guesses[2]).toMatchObject({ correct: true, feedback: null });
    expect(replayCEETournamentPlay(match, events).tally[0].rating11).toBeUndefined();
  });

  test("同届旧场按旧预测结算，新场和整届按新版结算，重启后保持各自结果", async () => {
    const { options, table, cup } = await setup();
    const oldId = await openMatch(cup, {
      contest: {
        mode: "exhibition",
        stageId: null,
        sides: [
          { name: "甲", memberIds: [cup.memberId("选手1之1")] },
          { name: "乙", memberIds: [cup.memberId("选手2之1")] },
        ],
      },
    });
    const newId = await openMatch(cup, { clients: [] });
    const tournamentId = cup.id;
    const memberId = cup.memberId("选手1之1");
    await cup.owner.send("cee.tournament.predictionCreate", {
      tournamentId,
      specs: [
        { kind: "statLine", matchId: oldId, metric: "rating", memberId, line: 1.6 },
        { kind: "statLine", matchId: newId, metric: "rating", memberId, line: 1.6 },
        { kind: "totalLine", metric: "rating", memberId, line: 1.1 },
      ],
    });
    const [a, b] = cup.teams.flat();
    await play(table, { owner: cup.owner, a, b });
    options.rating11 = { tournamentId, from: table.now };
    await table.restart();
    const players = await reconnect(table, cup, newId);
    const fan = await viewer(table, cup, "predictions");
    await play(table, players, 300);
    expect(fan.predictions!.predictions.map((p) => p.winners)).toEqual([
      ["over"],
      ["under"],
      ["under"],
    ]);
    for (const matchId of [oldId, newId]) {
      const { stats } = await fan.send("cee.tournament.matchStats", { tournamentId, matchId });
      expect(unpackCEETournamentLines(stats!.lines).every((row) => row.rating11)).toBe(true);
    }
    await table.restart("crash");
    const back = await viewer(table, cup, "predictions");
    expect(back.predictions).toEqual(fan.predictions);
  });

  test("新版下打完 BO3，直播、分局、数据榜和重新读库相同，回滚不追改已结算预测", async () => {
    const { options, table, cup } = await setup();
    const matchId = await openMatch(cup, { draft: { bestOf: 3 } });
    await bet(table, cup, matchId);
    const target = { tournamentId: cup.id, matchId };
    const window = { tournamentId: cup.id, from: table.now };
    options.rating11 = window;
    await table.restart();
    const players = await reconnect(table, cup, matchId);
    const fan = await viewer(table, cup, "predictions");
    await play(table, players);
    expect(
      unpackCEETournamentLines(players.owner.match!.stats!.lines).every((row) => row.rating11)
    ).toBe(true);
    await players.owner.rule({ kind: "nextGame", game: 2 });
    await play(table, players, 300);
    const { stats } = await fan.send("cee.tournament.matchStats", target);
    expect(stats).toEqual(players.owner.match!.stats);
    expect(stats!.games).toHaveLength(2);
    const unpack = (
      sheet: NonNullable<typeof stats>["games"][number] | NonNullable<typeof stats>
    ) => ({ lines: unpackCEETournamentLines(sheet.lines) });
    const total = totalCEETournamentStats([unpack(stats!)]);
    const split = totalCEETournamentStats(stats!.games.map(unpack));
    expect(total.map((row) => row.rating)).toEqual(split.map((row) => row.rating));
    expect(table.disk.stats.get(matchId)!.text).not.toContain("rating11");
    expect(fan.predictions!.predictions.map((p) => p.status)).toEqual(["settled", "settled"]);
    await table.restart();
    const check = await viewer(table, cup, "predictions");
    expect((await check.send("cee.tournament.matchStats", target)).stats).toEqual(stats);
    expect(check.wallet).toEqual(fan.wallet);
    expect(check.predictions).toEqual(fan.predictions);
    options.rating11 = { ...window, until: table.now };
    await table.restart();
    const rollback = await viewer(table, cup, "predictions");
    const legacy = await rollback.send("cee.tournament.matchStats", target);
    expect(unpack(legacy.stats!).lines.every((row) => !row.rating11)).toBe(true);
    expect(rollback.predictions!.predictions[0].winners).toEqual(["under"]);
    expect(rollback.wallet).toEqual(fan.wallet);
    expect(rollback.predictions).toEqual(fan.predictions);
    expect(rollback.tournament!.stars).toEqual(check.tournament!.stars);
  });
});
