// 赛事在重启、写不进库与读不出来时的表现。
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { CEE_TOURNAMENT_RESUME_MS as RESUME } from "../src/application/tournament/CEETournamentMatches";
import { arrangeCEETournamentMatches } from "../src/domain/tournament/CEETournamentArrangement";
import { createStateSyncSender, STATE_BACKLOG_SHED_BYTES } from "../src/transport/StateSync";
import { decodeFrame } from "./StateSyncFixtures";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  openPlaying,
  ORGANIZER,
  QUICK,
  settle,
  withFlow,
  withScoring,
  type ArenaClient,
} from "./support/CEETournamentArena";
import {
  ANY_CREW,
  HOUR,
  matchDraft,
  nodeContest,
  tournamentInfo,
  tournamentWithTeams,
  withStages,
} from "./support/CEETournamentRecords";
import { seedsOf, stageOf } from "./support/CEETournamentSimulator";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});
const setup = () => (arena = new CEETournamentArena());
const playing = (options?: Parameters<typeof openPlaying>[1]) => openPlaying(setup(), options);
const RESUME_NOW = { kind: "resume", force: false } as const;

describe("赛事恢复：对局", () => {
  for (const kind of ["shutdown", "crash"] as const)
    test(`答题中${kind === "crash" ? "进程被杀" : "正常停机"}，重开后停在原处，停了多久都不算选手的时间`, async () => {
      const { cup, matchId, a, b } = await playing();
      await arena.advance(15_000);
      await a.guess(102);
      await arena.advance(5_000);
      await arena.restart(kind);
      arena.now += HOUR / 2;
      const [owner, again, other] = [cup.owner, a, b].map((old) => arena.client(old.userId)) as [
        ArenaClient,
        ArenaClient,
        ArenaClient,
      ];
      await owner.enter(cup, matchId);
      expect(owner.match).toMatchObject({ waitingFor: ["选手1之1", "选手2之1"] });
      expect(owner.match!.pause).not.toBeNull();
      for (const client of [again, other]) await client.enter(cup, matchId);
      // 正常停机停在停机那一刻；进程被杀时只知道最后一次作答的时刻，从那里算，不让选手吃亏。
      expect(again.match!.entrants[0]).toMatchObject({
        attempts: 1,
        remainingMs: kind === "crash" ? 60_000 : 55_000,
      });
      expect(again.match!.question!.guesses.map((guess) => guess.character!.id)).toEqual([102]);
      await owner.rule(RESUME_NOW);
      await arena.advance(RESUME);
      expect(await again.guessCode(102)).toBe("CHARACTER_REPEATED");
      await again.guess(101);
      await other.guess(...MISS);
      expect(owner.scores()).toEqual([3, 0]);
    });

  test("停机时比赛先停住：不再收作答，大家同时断开不算掉线，到时也不扣次", async () => {
    const { cup, matchId, a, b } = await playing();
    await arena.advance(58_000);
    arena.service.notifyShutdown();
    expect(a.match!.pause).toEqual({ resumeAt: null });
    expect(await a.guessCode(101)).toBe("MATCH_PAUSED");
    const frames = a.frames.length;
    b.disconnect();
    a.disconnect();
    await arena.advance(3_000);
    await arena.housekeep();
    expect(a.frames).toHaveLength(frames);
    await arena.restart();
    const owner = arena.client(cup.owner.userId);
    await owner.enter(cup, matchId);
    expect(owner.match!.entrants).toMatchObject([
      { attempts: 0, remainingMs: 2_000 },
      { attempts: 0, remainingMs: 2_000 },
    ]);
  });

  for (const autoStart of [false, true])
    test(`重启后作品系列还没推算好：${autoStart ? "自动进行的先不倒数" : "裁判点继续也不放行"}，算好才接着打`, async () => {
      let ready: Promise<void> = Promise.resolve();
      arena = new CEETournamentArena({
        franchiseOf: (id) => ready.then(() => ({ id: `f${id}`, name: `系列${id}` })),
      });
      const { cup, matchId, a, b } = await openPlaying(arena, { rules: withFlow({ autoStart }) });
      await arena.advance(10_000);
      const table = Promise.withResolvers<void>();
      ready = table.promise;
      await arena.restart();
      const owner = arena.client(cup.owner.userId);
      await owner.enter(cup, matchId);
      for (const { userId } of [a, b]) await arena.client(userId).enter(cup, matchId);
      await arena.advance(RESUME * 2);
      expect(owner.match!.pause).toEqual({ resumeAt: null });
      if (!autoStart) expect(await owner.ruleCode(RESUME_NOW)).toBe("INVALID_PHASE");
      table.resolve();
      await settle();
      if (!autoStart) await owner.rule(RESUME_NOW);
      expect(owner.match!.pause).toEqual({ resumeAt: arena.now + RESUME });
      await arena.advance(RESUME);
      expect(owner.match).toMatchObject({ pause: null, question: { number: 1 } });
    });

  test("重启后作品系列推算失败也照样放行，不会一直卡着", async () => {
    let broken = false;
    arena = new CEETournamentArena({
      franchiseOf: async () => {
        if (broken) throw new Error("推算失败");
        return null;
      },
    });
    const { cup, matchId, a, b } = await openPlaying(arena);
    broken = true;
    await arena.restart();
    const owner = arena.client(cup.owner.userId);
    await owner.enter(cup, matchId);
    for (const { userId } of [a, b]) await arena.client(userId).enter(cup, matchId);
    await owner.rule(RESUME_NOW);
    await arena.advance(RESUME);
    expect(owner.match!.pause).toBeNull();
  });

  test("两题之间重启：还没有人回来时先等，不会没人在场就开题", async () => {
    const { cup, matchId, a, b } = await playing();
    await a.guess(...MISS);
    await b.guess(...MISS);
    await arena.restart();
    const owner = arena.client(cup.owner.userId);
    await owner.enter(cup, matchId);
    expect(await owner.startCode()).toBe("MATCH_WAITING");
    for (const { userId } of [a, b]) await arena.client(userId).enter(cup, matchId);
    await owner.start();
  });

  test("重启时一时读不到日志：先请对方稍后再试，不当成记录损坏，读到后停在原处", async () => {
    const { cup, matchId } = await playing();
    await arena.advance(20_000);
    await arena.restart("crash", (operation) => operation === "events");
    const owner = arena.client(cup.owner.userId);
    const target = { tournamentId: cup.id, matchId };
    expect(await owner.code("cee.tournament.matchOpen", target)).toBe("TOURNAMENT_UNAVAILABLE");
    await owner.send("cee.tournament.open", { tournamentId: cup.id });
    expect(owner.tournament!.matches[0]).toMatchObject({ status: "live", begun: true });
    expect(new Set(arena.takeErrors())).toEqual(new Set(["赛事对局读取失败"]));
    arena.store.fails = () => false;
    await arena.housekeep();
    await owner.enter(cup, matchId);
    expect(owner.match).toMatchObject({ pause: { resumeAt: null }, question: { number: 1 } });
    expect(owner.match!.entrants[0]!.remainingMs).toBe(60_000);
  });

  test("过了收尾时间才重开：当前题作废，不能再开题，只等裁定", async () => {
    const { cup, matchId } = await playing();
    await arena.advance(0);
    await arena.restart("crash");
    await arena.advance(3 * HOUR);
    const owner = arena.client(cup.owner.userId);
    await owner.enter(cup, matchId);
    expect(owner.match).toMatchObject({ phase: "closed", question: { phase: "voided" } });
    expect(owner.match!.actions.start).toBe(false);
  });

  test("打完又没人看的对局不留在内存里，再打开或改判之后内容都还在", async () => {
    const { cup, matchId, owner, a, b } = await playing({ rules: withScoring(QUICK) });
    await a.guess(101);
    await b.guess(...MISS);
    arena.answers = [201];
    await owner.start();
    await a.guess(201);
    await b.guess(...MISS);
    expect(owner.match!.result).not.toBeNull();
    for (const client of [owner, a, b]) client.disconnect();
    await arena.housekeep();
    expect(arena.store.calls.events).toBeUndefined();
    const viewer = arena.client();
    await viewer.enter(cup, matchId);
    expect(arena.store.calls.events).toBe(1);
    expect(viewer.match).toMatchObject({ phase: "closed", question: { number: 2 } });
    expect(viewer.match!.result!.wins).toEqual([1, 0]);
    expect(viewer.match!.question!.guesses).toHaveLength(4);
    viewer.disconnect();
    await arena.housekeep();
    const [first, second] = cup.entrantIds as [string, string];
    const back = arena.client(owner.userId);
    await back.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: [[second], [first]],
      note: "申诉成立",
    });
    await back.enter(cup, matchId);
    expect(back.match!.result).toMatchObject({
      reason: "awarded",
      note: "申诉成立",
      wins: [1, 0],
      games: [{ scores: [6, 0] }],
    });
    expect(back.match!.question!.guesses).toHaveLength(4);
  });

  test("打完的对局要重放日志才能看，同一来源有次数上限；别处来的不受影响", async () => {
    const { cup, matchId, owner } = await playing();
    await owner.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: cup.entrantIds.map((entrantId) => [entrantId]),
      note: "对手弃赛",
    });
    for (const client of [owner, ...cup.teams.flat()]) client.disconnect();
    const visit = async (clientIp: string) => {
      await arena.housekeep();
      const viewer = arena.client(undefined, { clientIp });
      const target = { tournamentId: cup.id, matchId };
      const code = await viewer.code("cee.tournament.matchOpen", target);
      viewer.disconnect();
      return code;
    };
    let code: string | null = null;
    for (let round = 0; round < 100 && code === null; round += 1) code = await visit("203.0.113.7");
    expect(code).toBe("RATE_LIMITED");
    expect(await visit("203.0.113.8")).toBeNull();
    await arena.advance(60_000);
    expect(await visit("203.0.113.7")).toBeNull();
  });

  test("对局记录读不懂时只影响这一场，仍然可以裁定", async () => {
    const { cup, matchId } = await playing();
    await arena.advance(0);
    arena.disk.events.get(matchId)!.log[0] = "{}";
    await arena.restart("crash");
    expect(arena.takeErrors()).toEqual(["赛事对局读取失败，只能裁定赛果"]);
    const owner = arena.client(cup.owner.userId);
    await owner.enter(cup, matchId);
    expect(owner.match).toMatchObject({
      question: null,
      startBlock: "对局记录读不出来，只能裁定赛果",
    });
    const [first, second] = cup.entrantIds as [string, string];
    await owner.rule({ kind: "award", ranking: [[second], [first]], note: "记录损坏，协商判定" });
    expect(owner.match!.result!.ranking[0]).toEqual([second]);
  });
});

