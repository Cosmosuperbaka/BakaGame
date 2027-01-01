import { afterEach, expect, test } from "bun:test";
import { CHAT_LIMIT } from "../src/config/Constants";
import { CEE_TOURNAMENT_GRACE_MS as GRACE } from "../src/application/tournament/CEETournamentRuntime";
import {
  CEETournamentArena,
  SITE_ADMIN,
  openCup,
  openMatch,
  openPlaying,
  type ArenaClient,
} from "./support/CEETournamentArena";

let arena: CEETournamentArena;
const setup = () => (arena = new CEETournamentArena());
afterEach(() => arena.finish());

const chat = (who: ArenaClient, text: string, channel: "all" | "team") =>
  who.send("cee.tournament.chat", { matchId: who.match!.id, text, channel });
const texts = (who: ArenaClient) => who.match!.chat.messages.map((item) => item.text);

test("准备与结算全场可见，答题队聊只给当时的队友和本场裁判导播，X 光也不公开", async () => {
  const cup = await openCup(setup(), {
    players: 2,
    directors: 1,
    rules: (rules) => ({ ...rules, settings: { ...rules.settings, nonstopMode: false } }),
  });
  const matchId = await openMatch(cup);
  const { owner, teams, directors } = cup;
  const a = teams[0]![0]!,
    mate = teams[0]![1]!,
    b = teams[1]![0]!,
    director = directors[0]!;
  const publicView = arena.web();
  const manager = arena.web(SITE_ADMIN);
  const web = arena.web(mate.userId);
  for (const client of [director, publicView, manager, web]) await client.enter(cup, matchId);
  expect(a.match!.chat.channel).toBe("all");
  await chat(a, "  开始   吧  ", "all");
  expect(texts(publicView)).toEqual(["开始 吧"]);
  arena.answers = [101];
  await owner.start();
  expect(a.match!.chat.channel).toBe("team");
  expect(manager.match!.chat.channel).toBe("all");
  for (const client of [publicView, web]) expect(client.match!.chat.channel).toBeNull();
  await chat(a, "只有同队应知", "team");
  await director.send("cee.tournament.xray", { on: true });
  for (const client of [a, mate, owner, director, manager])
    expect(texts(client)).toContain("只有同队应知");
  await chat(director, "导播就位", "all");
  await chat(owner, "请继续", "all");
  expect(director.match!.chat.messages.map((item) => item.mine)).toEqual([
    false,
    false,
    true,
    false,
  ]);
  expect(owner.match!.chat.messages.map((item) => item.mine)).toEqual([false, false, false, true]);
  expect(a.match!.chat.messages.map((item) => item.mine)).toEqual([true, true, false, false]);
  expect(publicView.match!.chat.messages.every((item) => !item.mine)).toBe(true);
  expect(JSON.stringify(director.match!.chat)).not.toContain("senderAccountId");
  expect(texts(b)).toEqual(["开始 吧", "导播就位", "请继续"]);
  expect(b.match!.chat.messages.map((m) => m.role)).toEqual(["player", "director", "referee"]);
  await a.guess(101);
  expect(a.match!.chat.channel).toBe("all");
  await chat(b, "这题真难", "all");
  const late = arena.web("后来的人");
  await late.enter(cup, matchId);
  for (const who of [b, late, web, publicView]) {
    expect(who.frames.join("")).not.toContain("只有同队应知");
    expect(texts(who)).toContain("这题真难");
  }
  expect(texts(mate)).toContain("只有同队应知");
  expect(JSON.stringify(mate.match!.chat)).not.toContain(mate.userId!);
  expect(JSON.stringify(mate.match!.chat)).not.toContain(a.userId!);
});

for (const duty of ["裁判", "导播"] as const)
  test(`${duty}只能看任内的队聊，离线不影响资格，补任不继承旧消息`, async () => {
    const { cup, owner, matchId, a } = await openPlaying(setup(), {
      referees: duty === "裁判" ? 3 : 0,
      directors: duty === "导播" ? 3 : 0,
    });
    const [first, next, absent] = (duty === "裁判" ? cup.referees : cup.directors) as [
      ArenaClient,
      ArenaClient,
      ArenaClient,
    ];
    const assign = (...numbers: number[]) => {
      const ids = numbers.map((n) => cup.memberId(`${duty}${n}`));
      return owner.send("cee.tournament.matchCrew", {
        tournamentId: cup.id,
        matchId,
        crew: {
          refereeIds: duty === "裁判" ? ids : null,
          directorIds: duty === "导播" ? ids : null,
          pauseWithoutDirector: false,
        },
      });
    };
    await assign(1, 3);
    await first.enter(cup, matchId);
    await next.enter(cup, matchId);
    await chat(a, "交接之前", "team");
    expect(texts(first)).toEqual(["交接之前"]);
    expect(texts(next)).toEqual([]);
    await assign(1, 2, 3);
    await absent.enter(cup, matchId);
    await chat(a, "共同在任", "team");
    expect(texts(absent)).toEqual(["交接之前", "共同在任"]);
    expect(texts(first)).toEqual(texts(absent));
    expect(texts(next)).toEqual(["共同在任"]);
    expect(next.frames.join("")).not.toContain("交接之前");
    await assign(2, 3);
    expect(texts(first)).toEqual([]);
    await chat(a, "离任期间", "team");
    await assign(1, 2, 3);
    expect(texts(first)).toEqual(["交接之前", "共同在任"]);
    expect(texts(next)).toEqual(["共同在任", "离任期间"]);
    expect(first.frames.join("")).not.toContain("离任期间");
  });

test("拒绝冒充全场发言、跨阶段误发、错误房间、空文本和观众发言", async () => {
  const { a, b, owner, cup, matchId } = await openPlaying(setup());
  const guest = arena.client("观众");
  await guest.enter(cup, matchId);
  const message = { matchId, channel: "team", text: "保密" } as const;
  expect(await guest.code("cee.tournament.chat", message)).toBe("FORBIDDEN");
  expect(await a.code("cee.tournament.chat", { ...message, matchId: "other" })).toBe(
    "MATCH_CHANGED"
  );
  expect(await a.code("cee.tournament.chat", { ...message, channel: "all" })).toBe("INVALID_PHASE");
  expect(await a.code("cee.tournament.chat", { ...message, text: "   " })).toBe("EMPTY_MESSAGE");
  b.disconnect();
  await arena.advance(GRACE);
  expect(a.match!.pause).not.toBeNull();
  expect(a.match!.chat.channel).toBe("team");
  await chat(a, "暂停中", "team");
  expect(texts(b)).toEqual([]);
  expect(texts(owner)).toEqual(["暂停中"]);
  await owner.rule({ kind: "void", number: 1, note: "本题作废" });
  expect(await a.code("cee.tournament.chat", message)).toBe("INVALID_PHASE");
  expect(texts(guest)).toEqual([]);
});

test("只保留近期消息，离开该场后不能沿用旧身份发言", async () => {
  const { a, owner, matchId } = await openPlaying(setup());
  for (let n = 0; n < CHAT_LIMIT + 3; n++) await chat(owner, String(n), "all");
  expect(texts(a)).toHaveLength(CHAT_LIMIT);
  expect(texts(a)[0]).toBe("3");
  await a.send("cee.tournament.matchClose", {});
  expect(await a.code("cee.tournament.chat", { matchId, text: "晚到", channel: "team" })).toBe(
    "MATCH_NOT_OPEN"
  );
});
