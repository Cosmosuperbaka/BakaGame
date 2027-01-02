import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  CEE_TOURNAMENT_AUTO_MS as AUTO,
  CEETournamentMatches,
  CEE_TOURNAMENT_RESUME_MS as RESUME,
} from "../src/application/tournament/CEETournamentMatches";
import { CEE_TOURNAMENT_GRACE_MS as GRACE } from "../src/application/tournament/CEETournamentRuntime";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  openPlaying,
  QUICK,
  withFlow,
  withScoring,
  type ArenaClient,
} from "./support/CEETournamentArena";
import { HOUR, tournamentCharacter } from "./support/CEETournamentRecords";
import { deferred } from "./support/Deferred";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});
const setup = () => (arena = new CEETournamentArena());
const playing = (options?: Parameters<typeof openPlaying>[1]) => openPlaying(setup(), options);

const attemptsOf = (client: ArenaClient) =>
  client.match!.entrants.map((entrant) => entrant.attempts);
const RESUME_NOW = { kind: "resume", force: false } as const;

describe("赛事对局：掉线与暂停", () => {
  test("断线过了宽限才暂停；人回来后点继续，倒数结束原样接着算时间", async () => {
    const { cup, matchId, owner, a, b } = await playing();
    await arena.advance(20_000);
    b.disconnect();
    await arena.advance(GRACE - 1);
    expect(a.match).toMatchObject({ pause: null, waitingFor: ["选手2之1"] });
    await arena.advance(1);
    const left = 60_000 - 20_000 - GRACE;
    expect(a.match!.pause).toEqual({ resumeAt: null });
    expect(a.match!.entrants[0]!.remainingMs).toBe(left);
    expect(await a.guessCode(101)).toBe("MATCH_PAUSED");
    expect(await owner.ruleCode(RESUME_NOW)).toBe("MATCH_WAITING");
    await arena.advance(HOUR / 2);
    const back = arena.client(b.userId);
    await back.enter(cup, matchId);
    expect(back.match!.waitingFor).toEqual([]);
    await owner.rule(RESUME_NOW);
    expect(back.match!.pause!.resumeAt).toBe(arena.now + RESUME);
    expect(await a.guessCode(101)).toBe("MATCH_PAUSED");
    await arena.advance(RESUME);
    expect(back.match).toMatchObject({ pause: null });
    expect(back.match!.entrants[1]!.deadlineAt).toBe(arena.now + left);
    await a.guess(101);
  });

  test("倒数途中又有人断开就取消倒数，剩余时间不减少", async () => {
    const { cup, matchId, owner, a, b } = await playing();
    b.disconnect();
    await arena.advance(GRACE);
    const back = arena.client(b.userId);
    await back.enter(cup, matchId);
    await owner.rule(RESUME_NOW);
    const { remainingMs } = a.match!.entrants[0]!;
    await arena.advance(RESUME - 1);
    back.disconnect();
    expect(a.match!.pause).toEqual({ resumeAt: null });
    expect(a.match!.entrants[0]!.remainingMs).toBe(remainingMs);
    await arena.advance(RESUME * 3);
    expect(a.match!.pause).not.toBeNull();
  });

  test("决定不等时可以强行继续；缺席的一方照常计时扣次", async () => {
    const { owner, a, b } = await playing();
    b.disconnect();
    await arena.advance(GRACE);
    expect(owner.match!.hold).toBe("还在等选手2之1回来");
    await owner.rule({ kind: "resume", force: true });
    await arena.advance(RESUME + GRACE * 2);
    expect(a.match!.pause).toBeNull();
    await arena.advance(60_000);
    expect(owner.match!.entrants[1]!.attempts).toBe(1);
  });

  test("还有别的页面开着、已经答完、或是主办方掉线，都不暂停", async () => {
    const { cup, matchId, owner, a, b } = await playing();
    const second = arena.client(b.userId);
    await second.enter(cup, matchId);
    b.disconnect();
    owner.disconnect();
    await a.guess(101);
    a.disconnect();
    await arena.advance(GRACE * 2);
    expect(second.match).toMatchObject({ pause: null, waitingFor: [] });
    second.disconnect();
    const viewer = arena.client();
    await viewer.enter(cup, matchId);
    await arena.advance(GRACE);
    expect(viewer.match!.pause).not.toBeNull();
  });

  test("没开掉线暂停时照常进行，只有一方有人也能开题", async () => {
    const cup = await openCup(setup(), { rules: withFlow({ pauseOnDisconnect: false }) });
    const { owner } = cup;
    const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
    await openMatch(cup, { clients: [owner, a] });
    await owner.start();
    a.disconnect();
    await arena.advance(60_000);
    expect(owner.match).toMatchObject({ pause: null, waitingFor: [], hold: null });
    expect(attemptsOf(owner)).toEqual([1, 1]);
    expect(b.match).toBeUndefined();
  });

  test("开了掉线暂停时，第一题要等每一方都有人到场，强行开也不行", async () => {
    const cup = await openCup(setup());
    await openMatch(cup, { clients: [cup.owner, cup.teams[0]![0]!] });
    expect(cup.owner.match!.startBlock).toBe("「队伍2」还没有人到场");
    expect(cup.owner.match!.actions.start).toBe(false);
    expect(await cup.owner.startCode(true)).toBe("INVALID_PHASE");
  });

  test("打到一半有一方全都离开：每题先等他，决定不等就接着打", async () => {
    const cup = await openCup(setup(), { teams: 3, unit: "solo", size: 3 });
    const { owner, teams } = cup;
    const [a, b, gone] = teams.map((team) => team[0]!) as [ArenaClient, ArenaClient, ArenaClient];
    await openMatch(cup);
    await owner.start();
    for (const player of [a, b, gone]) await player.guess(...MISS);
    gone.disconnect();
    for (const number of [2, 3]) {
      expect(owner.match).toMatchObject({ startBlock: null, actions: { start: true } });
      expect(owner.match!.hold).not.toBeNull();
      expect(await owner.startCode()).toBe("MATCH_WAITING");
      await owner.start(true);
      for (const player of [a, b]) await player.guess(...MISS);
      await arena.advance(3 * 60_000);
      expect(owner.match!.question).toMatchObject({ number, phase: "settled" });
    }
  });

  test("约好没有导播就暂停：没到场先等，走了就停，不再要求后就不等", async () => {
    const cup = await openCup(setup(), { directors: 1 });
    const { owner } = cup;
    const directorIds = [cup.memberId("导播1")];
    const matchId = await openMatch(cup, { crew: { directorIds, pauseWithoutDirector: true } });
    expect(owner.match).toMatchObject({ hold: "还没有导播在场", startBlock: null });
    expect(await owner.startCode()).toBe("MATCH_WAITING");
    const [director] = cup.directors;
    await director!.enter(cup, matchId);
    await owner.start();
    director!.disconnect();
    await arena.advance(GRACE);
    expect(owner.match).toMatchObject({ waitingFor: ["导播1"], pause: { resumeAt: null } });
    await owner.send("cee.tournament.matchCrew", {
      tournamentId: cup.id,
      matchId,
      crew: { refereeIds: null, directorIds: null, pauseWithoutDirector: false },
    });
    expect(owner.match!.waitingFor).toEqual([]);
    await owner.rule(RESUME_NOW);
    await arena.advance(RESUME);
    expect(owner.match!.pause).toBeNull();
  });

  test("导播可以轮换，无人执导的宽限从最后一位离岗算起，选手仍单独计时", async () => {
    const cup = await openCup(setup(), { directors: 2 });
    const { owner } = cup;
    const [first, last] = cup.directors as [ArenaClient, ArenaClient];
    const directorIds = ["导播1", "导播2"].map(cup.memberId);
    const matchId = await openMatch(cup, { crew: { directorIds, pauseWithoutDirector: true } });
    await first.enter(cup, matchId);
    await last.enter(cup, matchId);
    await owner.start();
    first.disconnect();
    await arena.advance(GRACE * 2);
    expect(owner.match).toMatchObject({ waitingFor: [], pause: null });
    last.disconnect();
    await arena.advance(GRACE - 1);
    expect(owner.match).toMatchObject({ waitingFor: ["导播2"], pause: null });
    await arena.advance(1);
    expect(owner.match!.pause).toEqual({ resumeAt: null });
    // 先走的导播回来同样可以恢复，之后选手先掉线就按选手的宽限暂停。
    const back = arena.client(first.userId);
    await back.enter(cup, matchId);
    await owner.rule(RESUME_NOW);
    await arena.advance(RESUME);
    cup.teams[0]![0]!.disconnect();
    await arena.advance(GRACE - 1);
    back.disconnect();
    expect(owner.match!.pause).toBeNull();
    await arena.advance(1);
    expect(owner.match!.pause).toEqual({ resumeAt: null });
  });
});