describe("赛事恢复：推送", () => {
  /** 走真实差量编码的一位观众；`stall` 让它的连接积压或恢复。 */
  function spectator() {
    let backlog = 0;
    const frames: { event: string; payload: { mode: "full" | "patch"; state?: unknown } }[] = [];
    const sender = createStateSyncSender(
      (frame) => frames.push(decodeFrame(frame) as (typeof frames)[number]),
      () => backlog
    );
    const viewer = arena.client(undefined, { send: sender.send, resetStateSync: sender.reset });
    const stall = (stalled: boolean) => (backlog = stalled ? STATE_BACKLOG_SHED_BYTES + 1 : 0);
    return { viewer, frames, stall };
  }

  test("连接积压时丢掉的对局画面，回落后由巡检补上，不必等到下一题", async () => {
    const { cup, matchId, a, b } = await playing();
    const { viewer, frames, stall } = spectator();
    await viewer.enter(cup, matchId);
    const opened = frames.length;
    stall(true);
    await a.guess(101);
    await b.guess(...MISS);
    expect(a.match!.question!.phase).toBe("settled");
    expect(frames).toHaveLength(opened);
    stall(false);
    await arena.housekeep();
    expect(frames.slice(opened)).toMatchObject([
      {
        event: "cee.tournament.match",
        payload: { mode: "full", state: { id: matchId, question: { phase: "settled" } } },
      },
    ]);
  });

  test("点进对局只重发对局那一份，赛事页接着走差量；重新打开赛事页也不连累对局", async () => {
    const { cup, matchId, a, b } = await playing();
    const { viewer, frames } = spectator();
    const target = { tournamentId: cup.id };
    const sent = () =>
      frames.splice(0).map(({ event, payload }) => `${event.split(".")[2]} ${payload.mode}`);
    await viewer.send("cee.tournament.open", target);
    await viewer.enter(cup, matchId);
    expect(sent()).toEqual(["self full", "state full", "match full"]);
    const patched = new Set(["match patch", "state patch"]);
    await a.guess(101);
    await b.guess(...MISS);
    expect(new Set(sent())).toEqual(patched);
    await viewer.send("cee.tournament.open", target);
    expect(sent()).toEqual(["self full", "state full"]);
    arena.answers = [102];
    await cup.owner.start();
    expect(new Set(sent())).toEqual(patched);
    await viewer.enter(cup, matchId);
    expect(sent()).toEqual(["match full"]);
  });

  test("给大厅推送出了错只记日志：不外抛、不拦住巡检，之后照常", async () => {
    const { cup } = await playing();
    const lobby = arena.client();
    await lobby.send("cee.tournament.lobbyOpen", {});
    const send = lobby.connection.send;
    lobby.connection.send = () => {
      throw new Error("推送失败");
    };
    const info = { ...cup.owner.tournament!.info, title: "改了名字" };
    const { revision } = cup.owner.tournament!;
    await cup.owner.send("cee.tournament.info", { tournamentId: cup.id, revision, info });
    await arena.advance(5_000);
    await arena.housekeep();
    expect(new Set(arena.takeErrors())).toEqual(new Set(["赛事推进失败，稍后重试"]));
    lobby.connection.send = send;
    await arena.housekeep();
    expect(lobby.lobby!.tournaments.map(({ title }) => title)).toEqual(["改了名字"]);
  });
});

