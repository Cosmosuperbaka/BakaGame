import { expect, test } from "bun:test";

import type { CEERankedSeriesAudit } from "../src/application/CEERankedStore";
import { EventLogger } from "../src/infrastructure/EventLogger";
import { currentNeteaseOwnerIp } from "../src/infrastructure/music/MusicIpScope";
import type { GameReplayRepository } from "../src/infrastructure/db/GameRecordRepository";
import type { StoredGameRecordRound } from "../src/infrastructure/db/GameRecordRepository";
import type {
  GameReplay,
  GameReplayItem,
  GameReplayRound,
  RankedReplay,
} from "../src/shared/Index";
import { createAccountTestApp } from "./AccountFixtures";
import type { SongDetails } from "../src/shared/Index";

/** 与真实仓储同一口径：逐回合核对身份，整局没有一回合可看时返回空。 */
const memoryReplays = (rounds: StoredGameRecordRound[]) => {
  const reads: string[] = [];
  const mine = (id: string, userId: string) => {
    reads.push(userId);
    return id === "record"
      ? rounds.filter((round) => round.players.some((player) => player.userId === userId))
      : [];
  };
  const records: GameReplayRepository = {
    listReplays: async ({ userId }) => {
      const found = mine("record", userId);
      return found.length > 0
        ? { total: 1, items: [{ id: "record", game: "cee", roomId: "1234", rounds: found }] }
        : { total: 0, items: [] };
    },
    listReplayRounds: async (id, userId) => {
      const found = mine(id, userId);
      return found.length > 0
        ? {
            game: "cee",
            roomId: "1234",
            rounds: found.map(({ number, startedAt, endedAt, players }) => ({
              number,
              startedAt,
              endedAt,
              playerCount: players.length,
            })),
          }
        : null;
    },
    getReplayRound: async (id, userId, number) => {
      const round = mine(id, userId).find((item) => item.number === number);
      return round ? { game: "cee", round } : null;
    },
  };
  return { reads, records };
};

test("回放先验证会话，逐回合核对身份并剔除内部字段", async () => {
  const rounds: StoredGameRecordRound[] = [];
  const { reads, records } = memoryReplays(rounds);
  const { app, rpc, signIn } = createAccountTestApp({ replays: { records } });
  for (const [path, input] of [
    ["replays/list", { limit: 20, offset: 0 }],
    ["replays/get", { id: "record" }],
    ["replays/round", { id: "record", number: 1 }],
    ["replays/songAudio", { id: "record", number: 1 }],
    ["replays/ranked", { seriesId: "series" }],
    ["replays/characterImage", { characterId: 1, size: "grid" }],
  ] as const)
    expect((await rpc(path, input)).status).toBe(401);
  expect(reads).toEqual([]);

  const { cookie } = await signIn("234567891");
  const { body: me } = await rpc<{ id: string }>("account/me", undefined, cookie);
  const player = { userId: me.id, playerId: "seat-one", name: "梨", score: 10 };
  const round: StoredGameRecordRound = {
    number: 1,
    startedAt: new Date(1000),
    endedAt: new Date(3000),
    players: [player, { playerId: "seat-two", userId: "other-account", name: "桃", score: 20 }],
    summary: { answer: { name: "甲" } },
    timeline: [
      { type: "guess", at: 2000, name: "梨", correct: true, character: "甲", searchedAt: 1500 },
    ],
  };
  rounds.push(round, { ...round, number: 2, players: [{ ...player, userId: "other-account" }] });

  const listed = await rpc<{ items: GameReplayItem[]; total: number }>(
    "replays/list",
    { limit: 20, offset: 0 },
    cookie
  );
  expect(listed.body.items).toEqual([
    {
      id: "record",
      game: "cee",
      roomId: "1234",
      roundCount: 1,
      startedAt: 1000,
      endedAt: 3000,
      players: [
        { name: "桃", score: 20, self: false },
        { name: "梨", score: 10, self: true },
      ],
    },
  ]);
  expect(JSON.stringify(listed.body)).not.toContain("other-account");

  const response = await app.handle(
    new Request("http://localhost/api/rpc/replays/get", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ json: { id: "record" } }),
    })
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { json: replay } = (await response.json()) as { json: GameReplay };
  expect(replay.rounds).toEqual([{ number: 1, startedAt: 1000, endedAt: 3000, players: 2 }]);

  const detail = await rpc<GameReplayRound>("replays/round", { id: "record", number: 1 }, cookie);
  expect(detail.body).toMatchObject({ game: "cee", answerName: "甲", events: [{ correct: true }] });
  expect(JSON.stringify(detail.body)).not.toContain("searchedAt");
  expect(new Set(reads)).toEqual(new Set([me.id]));

  // 同一局里别人的回合、不存在的局、外人来看，三种情况答复完全一样。
  const { cookie: outsider } = await signIn("345678912");
  const othersRound = await rpc("replays/round", { id: "record", number: 2 }, cookie);
  const denied = await rpc("replays/get", { id: "record", userId: me.id }, outsider);
  const missing = await rpc("replays/get", { id: "absent" }, cookie);
  expect(denied.status).toBe(404);
  expect(denied).toEqual(missing);
  expect(othersRound).toEqual(missing);
});