describe("赛事对局：选手要用客户端", () => {
  test("选手用网页打开自己的对局不算到场，不能作答也不能检索；换客户端才算", async () => {
    const cup = await openCup(setup());
    const { owner } = cup;
    const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
    const matchId = await openMatch(cup, { clients: [owner, a] });
    const web = arena.web(b.userId);
    await web.enter(cup, matchId);
    expect(web.match).toMatchObject({ duties: ["player"], clientIssue: "required" });
    expect(owner.match!.startBlock).toBe("「队伍2」还没有人到场");
    await b.enter(cup, matchId);
    arena.answers = [101];
    await owner.start();
    expect(b.match).toMatchObject({ clientIssue: null, actions: { guess: true } });
    expect(web.match).toMatchObject({ clientIssue: "required", actions: { guess: false } });
    expect(await web.guessCode(101)).toBe("CLIENT_REQUIRED");
    expect(await web.code("cee.tournament.characterSearch", { keyword: "101" })).toBe(
      "CLIENT_REQUIRED"
    );
    // 自己在客户端里猜的，网页上要等本题结束才看得到。
    await b.guess(102);
    expect(web.match!.question).toMatchObject({ hidden: true, guesses: [] });
    expect(web.match!.entrants[1]!.attempts).toBe(1);
    // 网页还开着、客户端关了：人不算在场，比赛照样要等他。
    b.disconnect();
    await arena.advance(GRACE);
    expect(web.match).toMatchObject({ waitingFor: ["选手2之1"], pause: { resumeAt: null } });
  });

  test("客户端版本过低与网页一样不能比赛，说法不同", async () => {
    const { cup, matchId, a } = await playing();
    const { clientChannel } = a.connection;
    const old = arena.client(a.userId, { clientChannel: { ...clientChannel!, outdated: true } });
    await old.enter(cup, matchId);
    expect(old.match!.clientIssue).toBe("outdated");
    expect(await old.guessCode(101)).toBe("CLIENT_OUTDATED");
  });

  test("网页观赛不受参赛客户端限制，只有本场导播和裁判能用 X 光看答案", async () => {
    const cup = await openCup(setup(), { teams: 4, referees: 1, directors: 1 });
    const playersOf = cup
      .nodes()[0]!
      .slots.map((slot) => cup.teams[cup.entrantIds.indexOf(slot.entrantId!)]![0]!);
    const matchId = await openMatch(cup, { clients: playersOf });
    const idle = cup.teams.flat().find((client) => !playersOf.includes(client))!;
    const [referee, director, ...others] = [
      cup.referees[0]!.userId,
      cup.directors[0]!.userId,
      undefined,
      idle.userId,
    ].map((userId) => arena.web(userId)) as [ArenaClient, ArenaClient, ...ArenaClient[]];
    for (const client of [referee, director, ...others]) await client.enter(cup, matchId);
    await referee.start();
    await director.send("cee.tournament.xray", { on: true });
    for (const client of [referee, director, ...others]) {
      expect(client.match!.clientIssue).toBeNull();
      if (client === referee || client === director)
        expect(client.match!.question!.answer).not.toBeNull();
      else expect(client.match!.question!.answer).toBeNull();
    }
  });
});