describe("赛事恢复：写库", () => {
  test("写不进库时比赛照常进行，只有管理员看得到提示；恢复后补齐，重启不丢", async () => {
    const { cup, matchId, owner, a, b } = await playing();
    await arena.advance(0);
    const recover = arena.failWrites();
    await b.send("cee.tournament.open", { tournamentId: cup.id });
    await a.guess(102);
    await arena.advance(1);
    expect([owner.tournament!.unsaved, b.tournament!.unsaved]).toEqual([true, false]);
    await b.guess(MISS[0]!);
    await arena.advance(10_000);
    const failures = arena.takeErrors();
    expect(new Set(failures)).toEqual(new Set(["赛事改动没写进数据库，稍后重试"]));
    // 越等越久，不对着连不上的库猛试。
    expect(failures.length).toBeLessThan(6);
    recover();
    await arena.advance(30_000);
    expect(owner.tournament!.unsaved).toBe(false);
    await arena.restart("crash");
    const back = arena.client(owner.userId);
    await back.enter(cup, matchId);
    expect(back.match!.entrants.map((entrant) => entrant.attempts)).toEqual([1, 1]);
  });

  test("最后几步还没写进库时，打完的对局不收起来：再打开看得到全场，接着操作也不会漏写", async () => {
    const { cup, matchId, owner, a, b } = await playing({
      rules: withScoring(QUICK),
      directors: 1,
    });
    await a.guess(101);
    await b.guess(...MISS);
    await settle();
    const recover = arena.failWrites();
    arena.answers = [201];
    await owner.start();
    await a.guess(201);
    await b.guess(...MISS);
    for (const client of [owner, a, b]) client.disconnect();
    await arena.housekeep();
    const director = arena.client(cup.directors[0]!.userId);
    await director.enter(cup, matchId);
    expect(director.match).toMatchObject({ phase: "closed", question: { number: 2 } });
    await director.send("cee.tournament.xray", { on: true });
    director.disconnect();
    expect(new Set(arena.takeErrors())).toEqual(new Set(["赛事改动没写进数据库，稍后重试"]));
    recover();
    await arena.advance(60_000);
    // 写完了才收起来，读回来的与刚才看到的一样。
    await arena.housekeep();
    arena.store.calls.events = 0;
    const viewer = arena.client();
    await viewer.enter(cup, matchId);
    expect(arena.store.calls.events).toBe(1);
    expect(viewer.match).toMatchObject({ phase: "closed", question: { number: 2 } });
    expect(viewer.scores()).toEqual([6, 0]);
    expect(viewer.match!.question!.guesses).toHaveLength(4);
  });

  test("存不进库的改动当场失败：页面与后面的写入都停在原来那一份上", async () => {
    const cup = await openCup(setup());
    const rename = (title: string) => {
      const { id: tournamentId, revision, info } = cup.owner.tournament!;
      return cup.owner.code("cee.tournament.info", {
        tournamentId,
        revision,
        info: { ...info, title },
      });
    };
    const check = spyOn(arena.store, "check").mockImplementation(() => {
      throw new Error("格式不对");
    });
    expect(await rename("存不进去的名字")).toBe("CRASH 格式不对");
    expect(cup.owner.tournament!.info.title).toBe("夏季赛");
    check.mockRestore();
    expect(await rename("秋季赛")).toBeNull();
    await arena.restart("shutdown");
    const viewer = arena.client();
    await viewer.send("cee.tournament.open", { tournamentId: cup.id });
    expect(viewer.tournament!.info.title).toBe("秋季赛");
  });

  test("定名单与第一题写在同一个事务里：只写成一半的情形不会出现", async () => {
    const cup = await openCup(setup());
    const matchId = await openMatch(cup);
    await arena.advance(0);
    arena.failWrites();
    await cup.owner.start();
    await arena.advance(0);
    arena.takeErrors();
    await arena.restart("crash");
    const owner = arena.client(ORGANIZER);
    await owner.enter(cup, matchId);
    expect(owner.match).toMatchObject({ question: null, startBlock: "「队伍1」还没有人到场" });
    expect(arena.disk.events.size).toBe(0);
  });

  test("停机时写不进去要让排空失败，日志留下是哪些赛事，不再重试", async () => {
    const { cup, a } = await playing();
    await arena.advance(0);
    arena.failWrites();
    await a.guess(102);
    arena.service.notifyShutdown();
    const draining = Promise.allSettled([arena.service.drainPendingWrites()]);
    const fired = arena.fired;
    await arena.advance(3_000);
    expect(await draining).toMatchObject([{ status: "rejected" }]);
    expect(arena.fired).toBe(fired);
    expect(arena.contexts.at(-1)).toEqual({ tournaments: [cup.id] });
    expect(arena.takeErrors().at(-1)).toBe("停机时还有赛事改动没写进数据库");
  });

  test("超过停机期限的写入即使后来失败也不再访问数据库", async () => {
    const { cup, a } = await playing();
    await arena.advance(0);
    const gate = Promise.withResolvers<void>();
    const save = spyOn(arena.store, "save").mockImplementation(() => gate.promise);
    await a.guess(102);
    arena.service.notifyShutdown();
    const draining = Promise.allSettled([arena.service.drainPendingWrites()]);
    await arena.advance(3_000);
    const result = await draining;
    expect(arena.contexts.at(-1)).toEqual({ tournaments: [cup.id] });
    gate.reject(new Error("连接已关闭"));
    await arena.advance(60_000);
    arena.takeErrors();
    expect(save).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject([{ status: "rejected" }]);
  });

  test("正常排空后立即取消停机期限计时器", async () => {
    await playing();
    arena.service.notifyShutdown();
    await arena.service.drainPendingWrites();
    const fired = arena.fired;
    await arena.advance(60_000);
    expect(arena.fired).toBe(fired);
  });
});