test("回放放歌：只给在场的人，用他存在云端的账号去取，取不到时可以再要一条新的", async () => {
  const asked: unknown[][] = [];
  const looked: unknown[][] = [];
  const ownerIps: Array<string | undefined> = [];
  let failing = false;
  const seats = [{ playerId: "seat", userId: "", name: "梨", score: 0 }];
  const summary = { song: { id: "netease:7", title: "晚风", artist: "小溪" } };
  const span = { startTime: 1_000, endTime: 9_000 };
  const kit: ReturnType<typeof createAccountTestApp> = createAccountTestApp({
    replays: {
      records: {
        listReplays: async () => ({ items: [], total: 0 }),
        listReplayRounds: async () => null,
        getReplayRound: async (_id, userId, number) =>
          userId === seats[0].userId && number < 3
            ? {
                game: number === 1 ? "song" : "cee",
                round: {
                  number,
                  startedAt: new Date(1_000),
                  endedAt: new Date(3_000),
                  players: seats,
                  timeline: [],
                  summary: { song: { ...summary.song, clip: span } },
                },
              }
            : null,
      },
      songs: {
        source: {
          getSongAudio: async (...input) => {
            ownerIps.push(currentNeteaseOwnerIp());
            asked.push(input);
            if (failing) throw new Error("上游断了");
            return "https://audio.example/a.mp3";
          },
          getSongChorus: async () => undefined,
          getSongMetadata: async (id, cookie) => {
            ownerIps.push(currentNeteaseOwnerIp());
            looked.push([id, cookie]);
            return { pictureUrl: "https://img.example/a.jpg" } as SongDetails;
          },
        },
        animeCover: async () => undefined,
        cookiesOf: (userId) => kit.userData.musicCookies(userId),
        logger: new EventLogger(() => {}),
      },
    },
  });
  const { rpc, signIn } = kit;
  const { cookie } = await signIn("234567891");
  seats[0].userId = (await rpc<{ id: string }>("account/me", undefined, cookie)).body.id;
  await rpc(
    "settings/saveMusicSession",
    { platform: "netease", session: { cookie: "MUSIC_U=mine", account: { nickname: "梨" } } },
    cookie
  );

  const first = await rpc("replays/songAudio", { id: "record", number: 1 }, cookie, {
    "x-real-ip": "192.0.2.10",
    "x-forwarded-for": "192.0.2.99",
  });
  expect(first).toEqual({
    status: 200,
    body: { url: "https://audio.example/a.mp3", clip: span, chorus: null },
  });
  expect(asked[0].slice(0, 2)).toEqual(["netease:7", { netease: "MUSIC_U=mine", qq: undefined }]);
  expect(asked[0][2]).toMatchObject({ fresh: false, hint: { title: "晚风", artist: "小溪" } });

  // 这份记录没存封面，取详情时用同一个账号补上。
  const detail = await rpc("replays/round", { id: "record", number: 1 }, cookie, {
    "x-real-ip": "2001:db8::a",
  });
  expect(detail.body).toMatchObject({
    song: { title: "晚风", pictureUrl: "https://img.example/a.jpg" },
  });
  expect(looked).toEqual([["netease:7", { netease: "MUSIC_U=mine", qq: undefined }]]);
  expect(ownerIps).toEqual(["192.0.2.10", "2001:db8::a"]);

  failing = true;
  const again = await rpc("replays/songAudio", { id: "record", number: 1, fresh: true }, cookie);
  expect(again.status).toBe(503);
  expect(ownerIps.at(-1)).toBeUndefined();
  expect(asked[1][2]).toMatchObject({ fresh: true });

  // 别的游戏的回合没有歌，不在场的人看不到，答复都与没有这份记录一样。
  const { cookie: outsider } = await signIn("345678912");
  const missing = await rpc("replays/songAudio", { id: "record", number: 3 }, cookie);
  expect(missing.status).toBe(404);
  expect(await rpc("replays/songAudio", { id: "record", number: 2 }, cookie)).toEqual(missing);
  expect(await rpc("replays/songAudio", { id: "record", number: 1 }, outsider)).toEqual(missing);
  expect(asked).toHaveLength(2);
});