describe("赛事对局：时间", () => {
  test("到限时各扣一次，次数用完本题自动结束", async () => {
    const { owner } = await playing();
    await arena.advance(60_000 * 3);
    expect(owner.match!.question!.phase).toBe("settled");
    expect(owner.scores()).toEqual([0, 0]);
  });

  test("到结束时间正在答的题可以答完；过了收尾时间仍没完就作废，等主办方裁定", async () => {
    const cup = await openCup(setup(), {
      rules: (rules) => ({ ...rules, settings: { ...rules.settings, timeLimit: 0 } }),
    });
    const { owner } = cup;
    await openMatch(cup);
    await owner.start();
    await arena.advance(2 * HOUR);
    expect(owner.match).toMatchObject({ phase: "draining", question: { phase: "guessing" } });
    await cup.teams[0]![0]!.guess(901);
    await arena.advance(LIMITS.drainMs);
    expect(owner.match).toMatchObject({ phase: "closed", question: { phase: "voided" } });
    expect(owner.match!.question!.voidNote).toContain("结束时间");
    expect(owner.tournament!.matches[0]!.status).toBe("expired");
  });

  test("系统时钟倒退时，已发生的事情不会排到前面去", async () => {
    const { owner, a } = await playing();
    await arena.advance(10_000);
    await a.guess(901);
    arena.now -= 60_000;
    await a.guess(902);
    const times = owner.match!.question!.guesses.map((guess) => guess.createdAt);
    expect(times[1]).toBe(times[0]!);
  });

  test("总计时制：只在答题时走表，到点打完手上这一题，分高的赢", async () => {
    const { owner, a, b } = await playing({
      rules: withScoring({ win: { mode: "clock", minutes: 1 } }),
    });
    const limitMs = 60_000;
    const clock = () => owner.match!.board.clock;
    expect(clock()).toEqual({ limitMs, usedMs: 0, runningSince: arena.now });
    await arena.advance(20_000);
    await a.guess(101);
    await b.guess(...MISS);
    expect(clock()).toEqual({ limitMs, usedMs: 20_000, runningSince: null });
    // 两题之间过了多久都不算，暂停也不算。
    await arena.advance(HOUR / 2);
    arena.answers = [201];
    await owner.start();
    await arena.advance(10_000);
    b.disconnect();
    await arena.advance(GRACE * 3);
    expect(clock()).toEqual({ limitMs, usedMs: 30_000 + GRACE, runningSince: null });
    await owner.rule({ kind: "resume", force: true });
    await arena.advance(RESUME + 30_000);
    expect(owner.match!.result).toBeNull();
    await a.guess(...MISS);
    await arena.advance(3 * 60_000);
    expect(owner.match!.result).toMatchObject({ reason: "played", wins: [1, 0] });
  });

  test("到开赛时间才能开题；过了结束时间不能再开，延长后可以接着打", async () => {
    const cup = await openCup(setup());
    const { owner } = cup;
    const draft = { startAt: arena.now + HOUR, endAt: arena.now + 2 * HOUR };
    const matchId = await openMatch(cup, { draft });
    expect(owner.match).toMatchObject({ phase: "before", startBlock: "还没到开赛时间" });
    await arena.advance(HOUR);
    expect(owner.match).toMatchObject({
      phase: "open",
      startBlock: null,
      actions: { start: true },
    });
    await arena.advance(HOUR);
    expect(owner.match!.phase).toBe("closed");
    expect(owner.tournament!.matches[0]).toMatchObject({ status: "expired", begun: false });
    expect(await owner.startCode()).toBe("INVALID_PHASE");
    const target = { tournamentId: cup.id, matchId };
    await owner.send("cee.tournament.matchExtend", { ...target, endAt: arena.now + HOUR });
    await owner.start();
    expect(owner.match).toMatchObject({ phase: "open", question: { number: 1 } });
    expect(owner.tournament!.matches[0]).toMatchObject({ status: "live", begun: true });
  });
});

