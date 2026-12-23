import { expect, test } from "bun:test";

import type { CEERankedSeriesAudit } from "../src/application/CEERankedStore";
import type { GameReplayRepository } from "../src/infrastructure/db/GameRecordRepository";
import type { StoredGameRecordRound } from "../src/infrastructure/db/GameRecordRepository";
import type {
  GameReplay,
  GameReplayItem,
  GameReplayRound,
  RankedReplay,
} from "../src/shared/Index";
import { createAccountTestApp } from "./AccountFixtures";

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
    list: async ({ userId, game, limit, offset }) => {
      reads.push(userId ?? "所有人");
      return {
        total: 1,
        items: [
          {
            id: "record",
            game: game ?? "cee",
            roomId: "1234",
            roundCount: rounds.length,
            playerCount: 2,
            startedAt: new Date(1000),
            endedAt: new Date(3000),
            players: [
              { playerId: "seat-one", userId: userId ?? null, name: "梨", score: 10 },
              { playerId: "seat-two", userId: "other-account", name: "桃", score: limit + offset },
            ],
          },
        ],
      };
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
    players: [player],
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
  expect(listed.body.items[0]?.players).toEqual([
    { name: "梨", score: 10, self: true },
    { name: "桃", score: 20, self: false },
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
  expect(replay.rounds).toEqual([{ number: 1, startedAt: 1000, endedAt: 3000, players: 1 }]);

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
