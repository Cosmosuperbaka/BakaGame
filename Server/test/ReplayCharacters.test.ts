import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { Database } from "bun:sqlite";
import { GameReplayService } from "../src/application/GameReplayService";
import { ReplayCharacters } from "../src/application/ReplayCharacters";
import { BangumiDataWorkerClient } from "../src/infrastructure/BangumiDataWorkerClient";
import { CEECharacterWorkerProvider } from "../src/infrastructure/CEECharacterWorkerProvider";
import { createDefaultCEESettings } from "../src/shared/Index";
import { createCEECharacterFixture } from "./CEECharacterFixtures";
import { character } from "./CEENativeFixtures";
import { noReplaySongs } from "./support/ReplaySongStub";

const settings = createDefaultCEESettings(2026);
const idsFrom = (first: number, count: number) =>
  Array.from({ length: count }, (_, index) => first + index);

/** 假题库：每次取数都等一拍，记下同时在途的次数与每批取了谁。 */
const slowSource = (missing: number[] = []) => {
  const batches: number[][] = [];
  const running = { characters: 0, images: 0 };
  const peak = { characters: 0, images: 0 };
  const during = async <T>(kind: "characters" | "images", value: T) => {
    peak[kind] = Math.max(peak[kind], (running[kind] += 1));
    await new Promise<void>((resolve) => setImmediate(resolve));
    running[kind] -= 1;
    return value;
  };
  const characters = new ReplayCharacters({
    getCharacters: (ids) => {
      batches.push(ids);
      return during(
        "characters",
        ids.filter((id) => !missing.includes(id)).map((id) => character(id))
      );
    },
    resolveCharacterImage: (id) => during("images", `/pic/${id}.jpg`),
  });
  return { characters, batches, peak };
};

test("多人同时看同一局也只占一个名额，同一角色只取一次", async () => {
  const { characters, batches, peak } = slowSource();
  const ids = idsFrom(1, 80);
  const casts = await Promise.all(Array.from({ length: 8 }, () => characters.cast(ids, settings)));
  for (const cast of casts) expect([...cast.keys()].sort((a, b) => a - b)).toEqual(ids);
  expect(peak.characters).toBe(1);
  expect(batches.flat().sort((a, b) => a - b)).toEqual(ids);
});

test("长短两局同时取时轮流前进，短的不必等长的取完", async () => {
  const { characters } = slowSource();
  const finished: string[] = [];
  await Promise.all([
    characters.cast(idsFrom(1, 200), settings).then(() => finished.push("长")),
    characters.cast(idsFrom(1_000, 3), settings).then(() => finished.push("短")),
  ]);
  expect(finished).toEqual(["短", "长"]);
});

test("房间设置不同的两局不共用角色资料，题库里没有的角色留空", async () => {
  const { characters, batches } = slowSource([2]);
  expect([...(await characters.cast([1, 2], settings)).keys()]).toEqual([1]);
  await characters.cast([1], { ...settings, subjectTagNum: settings.subjectTagNum + 1 });
  expect(batches).toEqual([[1, 2], [1]]);
});

test("一屏角色图不会同时压给数据线程", async () => {
  const { characters, peak } = slowSource();
  const urls = await Promise.all(idsFrom(1, 80).map((id) => characters.image(id, "grid")));
  expect(urls).toEqual(idsFrom(1, 80).map((id) => `/pic/${id}.jpg`));
  expect(peak.images).toBeLessThanOrEqual(8);
});

test("真实数据线程：几个人同时打开上百个角色的回合，在线玩家的查询照常成功", async () => {
  const fixture = createCEECharacterFixture();
  const ids = idsFrom(1_000, 120);
  const db = new Database(fixture.dbPath);
  const insert = db.query("INSERT INTO characters VALUES (?,1,?,?,'female','[]','',1,1)");
  db.transaction(() => {
    for (const id of ids) insert.run(id, `Extra ${id}`, `路人${id}`);
  })();
  db.close();
  const client = new BangumiDataWorkerClient();
  const provider = new CEECharacterWorkerProvider(
    client,
    client.init({ method: "init", dataset: { dbPath: fixture.dbPath } })
  );
  // 最后一次猜的角色已经不在题库里：只少她一份资料，不影响整回合。
  const guesses = [...ids, 999_999].map((characterId, index) => ({
    type: "guess",
    at: 2_000 + index,
    playerId: "seat",
    name: "梨",
    characterId,
    character: `角色${characterId}`,
    correct: false,
  }));
  const service = new GameReplayService({
    records: {
      listReplays: async () => ({ items: [], total: 0 }),
      listReplayRounds: async () => null,
      getReplayRound: async (_id, userId, number) => ({
        game: "cee",
        round: {
          number,
          startedAt: new Date(1_000),
          endedAt: new Date(9_000),
          players: [{ playerId: "seat", userId, name: "梨", score: 0 }],
          summary: {
            answer: { id: 1, name: "Makise", nameCn: "牧濑红莉栖" },
            feedback: { metaTags: [], subjectTagNum: 6, characterTagNum: 6 + number },
          },
          timeline: guesses,
        },
      }),
    },
    ranked: { getSeriesAudit: async () => null },
    characters: provider,
    songs: noReplaySongs,
  });
  try {
    await provider.getCharacter(1, settings);
    let watching = true;
    const replays = Promise.all([1, 2, 3].map((number) => service.round("me", "record", number)));
    const settled = replays.finally(() => {
      watching = false;
    });
    const online: number[] = [];
    while (watching) {
      const guess = await provider.getCharacter(2, settings);
      online.push(guess.id);
    }
    for (const round of await settled) {
      if (round.game !== "cee") throw new Error("回合类型不对");
      const feedbacks = round.events.map((event) => event.type === "guess" && event.feedback);
      expect(feedbacks.slice(0, ids.length).every(Boolean)).toBe(true);
      expect(feedbacks.at(-1)).toBeNull();
      expect(round.answer?.id).toBe(1);
    }
    // 回放分批让路：取数途中在线查询插得进来，而不是等三回合全取完才轮到。
    expect(online.length).toBeGreaterThan(10);
  } finally {
    await client.close();
    await rm(fixture.directory, { recursive: true, force: true });
  }
}, 30_000);
