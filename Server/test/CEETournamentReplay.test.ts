// 打完的对局逐题重放：谁能看、什么时候能看，以及每一步还原得对不对。
import { afterEach, describe, expect, test } from "bun:test";
import type { CEETournamentMatchRules } from "../src/shared/CEETournament";
import { CEE_TOURNAMENT_RESUME_MS as RESUME } from "../src/application/tournament/CEETournamentMatches";
import {
  CEETournamentArena,
  MISS,
  openPlaying,
  QUICK,
  withFlow,
  withScoring,
  type ArenaClient,
} from "./support/CEETournamentArena";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});

/** 两题打完：第一题左边猜中，第二题左边先错一次再猜中，右边都没猜中。 */
async function finished(options: Parameters<typeof openPlaying>[1] = {}) {
  arena = new CEETournamentArena();
  const opened = await openPlaying(arena, { rules: withScoring(QUICK), ...options });
  const { cup, matchId, owner, a, b } = opened;
  const target = { tournamentId: cup.id, matchId };
  const early = await a.code("cee.tournament.matchLog", target);
  await a.guess(101);
  await b.guess(...MISS);
  arena.answers = [201];
  await owner.start();
  await a.guess(202, 201);
  await b.guess(...MISS);
  expect(owner.match!.result).not.toBeNull();
  return { ...opened, target, early };
}
const question =
  (client: ArenaClient, target: { tournamentId: string; matchId: string }) => (number: number) =>
    client.send("cee.tournament.matchQuestion", { ...target, number });

