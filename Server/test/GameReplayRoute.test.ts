import { expect, test } from "bun:test";

import type { StoredGameRecordRound } from "../src/infrastructure/db/GameRecordRepository";
import type { GameReplay } from "../src/shared/Index";
import { createAccountTestApp } from "./AccountFixtures";

test("回放先验证会话，按回合核对身份并剔除内部字段", async () => {
  const reads: string[] = [];
  const rounds: StoredGameRecordRound[] = [];
  const { app, rpc, signIn } = createAccountTestApp({
    replayRecords: {
      getForReplay: async (id, userId) => {
        reads.push(userId);
        return id === "record" ? { game: "cee", roomId: "1234", rounds } : null;
      },
    },
  });
  const path = "account/gameReplay";
  expect((await rpc(path, { id: "record" })).status).toBe(401);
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
  const response = await app.handle(
    new Request(`http://localhost/api/rpc/${path}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ json: { id: "record" } }),
    })
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { json: replay } = (await response.json()) as { json: GameReplay };
  expect(replay.rounds.map((item) => item.number)).toEqual([1]);
  expect(replay.rounds[0]?.events).toEqual([{ at: 2000, title: "梨 · 猜中", detail: "甲" }]);
  expect(replay.rounds[0]?.scores).toEqual([{ name: "梨", score: 10 }]);
  expect(reads).toEqual([me.id]);

  const { cookie: outsider } = await signIn("345678912");
  const denied = await rpc(path, { id: "record", userId: me.id }, outsider);
  const missing = await rpc(path, { id: "absent" }, cookie);
  expect(denied.status).toBe(404);
  expect(denied).toEqual(missing);
});
