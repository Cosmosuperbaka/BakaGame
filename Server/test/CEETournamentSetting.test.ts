// 裁判出题：系统不抽题，由裁判选角色；选了谁在开题之前只有本场裁判知道。
import { afterEach, describe, expect, test } from "bun:test";
import {
  CEETournamentArena,
  MISS,
  openCup,
  openMatch,
  withFlow,
  type ArenaClient,
} from "./support/CEETournamentArena";
import type { CEETournamentFlow, CEETournamentMatchRules } from "../src/shared/CEETournament";

let arena: CEETournamentArena;
afterEach(() => {
  arena.finish();
});

const byReferee =
  (flow: Partial<CEETournamentFlow> = {}) =>
  (rules: CEETournamentMatchRules): CEETournamentMatchRules => ({
    ...withFlow(flow)(rules),
    settings: { ...rules.settings, answerMode: "manual" },
  });
/** 主办方自己也在裁判名单里；`referees` 是另外到场的几位。 */
async function setup(referees = 0, flow: Partial<CEETournamentFlow> = {}) {
  arena = new CEETournamentArena();
  const cup = await openCup(arena, { referees, directors: 1, rules: byReferee(flow) });
  const [a, b] = [cup.teams[0]![0]!, cup.teams[1]![0]!];
  const director = cup.directors[0]!;
  const viewer = arena.web();
  const matchId = await openMatch(cup, {
    clients: [cup.owner, a, b, director, viewer, ...cup.referees],
  });
  return { cup, matchId, owner: cup.owner, referees: cup.referees, a, b, director, viewer };
}
const pick = (client: ArenaClient, characterId: number, number = client.number + 1) =>
  client.rule({ kind: "start", number, force: false, characterId });
const pickCode = (client: ArenaClient, characterId: number) =>
  client.ruleCode({ kind: "start", number: client.number + 1, force: false, characterId });
const search = (client: ArenaClient) =>
  client.code("cee.tournament.characterSearch", { keyword: "501" });