test("排位回放以本人为主视角，题库里已经没有的角色照记录念名字，外人看不到", async () => {
  const audits = new Map<string, CEERankedSeriesAudit>();
  const { rpc, signIn } = createAccountTestApp({
    replays: { ranked: { getSeriesAudit: async (id) => audits.get(id) ?? null } },
  });
  const { cookie } = await signIn("234567891");
  const { body: me } = await rpc<{ id: string }>("account/me", undefined, cookie);
  const seat = (index: 0 | 1, userId: string, name: string, points: number) => ({
    seriesId: "series",
    userId,
    seat: index,
    name,
    outcome: "win" as const,
    points,
    ratingBefore: 1000,
    ratingAfter: 1016,
    ratingChange: 16,
    reason: "completed" as const,
    botPersona: null,
  });
  const guess = (index: 0 | 1, attempt: number, characterId: number, correct: boolean) => ({
    seriesId: "series",
    gameNumber: 1,
    seat: index,
    attempt,
    characterId,
    characterName: `角色${characterId}`,
    correct,
    createdAt: 2_000 + attempt,
  });
  audits.set("series", {
    series: { id: "series", tier: "d2", startedAt: 1_000, endedAt: 9_000 },
    players: [seat(0, "other-account", "对手", 0), seat(1, me.id, "我", 1)],
    games: [
      {
        seriesId: "series",
        number: 1,
        answerCharacterId: 7,
        answerName: "答案",
        winnerSeat: 1,
        endReason: "solved",
        overtime: false,
        startedAt: 1_500,
        endedAt: 3_000,
      },
    ],
    guesses: [guess(0, 1, 8, false), guess(1, 1, 7, true)],
  } as unknown as CEERankedSeriesAudit);

  const { status, body } = await rpc<RankedReplay>(
    "replays/ranked",
    { seriesId: "series" },
    cookie
  );
  expect(status).toBe(200);
  expect(body).toMatchObject({
    tier: { id: "d2", name: "进阶" },
    self: { name: "我", points: 1 },
    opponent: { name: "对手", points: 0, isBot: false },
    games: [
      {
        startedAt: 1_500,
        endedAt: 3_000,
        winner: "self",
        answer: { id: 7, nameCn: "角色7" },
        guesses: [{ playerId: "seat-1", correct: true }],
        opponentGuesses: [{ playerId: "seat-0", correct: false }],
      },
    ],
  });
  expect(JSON.stringify(body)).not.toContain("other-account");

  const { cookie: outsider } = await signIn("345678912");
  expect((await rpc("replays/ranked", { seriesId: "series" }, outsider)).status).toBe(404);
  expect((await rpc("replays/ranked", { seriesId: "absent" }, cookie)).status).toBe(404);
});