describe("赛事对局：唤醒迟到与意外", () => {
  test("截止时刻已过、定时器还没响时提交：先扣掉超时的那次再算这次", async () => {
    const { owner, a } = await playing();
    arena.now += 60_000;
    await a.guess(102);
    expect(attemptsOf(owner)).toEqual([2, 1]);
  });

  test("一场推进出了意外，别的赛事照常到点扣次；几秒后再试，期间不空转", async () => {
    const { matchId, owner } = await playing();
    const other = await openCup(arena);
    await openMatch(other);
    await arena.advance(2_000);
    await other.owner.start();
    const due = Reflect.get(CEETournamentMatches.prototype, "due") as (
      this: CEETournamentMatches,
      ...args: Parameters<CEETournamentMatches["due"]>
    ) => ReturnType<CEETournamentMatches["due"]>;
    const broken = spyOn(CEETournamentMatches.prototype, "due").mockImplementation(function (
      this: CEETournamentMatches,
      runtime,
      scene
    ) {
      if (scene.match.id === matchId) throw new Error("意外");
      return due.call(this, runtime, scene);
    });
    const { fired } = arena;
    await arena.advance(60_000);
    expect(attemptsOf(other.owner)).toEqual([1, 1]);
    expect(attemptsOf(owner)).toEqual([0, 0]);
    // 两场各自到点醒一次：别的对局醒来时不顺带重试失败的这场，等着重试的几秒里也不空转。
    expect(arena.fired - fired).toBe(2);
    expect(arena.takeErrors()).toEqual(["赛事推进失败，稍后重试"]);
    broken.mockRestore();
    await arena.advance(5_000);
    expect(attemptsOf(owner)).toEqual([1, 1]);
  });
});