describe("赛事回放", () => {
  /** 读到日志但还没交还给调用者时，允许另一条连接先改赛事。 */
  function holdLog() {
    const read = arena.store.events.bind(arena.store);
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    arena.store.events = async (matchId) => {
      const events = await read(matchId);
      entered.resolve();
      await gate.promise;
      return events;
    };
    return { reading: entered.promise, release: gate.resolve };
  }

  test("每题独立 BP 的回放逐步显示锁，首猜即命中不提前列出答案系列", async () => {
    const bans = { every: 1, onOvertime: false, betweenGames: true };
    const { target } = await finished({ rules: withScoring({ ...QUICK, bans }) });
    const read = question(arena.client(), target);
    expect((await read(1)).steps[0]!.entrants[0]!.bans).toEqual([]);
    const second = await read(2);
    expect(second.before.entrants[0]!.bans).toEqual([]);
    expect(second.steps[0]!.entrants[0]!.bans).toEqual(["系列2"]);
    expect(second.steps[1]!.entrants[0]!.bans).toEqual(["系列2"]);
    expect(second.after.entrants[0]!.bans).toEqual([]);
  });

  test("赛后现场仍能聊天，首次回放和缓存回放都不带现场消息", async () => {
    const { target, owner, a } = await finished();
    await owner.send("cee.tournament.chat", {
      matchId: target.matchId,
      channel: "all",
      text: "辛苦了",
    });
    expect(a.match!.chat.messages.at(-1)?.text).toBe("辛苦了");
    for (const viewer of [arena.client(), owner]) {
      const { match } = await viewer.send("cee.tournament.matchLog", target);
      expect(match.chat).toEqual({ channel: null, messages: [] });
    }
    expect(owner.match!.chat.messages.at(-1)?.text).toBe("辛苦了");
  });

  test("共用一次日志读取，改为仅成员后只给仍有资格的人看回放和单题", async () => {
    const { target, owner, a } = await finished();
    const viewer = arena.client();
    const gate = holdLog();
    const pending = Promise.all([
      viewer.code("cee.tournament.matchLog", target),
      viewer.code("cee.tournament.matchQuestion", { ...target, number: 1 }),
      a.code("cee.tournament.matchLog", target),
    ]);
    await gate.reading;
    const { info, revision } = owner.tournament!;
    await owner.send("cee.tournament.info", {
      tournamentId: target.tournamentId,
      revision,
      info: { ...info, visibility: "members" },
    });
    gate.release();
    expect(await pending).toEqual(["MATCH_NOT_FOUND", "MATCH_NOT_FOUND", null]);
    expect(arena.store.calls.events).toBe(1);
  });

  test("读日志期间整届赛事被删除，不能再交付旧实例的回放", async () => {
    const { target } = await finished();
    const gate = holdLog();
    const pending = arena.client().code("cee.tournament.matchLog", target);
    await gate.reading;
    await arena.service.admin.remove(target.tournamentId);
    gate.release();
    expect(await pending).toBe("MATCH_NOT_FOUND");
  });

  test("等待读回比分时管理员已被撤下，不得改判", async () => {
    const { target, owner, cup, a, b } = await finished();
    await owner.send("cee.tournament.rosterAdd", {
      tournamentId: cup.id,
      entries: [
        {
          qqNumber: arena.qqOf("管理员"),
          label: "管理员",
          grant: { staff: ["admin"], player: false, teamId: null },
        },
      ],
    });
    for (const client of [owner, a, b]) await client.send("cee.tournament.matchClose", {});
    await arena.housekeep();
    const gate = holdLog();
    const before = owner.tournament!.matches[0]!.result;
    const pending = arena.client("管理员").code("cee.tournament.matchAward", {
      ...target,
      ranking: [...cup.entrantIds].reverse().map((id) => [id]),
      note: "复核赛果",
    });
    await gate.reading;
    await owner.send("cee.tournament.memberRemove", {
      tournamentId: cup.id,
      memberId: cup.memberId("管理员"),
    });
    gate.release();
    expect(await pending).toBe("FORBIDDEN");
    expect(owner.tournament!.matches[0]!.result).toEqual(before);
  });

  test("没打完不给；打完后观众也能看，先列出各题，再按题号取经过", async () => {
    const { target, early, cup } = await finished();
    expect(early).toBe("MATCH_NOT_FINISHED");
    const viewer = arena.client();
    const { match, questions } = await viewer.send("cee.tournament.matchLog", target);
    expect(match.result!.wins).toEqual([1, 0]);
    expect(questions.map(({ number, game, voided }) => [number, game, voided])).toEqual([
      [1, 1, false],
      [2, 1, false],
    ]);

    const second = await question(viewer, target)(2);
    const [left, right] = cup.entrantIds as [string, string];
    expect(second.before.board.rows.map(({ score }) => score)).toEqual([3, 0]);
    expect(second.after.board.rows.map(({ score }) => score)).toEqual([6, 0]);
    expect(second.question).toMatchObject({ phase: "settled", answer: { id: 201 } });
    expect(second.question.guesses.map(({ entrantId, correct }) => [entrantId, correct])).toEqual([
      [left, false],
      [left, true],
      ...MISS.map(() => [right, false]),
    ]);
    // 每一步只带变了的那一方，照着往下推就是当时的样子。
    expect(second.before.entrants.map(({ status, attempts }) => [status, attempts])).toEqual([
      ["playing", 0],
      ["playing", 0],
    ]);
    expect(second.steps.map(({ entrants }) => entrants)).toEqual([
      [{ id: left, status: "playing", attempts: 1 }],
      [{ id: left, status: "solved", attempts: 2 }],
      [{ id: right, status: "playing", attempts: 1 }],
      [{ id: right, status: "playing", attempts: 2 }],
      [{ id: right, status: "missed", attempts: 3 }],
    ]);
    expect(await viewer.code("cee.tournament.matchQuestion", { ...target, number: 3 })).toBe(
      "QUESTION_NOT_FOUND"
    );
  });

  test("在赛事主页里看回放也能取角色图；没打开赛事的取不到", async () => {
    const { cup, target } = await finished();
    const picture = { characterId: 201, size: "grid" } as const;
    const passerby = arena.client();
    expect(await passerby.code("cee.tournament.characterImage", picture)).toBe(
      "TOURNAMENT_NOT_OPEN"
    );
    const reader = arena.client();
    await reader.send("cee.tournament.open", { tournamentId: cup.id });
    // 日志里不留图片地址，要另取。
    const { question: played } = await question(reader, target)(2);
    expect(played.answer).toEqual(expect.not.objectContaining({ imageUrl: expect.anything() }));
    expect(await reader.send("cee.tournament.characterImage", picture)).toEqual({
      imageUrl: "https://images.invalid/201.jpg",
    });
    // 从链接直接进到这一场的观众没有打开赛事主页。
    const viewer = arena.client();
    await viewer.enter(cup, target.matchId);
    expect(await viewer.send("cee.tournament.characterImage", picture)).toHaveProperty("imageUrl");
  });

  test("延迟公开时答题中途裁定，赛果落定后回放完整给出命中和答案", async () => {
    arena = new CEETournamentArena();
    const { cup, owner, matchId, a } = await openPlaying(arena, {
      rules: withFlow({ spectate: "settled" }),
    });
    const target = { tournamentId: cup.id, matchId };
    const viewer = arena.web();
    await viewer.enter(cup, matchId);
    await owner.send("cee.tournament.xray", { on: true });
    await a.guess(102, 101);
    expect(viewer.match!.question).toMatchObject({ hidden: true, answer: null, guesses: [] });
    expect(await viewer.code("cee.tournament.matchQuestion", { ...target, number: 1 })).toBe(
      "MATCH_NOT_FINISHED"
    );
    await owner.send("cee.tournament.matchAward", {
      ...target,
      ranking: cup.entrantIds.map((id) => [id]),
      note: "提前终止",
    });
    for (const client of [viewer, arena.web("登录观众")]) {
      const replay = await question(client, target)(1);
      expect(replay.question).toMatchObject({
        hidden: false,
        answer: { id: 101 },
        guesses: [
          { character: { id: 102 } },
          { correct: true, character: { id: 101 }, feedback: expect.anything() },
        ],
      });
      expect(replay.question).not.toHaveProperty("refereeAnswer");
      expect(replay.sealed).toEqual([replay.question.guesses[1]!.id]);
    }
  });

  test("回放只给赛制放行的线索，兼容旧版由导播公开答案的记录", async () => {
    const rules = (base: CEETournamentMatchRules): CEETournamentMatchRules => ({
      ...withFlow({ spectate: "settled", reveal: "director" })(withScoring(QUICK)(base)),
      clues: ["gender"],
    });
    const { target } = await finished({ rules });
    const { question: shown } = await question(arena.client(), target)(2);
    expect(shown.answer).toMatchObject({ id: 201 });
    expect(shown.hidden).toBe(false);
    for (const { character, feedback } of shown.guesses) {
      expect(character).not.toBeNull();
      expect(feedback!.gender.comparison).not.toBe("?");
      expect(feedback!.popularity).toEqual({ value: "?", comparison: "?" });
    }
  });

  test("到时没猜、暂停与作废都有自己的一步", async () => {
    arena = new CEETournamentArena();
    const { cup, matchId, owner, a, b } = await openPlaying(arena, { rules: withScoring(QUICK) });
    await a.guess(102);
    a.disconnect();
    await arena.advance(10_000);
    const back = arena.client(a.userId);
    await back.enter(cup, matchId);
    await owner.rule({ kind: "resume", force: false });
    await arena.advance(RESUME);
    await arena.advance(60_000);
    await owner.rule({ kind: "void", number: 1, note: "题目有误" });
    await owner.send("cee.tournament.matchAward", {
      tournamentId: cup.id,
      matchId,
      ranking: cup.entrantIds.map((id) => [id]),
      note: "提前结束",
    });
    const target = { tournamentId: cup.id, matchId };
    const { questions } = await b.send("cee.tournament.matchLog", target);
    expect(questions).toMatchObject([{ number: 1, voided: true }]);
    const { steps, question: shown, after } = await question(b, target)(1);
    expect(steps.map(({ type }) => type).slice(0, 4)).toEqual([
      "guess",
      "paused",
      "resumed",
      "elapsed",
    ]);
    expect(shown).toMatchObject({ phase: "voided", voidNote: "题目有误" });
    expect(after.board.rows.map(({ score }) => score)).toEqual([0, 0]);
  });

  test("没开打就裁定的没有回放；看不到赛况的人问不出有没有这一场", async () => {
    const { target, cup, owner } = await finished({ info: { visibility: "members" } });
    expect(await arena.client().code("cee.tournament.matchLog", target)).toBe("MATCH_NOT_FOUND");
    const { matchIds } = await owner.send("cee.tournament.matchCreate", {
      tournamentId: cup.id,
      matches: [
        {
          match: {
            title: "表演赛",
            startAt: arena.now,
            endAt: arena.now + 3_600_000,
            contest: {
              mode: "exhibition",
              stageId: null,
              sides: [
                { name: "甲", memberIds: [cup.memberId("选手1之1")] },
                { name: "乙", memberIds: [cup.memberId("选手2之1")] },
              ],
            },
            bestOf: null,
            rules: {},
          },
          crew: { refereeIds: null, directorIds: null, pauseWithoutDirector: false },
        },
      ],
    });
    const unplayed = { tournamentId: cup.id, matchId: matchIds[0]! };
    const { matches } = owner.tournament!;
    const { entrantIds } = matches.find(({ id }) => id === unplayed.matchId)!;
    await owner.send("cee.tournament.matchAward", {
      ...unplayed,
      ranking: entrantIds.map((id) => [id]),
      note: "没有到场",
    });
    expect(await owner.code("cee.tournament.matchLog", unplayed)).toBe("MATCH_NOT_PLAYED");
  });

  test("改判之后再看，赛果是新的", async () => {
    const { target, owner, cup } = await finished();
    const viewer = arena.client();
    await viewer.send("cee.tournament.matchLog", target);
    const [first, second] = cup.entrantIds as [string, string];
    await owner.send("cee.tournament.matchAward", {
      ...target,
      ranking: [[second], [first]],
      note: "申诉成立",
    });
    const { match } = await viewer.send("cee.tournament.matchLog", target);
    expect(match.result).toMatchObject({ note: "申诉成立", ranking: [[second], [first]] });
    expect(match.stats!.lines.length).toBeGreaterThan(0);
    // 正常打完的，头一次裁定就是改判；回放给所有人看，不写是谁。
    expect(match.rulings).toMatchObject([{ kind: "reaward", note: "申诉成立", by: null }]);
  });

  test("翻题不重复读库；刚打完还没写进库时先等它写好", async () => {
    const { target, owner } = await finished();
    // 没有等写库的这一轮先过去，直接来看。
    arena.store.calls.events = 0;
    const viewer = arena.client();
    await viewer.send("cee.tournament.matchLog", target);
    for (const number of [1, 2, 1]) await question(viewer, target)(number);
    await owner.send("cee.tournament.matchLog", target);
    expect(arena.store.calls.events).toBe(1);
  });
});
