// 谁能看到什么：答案、作答与能推出它们的一切，在各种身份的推送里都不能提前出现。
import { afterEach, describe, expect, test } from "bun:test";
import { CEE_TOURNAMENT_GRACE_MS as GRACE } from "../src/application/tournament/CEETournamentRuntime";
import {
  unpackCEETournamentLines,
  type CEETournamentMatchRules,
} from "../src/shared/CEETournament";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  openPlaying,
  withFlow,
  withScoring,
  type ArenaClient,
} from "./support/CEETournamentArena";
import { tournamentCharacter } from "./support/CEETournamentRecords";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});
const setup = () => (arena = new CEETournamentArena());
const playing = (options?: Parameters<typeof openPlaying>[1]) => openPlaying(setup(), options);
/** 推送原文里出现过的角色编号；答案与对手的猜测都靠它查有没有漏。 */
const seen = (client: ArenaClient) =>
  [...new Set(client.frames.join("\n").match(/角色\d+/g) ?? [])].map((name) =>
    Number(name.slice(2))
  );
const xray = (client: ArenaClient, on: boolean) => client.send("cee.tournament.xray", { on });

/** 开好一题，另有一名观众、一名裁判与一名导播在看。 */
async function audience(rules?: (rules: CEETournamentMatchRules) => CEETournamentMatchRules) {
  setup();
  const cup = await openCup(arena, { referees: 1, directors: 1, ...(rules && { rules }) });
  const [referee, director] = [cup.referees[0]!, cup.directors[0]!];
  const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
  const viewer = arena.web();
  const matchId = await openMatch(cup, { clients: [a, b, referee, director, viewer] });
  arena.answers = [101, 201];
  await referee.start();
  return { cup, matchId, owner: cup.owner, referee, director, viewer, a, b };
}

