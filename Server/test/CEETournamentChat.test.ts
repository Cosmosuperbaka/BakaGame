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
  for (const client of [manager, publicView, web]) expect(client.match!.chat.channel).toBeNull();
  await chat(a, "只有同队应知", "team");
  await director.send("cee.tournament.xray", { on: true });
  for (const client of [a, mate, owner, director]) expect(texts(client)).toContain("只有同队应知");
  await chat(director, "导播就位", "all");
  await chat(owner, "请继续", "all");
  expect(texts(b)).toEqual(["开始 吧", "导播就位", "请继续"]);
  expect(b.match!.chat.messages.map((m) => m.role)).toEqual(["player", "director", "referee"]);
  await a.guess(101);
  expect(a.match!.chat.channel).toBe("all");
  await chat(b, "这题真难", "all");
  const late = arena.web("后来的人");
  await late.enter(cup, matchId);
  for (const who of [b, late, web, manager, publicView]) {
    expect(who.frames.join("")).not.toContain("只有同队应知");
    expect(texts(who)).toContain("这题真难");
  }
  expect(texts(mate)).toContain("只有同队应知");
  expect(JSON.stringify(mate.match!.chat)).not.toContain(mate.userId!);
  expect(JSON.stringify(mate.match!.chat)).not.toContain(a.userId!);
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