describe("赛事恢复：读库", () => {
  test("读不懂与赛程推不出来的赛事只跳过它自己，日志写明是哪一处；别的照常打开", async () => {
    setup();
    await arena.advance(0);
    const teams = tournamentWithTeams(2);
    const entrantIds = teams.teams.map((team) => team.id);
    const staged = withStages(teams, stageOf("a", "single", [seedsOf(entrantIds)]));
    const [final] = arrangeCEETournamentMatches(
      staged,
      [{ match: matchDraft(nodeContest("a-u1-0")), crew: ANY_CREW }],
      arena.now,
      () => "final"
    ).matches;
    for (const id of ["cup", "stray", "torn"]) arena.plant({ ...staged, id, matches: [final!] });
    arena.tamper("stray", (record) => (record.stages = []));
    arena.tamper("torn", (record) => delete record.revision);
    await arena.restart("crash");
    expect(arena.contexts).toMatchObject([{ tournaments: [{ id: "torn" }, { id: "stray" }] }]);
    expect(JSON.stringify(arena.contexts)).not.toContain("account-");
    expect(arena.takeErrors()).toHaveLength(1);
    const guest = arena.client("路人");
    const open = (tournamentId: string) => guest.attempt("cee.tournament.open", { tournamentId });
    expect(await open("torn")).toMatchObject({ code: "TOURNAMENT_UNAVAILABLE" });
    expect(await open("cup")).toMatchObject({ ok: true });
    expect(guest.tournament?.id).toBe("cup");
    arena.takeErrors();
  });

  test("启动时库连不上：命令请对方稍后再试，别的玩法不受影响，连上后自动恢复", async () => {
    const cup = await openCup(setup());
    await arena.advance(0);
    await arena.restart("crash", () => true);
    const guest = arena.client("路人");
    const opening = guest.code("cee.tournament.open", { tournamentId: cup.id });
    await arena.advance(5_000);
    expect(await opening).toBe("TOURNAMENT_UNAVAILABLE");
    arena.takeErrors();
    arena.store.fails = () => false;
    await arena.housekeep();
    await guest.send("cee.tournament.open", { tournamentId: cup.id });
    expect(guest.tournament!.id).toBe(cup.id);
  });

  for (const recovery of ["巡检", "重启"])
    test(`删赛后分批清理失败时不会重现，${recovery}能接着清`, async () => {
      const { cup, matchId, owner } = await playing();
      await arena.advance(0);
      arena.store.fails = (operation) => operation === "purgeRemoved";
      await arena.service.admin.remove(cup.id);
      await arena.advance(0);
      expect(owner.tournament).toBeNull();
      expect(owner.match).toBeNull();
      expect(arena.disk.events.has(matchId)).toBe(true);
      expect(arena.takeErrors()).toEqual(["已删除赛事的附属数据清理失败，稍后重试"]);
      const target = { tournamentId: cup.id };
      expect(await arena.client().code("cee.tournament.open", target)).toBe("TOURNAMENT_NOT_FOUND");
      arena.store.fails = () => false;
      if (recovery === "重启") await arena.restart("crash");
      else await arena.housekeep();
      expect(arena.disk.events.has(matchId)).toBe(false);
      expect(await arena.service.admin.find(cup.id)).toBeNull();
    });

  test("删除已提交但回执丢失时重新核对库里的状态，旧页面也要撤回", async () => {
    const { owner, id: tournamentId } = await openCup(setup());
    const remove = arena.store.remove.bind(arena.store);
    spyOn(arena.store, "remove").mockImplementation(async (id) => {
      await remove(id);
      throw new Error("连接在提交后中断");
    });
    await owner.send("cee.tournament.remove", { tournamentId });
    expect(owner.tournament).toBeNull();
    expect(await arena.client().code("cee.tournament.open", { tournamentId })).toBe(
      "TOURNAMENT_NOT_FOUND"
    );
  });

  test("删除和回读都连不上时收起旧页面，恢复后按库里的实际结果重新打开", async () => {
    const { owner, id: tournamentId } = await openCup(setup());
    await arena.advance(0);
    arena.store.fails = (operation) => operation === "remove" || operation === "find";
    expect(await owner.code("cee.tournament.remove", { tournamentId })).toBe(
      "TOURNAMENT_UNAVAILABLE"
    );
    expect(owner.tournament).toBeNull();
    expect(arena.takeErrors()).toEqual(["赛事删除结果暂时无法核实"]);
    arena.store.fails = () => false;
    await owner.send("cee.tournament.open", { tournamentId });
    expect(owner.tournament?.id).toBe(tournamentId);
  });

  test("建赛写不进库就算没建成；删赛没删掉就原样放回", async () => {
    const cup = await openCup(setup());
    const { owner } = cup;
    await arena.advance(0);
    arena.store.fails = (operation) => operation === "insert" || operation === "remove";
    const before = arena.disk.rows.size;
    expect(await owner.code("cee.tournament.create", { info: tournamentInfo() })).toBe(
      "TOURNAMENT_UNAVAILABLE"
    );
    const target = { tournamentId: cup.id };
    expect(await owner.code("cee.tournament.remove", target)).toBe("TOURNAMENT_UNAVAILABLE");
    expect(arena.takeErrors()).toHaveLength(2);
    expect(arena.disk.rows.size).toBe(before);
    expect(owner.tournament).not.toBeNull();
    arena.store.fails = () => false;
    await owner.send("cee.tournament.remove", target);
    expect(owner.tournament).toBeNull();
    expect(await owner.code("cee.tournament.open", target)).toBe("TOURNAMENT_NOT_FOUND");
  });

  test("打完的赛事没人看就移出内存，再有人打开时从库里读回来；几个人同时打开只读一次", async () => {
    const cup = await openCup(setup(), { info: { endAt: arena.now + 2 * HOUR } });
    await arena.advance(2 * HOUR);
    await arena.housekeep();
    expect(cup.owner.tournament!.phase).toBe("finished");
    cup.owner.disconnect();
    await arena.housekeep();
    await arena.advance(6 * 60_000);
    await arena.housekeep();
    const visitors = Array.from({ length: 3 }, (_, index) => arena.client(`路人${index}`));
    await Promise.all(
      visitors.map((client) => client.send("cee.tournament.open", { tournamentId: cup.id }))
    );
    expect(visitors.map((client) => client.tournament!.id)).toEqual([cup.id, cup.id, cup.id]);
    expect(arena.store.calls.load).toBe(1);
    // 重启时只读没结束的，已完成的照样按需读。
    await arena.restart();
    const later = arena.client("路人");
    await later.send("cee.tournament.open", { tournamentId: cup.id });
    expect(arena.store.calls.load).toBe(1);
  });
});