describe("赛事保密：对手", () => {
  test("本题结束前看不到对手猜了什么、用了几次、中没中", async () => {
    const { a, b } = await playing();
    expect(b.match!.entrants[0]).toMatchObject({
      status: "playing",
      attempts: null,
      deadlineAt: null,
    });
    await a.guess(102, 101);
    expect(a.match!.entrants[0]).toMatchObject({ status: "solved", attempts: 2 });
    expect(b.match!.entrants[0]).toMatchObject({ status: "done", attempts: null });
    expect(b.match!.question).toMatchObject({ guesses: [], answer: null });
    expect(b.scores()).toEqual([0, 0]);
    expect(seen(b)).toEqual([]);
  });

  test("本题结束后公开比分与答案；对手的作答要等整场出了赛果", async () => {
    const { cup, matchId, owner, a, b } = await playing();
    await a.guess(102, 101);
    await b.guess(...MISS);
    expect(b.scores()).toEqual([3, 0]);
    expect(b.match!.entrants[0]!.status).toBe("solved");
    expect(b.match!.question).toMatchObject({ phase: "settled", answer: { id: 101 } });
    expect(seen(b)).toEqual([...MISS, 101]);
    await owner.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: cup.entrantIds.map((entrantId) => [entrantId]),
      note: "对手退赛",
    });
    expect(b.match!.question!.guesses).toHaveLength(5);
    expect(seen(b)).toContain(102);
  });

  test("每题的结果结束后才给，只说到哪一步与加了几分，不带对手猜了谁", async () => {
    const { a, b } = await playing();
    await a.guess(102, 101);
    await b.guess(103, 901);
    for (const client of [a, b]) expect(client.match!.question!.outcomes).toEqual([]);
    b.frames.length = 0;
    await b.guess(902);
    const [first, second] = b.match!.entrants;
    for (const client of [a, b])
      expect(client.match!.question!.outcomes).toEqual([
        { entrantId: first!.id, kind: "exact", attempt: 2, gain: 3 },
        { entrantId: second!.id, kind: "franchise", attempt: null, gain: 1 },
      ]);
    // 本题结束，答案已公布，对手猜过的其他角色仍保密。
    expect(b.match!.question!.answer!.id).toBe(101);
    expect(seen(b)).toContain(101);
    expect(seen(b)).not.toContain(102);
  });

  test("各人的数据会说出对手猜到过哪一步，上场的人打完才看得到；观众每题之后就有", async () => {
    // 对手猜到了同系列，但这一场的同系列不给分：结果只写「没猜中」，数据里却多出一次。
    const { cup, matchId, owner, referee, viewer, a, b } = await audience(
      withScoring({ franchisePoints: 0 })
    );
    await a.guess(102, ...MISS.slice(1));
    await b.guess(...MISS);
    expect(b.match!.question!.outcomes[0]).toMatchObject({ kind: "miss", gain: 0 });
    expect([a.match!.stats, b.match!.stats]).toEqual([null, null]);
    for (const client of [referee, viewer])
      expect(unpackCEETournamentLines(client.match!.stats!.lines)[0]).toMatchObject({
        franchise: 1,
      });
    await owner.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: cup.entrantIds.map((entrantId) => [entrantId]),
      note: "对手退赛",
    });
    expect(b.match!.stats).toEqual(viewer.match!.stats);
    expect(b.match!.stats).not.toBeNull();
  });

  test("沿用旧版导播公布规则的场次，结题也自动公布，关闭 X 光不会再隐藏", async () => {
    const { owner, a, b } = await playing({ rules: withFlow({ reveal: "director" }) });
    await a.guess(101);
    expect(b.match!.question!.answer).toBeNull();
    await b.guess(...MISS);
    for (const client of [owner, a, b]) expect(client.match!.question!.answer!.id).toBe(101);
    await xray(owner, true);
    await xray(owner, false);
    expect(b.match!.question!.answer!.id).toBe(101);
  });

  test("每题独立 BP 即时推给本方，锁住的反馈、对手和延迟观众都不泄露线索", async () => {
    const bans = { every: 1, onOvertime: false, betweenGames: true };
    const { cup, matchId, a, b, viewer, referee } = await audience(
      withScoring({ bans }, { spectate: "settled" })
    );
    const web = arena.web(a.userId);
    await web.enter(cup, matchId);
    await a.guess(102, 103);
    expect(a.match!.entrants[0]).toMatchObject({ attempts: 2, bans: ["系列1"] });
    const [first, second] = a.match!.question!.guesses;
    expect(first!.feedback).not.toBeNull();
    expect(second).toMatchObject({ banned: true, feedback: null, partial: false, franchise: null });
    expect(referee.match!.entrants[0]!.bans).toEqual(["系列1"]);
    expect(b.match!.entrants[0]!.bans).toBeNull();
    for (const client of [web, viewer]) {
      expect(client.match!.question!.guesses).toEqual([]);
      expect(client.match!.entrants[0]!.bans).toEqual([]);
    }
    await a.guess(101);
    expect(a.match!.question!.guesses[2]).toMatchObject({ correct: true, banned: false });
    await b.guess(...MISS);
    expect(a.scores()).toEqual([3, 0]);
    expect(viewer.match!.question!.guesses[1]!.feedback).toBeNull();
    await referee.start();
    expect(a.match!.entrants[0]!.bans).toEqual([]);
    await a.guess(102);
    expect(a.match!.question!.guesses[0]!.banned).toBe(false);
  });

  test("对手锁了哪些系列一直不给看；自己刚锁上的等下一题开题才显示", async () => {
    const { owner, a, b } = await playing();
    await a.guess(101);
    await b.guess(...MISS);
    const bans = (client: ArenaClient) => client.match!.entrants.map((entrant) => entrant.bans);
    expect(bans(a)).toEqual([[], null]);
    arena.answers = [901];
    await owner.start();
    expect(bans(a)).toEqual([["系列1"], null]);
    expect(bans(b)).toEqual([null, []]);
    expect(b.frames.join("")).not.toContain("系列1");
  });

  test("本场选手开几个页面都按选手看，拿不到观众视角", async () => {
    const { cup, matchId, a, b } = await playing();
    const pages = [arena.client(b.userId), arena.web(b.userId)];
    for (const page of pages) await page.enter(cup, matchId);
    await a.guess(102);
    for (const page of pages) {
      expect(page.match!.duties).toEqual(["player"]);
      expect(seen(page)).toEqual([]);
    }
  });

  test("同时是工作人员也一样：上场时只算选手，看不到答案，也不能替自己裁决", async () => {
    setup();
    const cup = await openCup(arena);
    const { owner, id } = cup;
    const self = owner.tournament!.members.find((member) => member.label === "主办方")!;
    await owner.send("cee.tournament.member", {
      tournamentId: id,
      memberId: self.id,
      qqNumber: null,
      label: "主办方",
      staff: ["referee", "director"],
      player: "approved",
      teamId: cup.entrantIds[0]!,
    });
    await openMatch(cup);
    expect(owner.match).toMatchObject({ duties: ["player"], startBlock: null, crew: null });
    expect(owner.match!.seatId).toBe(self.id);
    expect(await owner.startCode()).toBe("FORBIDDEN");
    expect(await owner.code("cee.tournament.xray", { on: true })).toBe("FORBIDDEN");
  });
});