describe("裁判出题", () => {
  test("裁判手选角色和玩家作答不套用系统抽题的人气范围", async () => {
    arena = new CEETournamentArena();
    const cup = await openCup(arena, {
      rules: (rules) => ({ ...byReferee()(rules), answerPopularity: { min: 0, max: 0 } }),
    });
    await openMatch(cup);
    arena.data.chooseRandomCharacter = async () => {
      throw new Error("裁判手选不应随机抽题");
    };
    await pick(cup.owner, 501);
    expect(await cup.teams[0]![0]!.guessCode(501)).toBeNull();
    await cup.teams[1]![0]!.guess(...MISS);
    expect(cup.owner.match!.question!.answer!.id).toBe(501);
  });

  test("开题要带上选好的角色，答案就是它；同一场里不能重复出", async () => {
    const { owner, a, b } = await setup();
    expect(await owner.startCode()).toBe("ANSWER_REQUIRED");
    expect(await pick(owner, 501)).toEqual({ pending: false });
    await a.guess(501);
    await b.guess(...MISS);
    expect(owner.match!.question).toMatchObject({ number: 1, answer: { id: 501 } });
    expect(a.scores()).toEqual([3, 0]);
    expect(await pickCode(owner, 501)).toBe("ANSWER_USED");
    expect(await pickCode(owner, 502)).toBeNull();
    expect(owner.number).toBe(2);
  });

  test("系统抽题的场次不能自己带角色", async () => {
    arena = new CEETournamentArena();
    const cup = await openCup(arena);
    await openMatch(cup);
    expect(await pickCode(cup.owner, 501)).toBe("MATCH_CHANGED");
    expect(cup.owner.number).toBe(0);
  });

  test("自动进行的场次也等裁判选好角色，不会自己抽一题", async () => {
    const { owner } = await setup(0, { autoStart: true });
    await arena.advance(120_000);
    expect(owner.match).toMatchObject({ autoStartAt: null, question: null });
    await pick(owner, 501);
    expect(owner.number).toBe(1);
  });

  test("只有本场的裁判能检索角色；选手轮到作答时照旧，观众与导播不行", async () => {
    const { owner, a, director, viewer } = await setup();
    const subjects = (client: ArenaClient) =>
      client.code("cee.tournament.subjectSearch", { keyword: "作品" });
    expect([await search(owner), await subjects(owner)]).toEqual([null, null]);
    expect([await search(director), await search(viewer)]).toEqual(["FORBIDDEN", "FORBIDDEN"]);
    expect(await search(a)).toBe("INVALID_PHASE");
    await pick(owner, 501);
    expect([await search(a), await search(owner)]).toEqual([null, null]);
  });

  test("几位裁判合议时看得到选的是谁；导播、选手与观众开题前后都看不到", async () => {
    const { owner, referees, a, b, director, viewer } = await setup(1);
    const [second] = referees as [ArenaClient];
    expect(await pick(owner, 501)).toEqual({ pending: true });
    for (const referee of [owner, second])
      expect(referee.match!.motion).toMatchObject({
        ruling: { kind: "start", number: 1 },
        pick: { id: 501, nameCn: "角色501" },
      });
    expect(director.match!.motion).toMatchObject({ by: "主办方", pick: null });
    for (const client of [a, b, viewer]) expect(client.match!.motion).toBeNull();
    expect(await second.vote(true)).toBeNull();
    expect(owner.match!.question).toMatchObject({ number: 1 });
    for (const client of [a, b, director, viewer]) {
      const text = client.frames.join("");
      expect(text).not.toMatch(/角色501|"id":501\b/);
      expect(text).not.toContain("characterId");
    }
    // 裁判自己收到的裁决里也不带编号，只有给他看的那一份资料。
    expect(owner.frames.join("")).not.toContain("characterId");
  });

  test("查角色资料的这段时间里别人先提了别的，这一次就不算", async () => {
    const { owner, referees } = await setup(1);
    const [second] = referees as [ArenaClient];
    const getCharacter = arena.data.getCharacter.bind(arena.data);
    let release = () => {};
    arena.data.getCharacter = async (id, settings) => {
      await new Promise<void>((resolve) => (release = resolve));
      return getCharacter(id, settings);
    };
    const slow = pickCode(owner, 501);
    await arena.advance(0);
    arena.data.getCharacter = getCharacter;
    expect(await pickCode(second, 502)).toBeNull();
    release();
    expect(await slow).toBe("MOTION_PENDING");
    expect(owner.match!.motion).toMatchObject({ by: "裁判1", pick: { id: 502 } });
  });

  test("查角色资料时切到导播，原页面的选题不能再发起合议", async () => {
    const { owner, matchId } = await setup(1);
    const gate = Promise.withResolvers<void>();
    const read = arena.data.getCharacter.bind(arena.data);
    arena.data.getCharacter = async (id, settings) => {
      await gate.promise;
      return read(id, settings);
    };
    const pending = pickCode(owner, 501);
    await arena.advance(0);
    await owner.send("cee.tournament.matchRole", { matchId, role: "director" });
    gate.resolve();
    expect(await pending).toBe("FORBIDDEN");
    expect(owner.match).toMatchObject({ staffRole: "director", motion: null, question: null });
  });

  test("查角色资料时提案人被调离本场，不能再发起合议", async () => {
    const { owner, cup, matchId, referees } = await setup(1);
    const gate = Promise.withResolvers<void>();
    const read = arena.data.getCharacter.bind(arena.data);
    arena.data.getCharacter = async (id, settings) => {
      await gate.promise;
      return read(id, settings);
    };
    const pending = pickCode(referees[0]!, 501);
    await owner.send("cee.tournament.matchCrew", {
      tournamentId: cup.id,
      matchId,
      crew: {
        refereeIds: [cup.memberId("主办方")],
        directorIds: null,
        pauseWithoutDirector: false,
      },
    });
    gate.resolve();
    expect(await pending).toBe("FORBIDDEN");
    expect(owner.match).toMatchObject({ motion: null, question: null });
  });
});