describe("赛事对局：自动进行", () => {
  test("开了自动后，不用裁判在场就能从第一题打到出结果", async () => {
    const cup = await openCup(setup(), { rules: withScoring(QUICK, { autoStart: true }) });
    const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
    await openMatch(cup, { draft: { bestOf: 3 }, clients: [a, b] });
    arena.answers = [101, 201, 301, 401];
    expect(a.match!.autoStartAt).toBe(arena.now + AUTO);
    for (let number = 1; number <= 4; number += 1) {
      // 第二题打完分出第一局，多等一轮才开下一局的第一题。
      await arena.advance(number === 3 ? AUTO * 2 : AUTO);
      expect(a.match!.question).toMatchObject({ number, phase: "guessing" });
      await b.guess(...MISS);
      await a.guess(number * 100 + 1);
      await arena.advance(1);
      expect(b.match!.question!.phase).toBe("settled");
    }
    expect(a.match!.result).toMatchObject({ wins: [2, 0] });
    expect(a.match!.autoStartAt).toBeNull();
  });

  test("有人没到或掉线时不倒数，人齐了重新数", async () => {
    const cup = await openCup(setup(), { rules: withFlow({ autoStart: true }) });
    const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
    const matchId = await openMatch(cup, { clients: [a] });
    expect(a.match!.autoStartAt).toBeNull();
    await b.enter(cup, matchId);
    await arena.advance(AUTO - 1);
    b.disconnect();
    expect(a.match!.autoStartAt).toBeNull();
    await arena.advance(AUTO * 2);
    expect(a.match!.question).toBeNull();
    const back = arena.client(b.userId);
    await back.enter(cup, matchId);
    await arena.advance(AUTO);
    expect(a.match!.question!.number).toBe(1);
    back.disconnect();
    await arena.advance(GRACE);
    expect(a.match!.pause).not.toBeNull();
    await arena.client(b.userId).enter(cup, matchId);
    await arena.advance(RESUME);
    expect(a.match!.pause).toBeNull();
  });

  test("没开掉线暂停也不替人决定不等：每一方都有人在场才自动开题", async () => {
    const cup = await openCup(setup(), {
      rules: withFlow({ autoStart: true, pauseOnDisconnect: false }),
    });
    const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
    const matchId = await openMatch(cup, { clients: [a] });
    await arena.advance(AUTO * 2);
    expect(a.match).toMatchObject({ question: null, autoStartAt: null });
    await b.enter(cup, matchId);
    await arena.advance(AUTO);
    expect(a.match!.question!.number).toBe(1);
  });

  test("约好等导播时，自动进行也要等他到场", async () => {
    const cup = await openCup(setup(), { rules: withFlow({ autoStart: true }), directors: 1 });
    const [a] = cup.teams[0]!;
    const crew = { directorIds: [cup.memberId("导播1")], pauseWithoutDirector: true };
    const matchId = await openMatch(cup, { crew, clients: cup.teams.flat() });
    await arena.advance(AUTO * 2);
    expect(a!.match).toMatchObject({ question: null, autoStartAt: null });
    await cup.directors[0]!.enter(cup, matchId);
    await arena.advance(AUTO);
    expect(a!.match!.question!.number).toBe(1);
  });

  test("抽题失败会记下来并重新倒数，不会卡住", async () => {
    setup();
    spyOn(arena.data, "chooseRandomCharacter").mockRejectedValueOnce(new Error("题库没有响应"));
    const cup = await openCup(arena, { rules: withFlow({ autoStart: true }) });
    const [a] = cup.teams[0]!;
    await openMatch(cup, { clients: cup.teams.flat() });
    await arena.advance(AUTO);
    expect(arena.takeErrors()).toEqual(["赛事自动开题失败"]);
    await arena.advance(AUTO);
    expect(a!.match!.question!.number).toBe(1);
  });
});