describe("赛事保密：加赛里已不上场的一方", () => {
  for (const spectate of ["live", "settled"] as const)
    test(`约定${spectate === "live" ? "实时" : "赛后"}公开时，余下的题目和观众看得一样多`, async () => {
      setup();
      const cup = await openCup(arena, {
        teams: 3,
        unit: "solo",
        size: 3,
        rules: withScoring({ win: { mode: "questions", count: 1 } }, { spectate }),
      });
      const [a, b, out] = cup.teams.map((team) => team[0]!) as [
        ArenaClient,
        ArenaClient,
        ArenaClient,
      ];
      const matchId = await openMatch(cup);
      const viewer = arena.client();
      await viewer.enter(cup, matchId);
      arena.answers = [101, 201];
      await cup.owner.start();
      await a.guess(101);
      await b.guess(101);
      await out.guess(...MISS);
      expect(out.match!.board).toMatchObject({
        phase: "overtime",
        rows: [{ benched: false }, { benched: false }, { benched: true }],
      });
      await cup.owner.start();
      await a.guess(202);
      const guesses = (client: ArenaClient) => client.match!.question!.guesses.length;
      expect(guesses(out)).toBe(spectate === "live" ? 1 : 0);
      expect(out.match!.question).toEqual(viewer.match!.question);
      expect(await out.guessCode(201)).toBe("CANNOT_GUESS");
      expect(seen(b)).not.toContain(202);
      await a.guess(201);
      await b.guess(...MISS);
      expect(out.match!.result!.ranking).toEqual(cup.entrantIds.map((entrantId) => [entrantId]));
    });
});