describe("赛事对局：并发与裁定", () => {
  /** 让查角色资料停在半路，直到放行。 */
  const holdCharacters = () => {
    const gate = deferred();
    arena.data.getCharacter = async (id) => {
      await gate.promise;
      return tournamentCharacter(id);
    };
    return gate;
  };
  /** 让抽题停在半路；放行后抽到 101。 */
  const holdAnswer = () => {
    const gate = deferred();
    spyOn(arena.data, "chooseRandomCharacter").mockImplementationOnce(async () => {
      await gate.promise;
      return tournamentCharacter(101);
    });
    return gate;
  };

  for (const pauseOnDisconnect of [true, false])
    test(`自动抽题时一方离场，${pauseOnDisconnect ? "开启" : "关闭"}掉线暂停都要回场后重新倒数`, async () => {
      const cup = await openCup(setup(), {
        rules: withFlow({ autoStart: true, pauseOnDisconnect }),
      });
      const matchId = await openMatch(cup);
      const gate = holdAnswer();
      await arena.advance(AUTO);
      expect(cup.owner.match!.startBlock).toBe("正在抽题");
      const absent = cup.teams[0]![0]!;
      absent.disconnect();
      gate.resolve();
      await arena.advance(AUTO);
      expect(cup.owner.match).toMatchObject({ question: null, autoStartAt: null });
      expect(arena.disk.events.has(matchId)).toBe(false);
      await arena.client(absent.userId).enter(cup, matchId);
      expect(cup.owner.match!.autoStartAt).toBe(arena.now + AUTO);
      await arena.advance(AUTO - 1);
      expect(cup.owner.match!.question).toBeNull();
      await arena.advance(1);
      expect(cup.owner.match!.question).toMatchObject({ number: 1, phase: "guessing" });
      expect(arena.disk.events.get(matchId)!.log).toHaveLength(1);
    });

  for (const autoStart of [true, false])
    test(`停机排空后才返回的${autoStart ? "自动" : "人工"}开题不写入新事件`, async () => {
      const cup = await openCup(setup(), { rules: withFlow({ autoStart }) });
      const matchId = await openMatch(cup);
      const gate = holdAnswer();
      const pending = autoStart ? null : cup.owner.startCode();
      await arena.advance(autoStart ? AUTO : 0);
      expect(cup.owner.match!.startBlock).toBe("正在抽题");
      arena.service.notifyShutdown();
      await arena.service.drainPendingWrites();
      gate.resolve();
      if (pending) expect(await pending).toBe("TOURNAMENT_UNAVAILABLE");
      await arena.advance(0);
      expect(cup.owner.match!.question).toBeNull();
      expect(arena.disk.events.has(matchId)).toBe(false);
    });

  test("查角色资料期间本题被作废，这次猜测不算数；同一个人不能连发两次", async () => {
    const { owner, a } = await playing();
    const gate = holdCharacters();
    const first = a.guessCode(101);
    expect(await a.guessCode(101)).toBe("ACTION_PENDING");
    await owner.rule({ kind: "void", number: 1, note: "题目有误" });
    gate.resolve();
    expect(await first).toBe("INVALID_PHASE");
    expect(owner.match!.question!.guesses).toEqual([]);
  });

  test("查角色资料期间已经换到下一题，这次猜测不会算到新题上", async () => {
    const { owner, a } = await playing();
    const gate = holdCharacters();
    const late = a.guessCode(MISS[0]!);
    await owner.rule({ kind: "void", number: 1, note: "题目有误" });
    arena.answers = [202];
    await owner.start();
    gate.resolve();
    expect(await late).toBe("QUESTION_CHANGED");
    expect(owner.match!.question).toMatchObject({ number: 2, guesses: [] });
  });

  test("改通用规则不覆盖已开场的实际 BP，主页保留开赛规则且不改变单场草稿", async () => {
    const cup = await openCup(setup(), {
      rules: withScoring({ bans: { every: null, onOvertime: false, betweenGames: true } }),
    });
    const { owner } = cup;
    const matchId = await openMatch(cup);
    const entry = () => owner.tournament!.matches.find((row) => row.id === matchId)!;
    expect(entry().frozenRules).toBeUndefined();
    await owner.start();
    const original = owner.match!.rules;
    expect(entry().frozenRules).toBeUndefined();
    const { rules, revision } = owner.tournament!;
    await owner.send("cee.tournament.rules", {
      tournamentId: cup.id,
      revision,
      rules: {
        ...rules,
        scoring: { ...rules.scoring, bans: { every: 1, onOvertime: false, betweenGames: true } },
      },
    });
    expect(owner.tournament!.rules.scoring.bans?.every).toBe(1);
    expect(entry().frozenRules).toEqual(original);
    expect(entry().frozenRules!.scoring.bans?.every).toBeNull();
    expect(entry().overrides.scoring).toBeUndefined();
    expect(entry().draft?.rules.scoring).toBeUndefined();
  });

  test("抽题期间改了规则就不开这一题；抽到打过的角色会重抽", async () => {
    const cup = await openCup(setup());
    const { owner } = cup;
    await openMatch(cup);
    const gate = holdAnswer();
    const opening = owner.startCode();
    await arena.advance(0);
    const { rules, revision } = owner.tournament!;
    expect(owner.match!.startBlock).toBe("正在抽题");
    await owner.send("cee.tournament.rules", {
      tournamentId: cup.id,
      revision,
      rules: { ...rules, settings: { ...rules.settings, maxAttempts: 2 } },
    });
    gate.resolve();
    expect(await opening).toBe("MATCH_CHANGED");
    arena.answers = [101, 101, 101, 202];
    await owner.start();
    await owner.rule({ kind: "void", number: 1, note: "重来" });
    await owner.start();
    await owner.rule({ kind: "void", number: 2, note: "看答案" });
    expect(owner.match!.question!.answer!.id).toBe(202);
  });

  test("系统抽题在初抽和重抽都带人气范围，区间外不许开题，普通猜测不受限", async () => {
    const answerPopularity = { min: 10100, max: 10100 };
    const cup = await openCup(setup(), {
      rules: (rules) => ({ ...rules, answerPopularity }),
    });
    const { owner } = cup;
    const matchId = await openMatch(cup);
    const draws: unknown[] = [];
    const ids = [10, 101, 101, 101];
    arena.data.chooseRandomCharacter = async (_settings, _random, range) => {
      draws.push(range);
      return tournamentCharacter(ids.shift() ?? 101);
    };
    expect(await owner.startCode()).toBe("CEE_NO_CHARACTER");
    expect(owner.number).toBe(0);
    expect(owner.match!.startBlock).toBeNull();
    await owner.start();
    expect(await cup.teams[0]![0]!.guessCode(205)).toBeNull();
    await owner.rule({ kind: "void", number: 1, note: "重新开题" });
    const { revision, rules } = owner.tournament!;
    await owner.send("cee.tournament.rules", {
      tournamentId: cup.id,
      revision,
      rules: { ...rules, answerPopularity: { min: null, max: 10 } },
    });
    expect(owner.tournament!.rules.answerPopularity).toEqual({ min: null, max: 10 });
    await owner.start();
    expect(draws.length).toBeGreaterThan(3);
    for (const range of draws) expect(range).toEqual(answerPopularity);
    await arena.restart();
    const back = arena.client(owner.userId!);
    await back.enter(cup, matchId);
    expect(back.match!.rules.answerPopularity).toEqual(answerPopularity);
    expect(back.number).toBe(2);
  });

  test("题目范围太小时宁可重复出题，也不让比赛卡住", async () => {
    const { owner } = await playing();
    arena.data.chooseRandomCharacter = async () => tournamentCharacter(101);
    await owner.rule({ kind: "void", number: 1, note: "重来" });
    await owner.start();
    expect(owner.match!.question).toMatchObject({ number: 2, phase: "guessing" });
  });

  test("抽题期间赛事被删，不留下任何痕迹", async () => {
    const cup = await openCup(setup());
    const { owner } = cup;
    await openMatch(cup);
    const gate = holdAnswer();
    const opening = owner.startCode();
    await owner.send("cee.tournament.remove", { tournamentId: cup.id });
    gate.resolve();
    expect(await opening).toBe("TOURNAMENT_NOT_FOUND");
    await arena.advance(HOUR);
    expect([arena.disk.rows.size, arena.disk.events.size]).toEqual([0, 0]);
    expect(owner.match).toBeNull();
  });

  test("裁定会作废正在答的题；裁定后可以改判，赛果写明原因", async () => {
    const { cup, matchId, owner, a } = await playing();
    const [first, second] = cup.entrantIds as [string, string];
    const award = (ranking: string[][], note: string) =>
      owner.send("cee.tournament.matchAward", { tournamentId: cup.id, matchId, ranking, note });
    await award([[first], [second]], "对手退赛");
    expect(owner.match).toMatchObject({
      question: { phase: "voided" },
      result: { reason: "awarded", wins: [0, 0], note: "对手退赛" },
    });
    expect(await a.guessCode(101)).toBe("INVALID_PHASE");
    await award([[second], [first]], "申诉成立");
    expect(owner.match!.result).toMatchObject({
      note: "申诉成立",
      ranking: [[second], [first]],
    });
    await arena.advance(0);
    await arena.restart("crash");
    const viewer = arena.client();
    await viewer.enter(cup, matchId);
    expect(viewer.match!.result!.note).toBe("申诉成立");
  });

  test("题号对不上、重复点击、不归这个人管的操作都不生效", async () => {
    const cup = await openCup(setup(), { teams: 4, referees: 1 });
    const { owner, referees } = cup;
    const matchId = await openMatch(cup);
    const seated = cup.teams.flat().find((client) => client.match!.seatId !== null)!;
    const idle = cup.teams.flat().find((client) => client.match!.seatId === null)!;
    expect(await seated.startCode()).toBe("FORBIDDEN");
    expect(await owner.ruleCode({ kind: "start", number: 2, force: false })).toBe(
      "QUESTION_CHANGED"
    );
    const both = await Promise.all([owner.startCode(), owner.startCode()]);
    expect(both).toEqual([null, "INVALID_PHASE"]);
    expect(owner.number).toBe(1);
    const [referee] = referees;
    const voided = { kind: "void", number: 1, note: "误开" } as const;
    expect(await referee!.ruleCode(voided)).toBe("MATCH_NOT_OPEN");
    expect(await idle.guessCode(101, 1)).toBe("FORBIDDEN");
    expect(await owner.guessCode(101, 1)).toBe("FORBIDDEN");
    expect(await seated.code("cee.tournament.xray", { on: true })).toBe("FORBIDDEN");
    owner.disconnect();
    await referee!.enter(cup, matchId);
    await arena.advance(GRACE);
    expect(await referee!.ruleCode({ ...voided, number: 2 })).toBe("QUESTION_CHANGED");
    await referee!.rule(voided);
    expect(seated.match!.question).toMatchObject({ phase: "voided", voidNote: "误开" });
  });
});