describe("赛事保密：观众、裁判与导播", () => {
  test("约定本题结束后公开时，答题中只知道有人答完；结束后作答与答案一起公开", async () => {
    const { viewer, director, a, b } = await audience(withFlow({ spectate: "settled" }));
    await a.guess(102, 101);
    expect(viewer.match!.entrants[0]).toMatchObject({ status: "done", attempts: null });
    expect(viewer.match!.question).toMatchObject({ hidden: true, guesses: [], answer: null });
    expect(seen(viewer)).toEqual([]);
    // 导播要切画面，随时看得到作答；猜中的角色就是答案，仍旧隐去。
    expect(director.match!.question!.guesses).toMatchObject([
      { correct: false, character: { id: 102 } },
      { correct: true, character: null, feedback: null },
    ]);
    await b.guess(...MISS);
    expect(viewer.match!.question).toMatchObject({ hidden: false, answer: { id: 101 } });
    expect(viewer.match!.question!.guesses).toHaveLength(5);
  });

  test("默认实时看作答，关掉 X 光仍保留猜测，本题结束后自动公布答案", async () => {
    const { viewer, director, a, b } = await audience();
    expect(viewer.match!.rules.flow).toMatchObject({ spectate: "live", reveal: "settled" });
    await a.guess(102, 101);
    const masked = {
      hidden: false,
      answer: null,
      guesses: [
        { correct: false, character: { id: 102 } },
        { correct: true, character: null, feedback: null },
      ],
    };
    expect(viewer.match!.question).toMatchObject(masked);
    expect(seen(viewer)).toEqual([102]);
    await xray(director, true);
    expect(viewer.match!.question).toMatchObject(masked);
    expect(seen(viewer)).toEqual([102]);
    expect(director.match!.question!.answer!.id).toBe(101);
    expect(director.match!.question!.guesses[1]!.character!.id).toBe(101);
    await xray(director, false);
    expect(viewer.match!.question).toMatchObject(masked);
    expect(seen(b)).toEqual([]);
    await b.guess(...MISS);
    expect(viewer.match!.question!.guesses).toHaveLength(5);
    expect(viewer.match!.question!.answer!.id).toBe(101);
  });

  test("约定实时公开时，错误猜测马上可见，猜中只说猜中了", async () => {
    const { viewer, referee, director, a, b } = await audience(withFlow({ spectate: "live" }));
    await a.guess(102, 101);
    for (const client of [viewer, referee, director]) {
      expect(client.match!.entrants[0]).toMatchObject({ status: "solved", attempts: 2 });
      expect(client.match!.question!.guesses).toMatchObject([
        { correct: false, character: { id: 102 } },
        { correct: true, character: null, feedback: null },
      ]);
      expect(seen(client)).toEqual(client === referee ? [101, 102] : [102]);
      expect(client.match!.question!.answer).toBeNull();
    }
    await b.guess(...MISS);
    expect(viewer.match!.question!.guesses[1]!.character!.id).toBe(101);
  });

  test("X 光只影响当值裁判与导播，跨题一直有效，不能提前公开延迟的作答", async () => {
    const { owner, viewer, referee, director, a, b } = await audience(
      withFlow({ spectate: "settled" })
    );
    const answers = () =>
      [viewer, referee, director, a, b].map((client) => client.match!.question!.answer?.id ?? null);
    expect(await referee.code("cee.tournament.xray", { on: true })).toBe("FORBIDDEN");
    expect(await viewer.code("cee.tournament.xray", { on: true })).toBe("FORBIDDEN");
    await a.guess(102);
    await xray(director, true);
    expect(answers()).toEqual([null, 101, 101, null, null]);
    expect(viewer.match).toMatchObject({
      xray: true,
      question: { hidden: true, guesses: [], answer: null },
    });
    expect(viewer.match!.entrants[0]!.attempts).toBeNull();
    expect(seen(viewer)).toEqual([]);
    await xray(director, false);
    expect(answers()).toEqual([null, null, null, null, null]);
    expect(viewer.match!.question).toMatchObject({ hidden: true, guesses: [] });
    await xray(director, true);
    await a.guess(103, 104);
    await b.guess(...MISS);
    expect(answers()).toEqual([101, 101, 101, 101, 101]);
    await referee.start();
    expect(answers()).toEqual([null, 201, 201, null, null]);
    expect([...seen(a), ...seen(b)]).not.toContain(201);
    // 管理员不是导播也能关：开着的人走了总得有人能收回来。
    await owner.enter({ id: owner.tournament!.id }, director.match!.id);
    await xray(owner, false);
    expect(viewer.match!.question!.answer).toBeNull();
  });

  test("开 X 光只给当值页面，访客、监看、换岗和重连不能借用同账号的执裁视图", async () => {
    const { cup, matchId, owner, referee, director, viewer, a, b } = await audience();
    const monitor = arena.web(owner.userId);
    const desk = arena.web(owner.userId);
    const screen = arena.web(owner.userId);
    const registered = arena.web("普通观众");
    const change = (who: ArenaClient, role: "director" | "referee") =>
      who.send("cee.tournament.matchRole", { matchId, role });
    for (const page of [desk, monitor, screen, registered]) await page.enter(cup, matchId);
    await change(desk, "referee");
    await change(screen, "director");
    await xray(director, true);
    await a.guess(102, 101);
    const masked = {
      answer: null,
      hidden: false,
      guesses: [
        { correct: false, character: { id: 102 }, feedback: expect.anything() },
        { correct: true, character: null, feedback: null, franchise: null, partial: false },
      ],
    };
    for (const page of [director, referee, desk, screen]) {
      expect(page.match!.question!.answer?.id).toBe(101);
      expect(page.match!.question!.guesses[1]!.character?.id).toBe(101);
      expect(page.match!.question).not.toHaveProperty("refereeAnswer");
    }
    const reconnected = arena.web(owner.userId);
    await reconnected.enter(cup, matchId);
    for (const page of [registered, viewer, monitor, reconnected]) {
      expect(page.match!.xray).toBe(true);
      expect(page.match!.question).toMatchObject(masked);
      expect(seen(page)).toEqual([102]);
      expect(page.frames.join("")).not.toContain("refereeAnswer");
    }
    expect(b.match!.question).toMatchObject({ answer: null, guesses: [] });
    expect(a.match!.question!.answer).toBeNull();
    // 仅切换本页，其余在监看的同账号页面仍无权看题。
    await change(monitor, "director");
    expect(monitor.match!.question!.answer?.id).toBe(101);
    expect(reconnected.match!.question).toMatchObject(masked);
    await xray(director, false);
    expect(desk.match!.question!.refereeAnswer?.id).toBe(101);
    expect(screen.match!.question).not.toHaveProperty("refereeAnswer");
    await change(desk, "director");
    expect(desk.match!.question).not.toHaveProperty("refereeAnswer");
    await xray(director, true);
    await owner.send("cee.tournament.matchCrew", {
      tournamentId: cup.id,
      matchId,
      crew: {
        refereeIds: [cup.memberId("裁判1")],
        directorIds: [cup.memberId("导播1")],
        pauseWithoutDirector: false,
      },
    });
    for (const page of [monitor, screen, desk, reconnected]) {
      expect(page.match!.question).toMatchObject(masked);
      expect(page.match!.question).not.toHaveProperty("refereeAnswer");
    }
    await b.guess(...MISS);
    for (const page of [registered, viewer, monitor, reconnected]) {
      expect(page.match!.question!.answer?.id).toBe(101);
      expect(page.match!.question!.guesses[1]!.character?.id).toBe(101);
    }
  });

  test("关 X 光仅裁判可私下核题，播出用的答案与猜测表等到结题才揭晓", async () => {
    const { cup, matchId, owner, referee, director, viewer, a, b } = await audience();
    await owner.enter(cup, matchId);
    const all = [owner, referee, director, viewer, a, b];
    expect(owner.match!.staffRole).toBe("standby");
    expect(owner.match!.question).not.toHaveProperty("refereeAnswer");
    await owner.send("cee.tournament.matchRole", { matchId, role: "referee" });
    for (const client of [owner, referee])
      expect(client.match!.question).toMatchObject({ answer: null, refereeAnswer: { id: 101 } });
    for (const client of [director, viewer, a, b])
      expect(client.frames.join("")).not.toContain("refereeAnswer");
    await a.guess(...MISS);
    for (const client of [director, viewer, a, b]) expect(seen(client)).not.toContain(101);
    for (const client of all) expect(client.match!.question!.answer).toBeNull();
    await b.guess(...MISS);
    for (const client of all) {
      expect(client.match!.question!.answer!.id).toBe(101);
      expect(client.match!.question).not.toHaveProperty("refereeAnswer");
    }
  });

  test("关 X 光只遮住实际猜中的记录，同名不同角色照常展示", async () => {
    const { viewer, director, a, b } = await audience(withFlow({ spectate: "live" }));
    const twin = tournamentCharacter(102, { nameCn: "角色101" });
    arena.data.getCharacter = async (id) => (id === 102 ? twin : tournamentCharacter(id));
    await a.guess(102, 101);
    for (const client of [viewer, director]) {
      expect(client.match!.question!.answer).toBeNull();
      expect(client.match!.question!.guesses).toMatchObject([
        { correct: false, character: { id: 102, nameCn: "角色101" }, feedback: expect.anything() },
        { correct: true, character: null, feedback: null },
      ]);
    }
    expect(a.match!.question!.guesses[0]!.character!.id).toBe(102);
    expect(b.match!.question!.guesses).toEqual([]);
  });

  test("暂停时冻结的剩余时间同样只给看得到作答的人", async () => {
    const { viewer, referee, a, b } = await audience(withFlow({ spectate: "settled" }));
    await arena.advance(10_000);
    await a.guess(901);
    b.disconnect();
    await arena.advance(GRACE);
    const left = (client: ArenaClient) =>
      client.match!.entrants.map((entrant) => entrant.remainingMs);
    expect(viewer.match!.pause).toEqual({ resumeAt: null });
    expect(left(viewer)).toEqual([null, null]);
    expect(left(a)).toEqual([55_000, null]);
    expect(left(referee)).toEqual([55_000, 45_000]);
  });

  test("执裁安排只给工作人员看，改安排只有管理员能做", async () => {
    const { cup, matchId, owner, viewer, referee, director, a } = await audience();
    await owner.enter(cup, matchId);
    for (const client of [viewer, a])
      expect(client.match).toMatchObject({
        referees: [],
        directors: [],
        crew: null,
        staff: [],
        hold: null,
      });
    for (const client of [referee, director]) {
      expect(client.match!.referees).toMatchObject([
        // 主办方只在监看，合议无需等他。
        { label: "主办方", online: false },
        { label: "裁判1", online: true },
      ]);
      expect(client.match).toMatchObject({ crew: null, staff: [], actions: { crew: false } });
    }
    expect(owner.match).toMatchObject({ crew: { refereeIds: null }, actions: { crew: true } });
    expect(owner.match!.staff.map(({ label }) => label)).toEqual(
      owner.tournament!.staff.map(({ label }) => label)
    );
  });

  test("只告诉选手主页有没有裁判名单，不说本场是谁", async () => {
    const { cup, owner, a } = await playing();
    expect(a.match).toMatchObject({ refereesListed: true, referees: [], staff: [] });
    await owner.send("cee.tournament.member", {
      tournamentId: cup.id,
      memberId: cup.memberId("主办方"),
      qqNumber: null,
      label: "主办方",
      staff: [],
      player: "none",
      teamId: null,
    });
    expect(a.match!.refereesListed).toBe(false);
  });

  test("赛事改为仅成员可见后，正在看的外人立刻收到空状态，再进不去；成员不受影响", async () => {
    const { cup, matchId, owner, viewer, a } = await audience();
    const { info, revision } = owner.tournament!;
    await owner.send("cee.tournament.info", {
      tournamentId: cup.id,
      revision,
      info: { ...info, visibility: "members" },
    });
    expect(viewer.match).toBeNull();
    const frames = viewer.frames.length;
    await a.guess(102);
    expect(viewer.frames).toHaveLength(frames);
    expect(a.match!.question!.guesses).toHaveLength(1);
    const enter = (id: string) =>
      viewer.code("cee.tournament.matchOpen", { tournamentId: cup.id, matchId: id });
    // 没权限看与不存在是同一个回应。
    expect([await enter(matchId), await enter("没有这一场")]).toEqual([
      "MATCH_NOT_FOUND",
      "MATCH_NOT_FOUND",
    ]);
  });
});

describe("赛事保密：线索与检索", () => {
  test("没放行的线索对所有人都不出现；放行同系列时只说是不是", async () => {
    const { owner, a } = await playing({
      rules: (rules) => ({ ...rules, clues: ["gender", "franchise"] }),
    });
    await a.guess(102, 901);
    for (const client of [a, owner]) {
      const [near, unknown] = client.match!.question!.guesses;
      expect(near).toMatchObject({ franchise: true, partial: false });
      expect(unknown!.franchise).toBeNull();
      const { gender, tags, extraTags, sharedAppearances, ...rest } = near!.feedback!;
      expect(gender.comparison).toBe("no");
      expect([tags, extraTags, sharedAppearances]).toEqual([[], [], []]);
      for (const value of Object.values(rest))
        expect(value).toEqual({ value: "?", comparison: "?" });
    }
  });

  test("猜的是本方已锁的系列时不给任何线索", async () => {
    const { owner, a, b } = await playing();
    await a.guess(101);
    await b.guess(...MISS);
    arena.answers = [102];
    await owner.start();
    await a.guess(103);
    expect(a.match!.question!.guesses).toMatchObject([
      { banned: true, feedback: null, franchise: null, character: { id: 103 } },
    ]);
  });

  test("检索结果里名字一模一样的才带代表作品，分得清的一律不带", async () => {
    const { a } = await playing();
    const kita = (id: number, nameCn = "喜多") => ({ id, name: "喜多", nameCn });
    arena.data.searchCharacters = async () => [kita(1), kita(2), kita(3, "喜多川"), kita(4, "")];
    const asked: number[] = [];
    arena.data.getRawCharacter = async (id) => {
      asked.push(id);
      const work = (nameCn: string, heat: number) => ({ name: "", nameCn, heat });
      const appearances = [work(`冷门作品${id}`, 1), work(`热门作品${id}`, 9)];
      return { ...kita(id), appearances: id === 4 ? [] : appearances } as unknown as Awaited<
        ReturnType<typeof arena.data.getRawCharacter>
      >;
    };
    const { results } = await a.send("cee.tournament.characterSearch", { keyword: "喜多" });
    expect(results).toEqual([
      { ...kita(1), work: "热门作品1" },
      { ...kita(2), work: "热门作品2" },
      kita(3, "喜多川"),
      // 没写中文名的看着也是「喜多」；查不到作品就照旧。
      kita(4, ""),
    ]);
    expect(asked).toEqual([1, 2, 4]);
  });

  test("检索只给此刻轮到作答的选手", async () => {
    setup();
    const cup = await openCup(arena);
    await openMatch(cup);
    const [a] = cup.teams[0]!;
    const search = (client: ArenaClient) =>
      client.code("cee.tournament.characterSearch", { keyword: "101" });
    expect(await search(a!)).toBe("INVALID_PHASE");
    arena.answers = [101];
    await cup.owner.start();
    expect(await search(a!)).toBeNull();
    expect(await search(cup.owner)).toBe("FORBIDDEN");
    expect(await search(arena.client())).toBe("MATCH_NOT_OPEN");
    await a!.guess(101);
    expect(await search(a!)).toBe("CANNOT_GUESS");
  });

  test("规则关了作品搜索，直接发命令也查不到；按名字找角色不受影响", async () => {
    const { a } = await playing({
      rules: (rules) => ({ ...rules, settings: { ...rules.settings, subjectSearch: false } }),
    });
    expect(await a.code("cee.tournament.subjectSearch", { keyword: "作品" })).toBe(
      "SUBJECT_SEARCH_DISABLED"
    );
    expect(await a.code("cee.tournament.subjectCharacters", { subjectId: 1 })).toBe(
      "SUBJECT_SEARCH_DISABLED"
    );
    expect(await a.code("cee.tournament.characterSearch", { keyword: "101" })).toBeNull();
  });
});
