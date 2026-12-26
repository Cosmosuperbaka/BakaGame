import { describe, expect, test } from "bun:test";
import { CEESearchProvenance } from "../src/application/CEEAntiCheatSignals";
import { CEERankedService } from "../src/application/CEERankedService";
import { InMemoryCEERankedStore } from "../src/application/CEERankedStore";
import { CEE_RANKED_COUNTDOWN_MS, type ClientChannelProof } from "../src/shared/Index";
import { character } from "./CEENativeFixtures";
import {
  RANKED_START_MS,
  appErrorOf,
  exitAndAudit,
  openPlay,
  rankedData,
  rankedHarness,
  rankedPool,
  startBotSeries,
} from "./CEERankedFixtures";
import { createTestConnection } from "./support/Connection";

const mobile: ClientChannelProof = {
  clientId: "mobile",
  clientType: "mobile",
  clientVersion: "9.9.9",
  keyProtection: "hardware",
};

/** 只挂起指定角色的查询，其他命令仍可继续走真实的排位服务。 */
const heldGuess = () => {
  const gate = Promise.withResolvers<void>();
  const harness = rankedHarness({
    data: {
      getCharacter: async (id) => {
        if (id === 14) await gate.promise;
        return character(id);
      },
    },
  });
  return { harness, release: gate.resolve };
};

describe("排位猜测的读秒边界", () => {
  test("读秒内到达的作答即使取完角色时已经开局也不扣次", async () => {
    const { harness, release } = heldGuess();
    const client = harness.connect("甲");
    await startBotSeries(harness, client);
    await harness.advance(CEE_RANKED_COUNTDOWN_MS - 1);
    const pending = appErrorOf(() => harness.send(client, "cee.ranked.guess", { characterId: 14 }));
    await harness.advance(1);
    release();
    expect((await pending).code).toBe("INVALID_PHASE");
    expect(harness.seriesView(client).self.attempts).toBe(0);
    await harness.send(client, "cee.ranked.guess", { characterId: 14 });
    expect(harness.seriesView(client).self.attempts).toBe(1);
  });

  test("到点时计时器还没唤醒也能出手", async () => {
    let now = RANKED_START_MS;
    const pool = rankedPool();
    const service = new CEERankedService({
      data: rankedData(pool),
      store: new InMemoryCEERankedStore(),
      pool: { getRankedPool: async () => pool },
      provenance: new CEESearchProvenance(() => now),
      now: () => now,
      setTimer: () => () => {},
      random: () => 0,
    });
    const client = createTestConnection("甲", {
      account: { userId: "甲", image: null },
      clientChannel: mobile,
    });
    service.registerConnection(client);
    await service.execute(client, { id: "queue", type: "cee.ranked.queue", payload: {} });
    now += CEE_RANKED_COUNTDOWN_MS;
    await service.execute(client, {
      id: "guess",
      type: "cee.ranked.guess",
      payload: { characterId: 14 },
    });
    const state = await service.execute(client, {
      id: "status",
      type: "cee.ranked.status",
      payload: {},
    });
    expect(state).toMatchObject({ status: "series", series: { self: { attempts: 1 } } });
    service.close();
  });
});

describe("排位猜测的连接归属", () => {
  test.each(["断线", "换端", "换端后又切回"])(
    "查角色期间%s，原请求不计入对局和审计",
    async (mode) => {
      const { harness, release } = heldGuess();
      const first = harness.connect("甲");
      const second = harness.connect("乙", {
        account: first.record.account,
        clientChannel: mobile,
      });
      await startBotSeries(harness, first);
      await openPlay(harness);
      const pending = appErrorOf(() =>
        harness.send(first, "cee.ranked.guess", { characterId: 14 })
      );
      if (mode === "断线") first.record.close();
      else await harness.send(second, "cee.ranked.status", {});
      if (mode === "换端后又切回") await harness.send(first, "cee.ranked.status", {});
      release();
      expect((await pending).code).toBe("ROUND_CANCELLED");
      await harness.send(second, "cee.ranked.status", {});
      expect(harness.seriesView(second).self.attempts).toBe(0);
      expect((await exitAndAudit(harness, second)).guesses).toEqual([]);
    }
  );

  test("新连接可以立即出手，旧请求收尾不会解开新请求的锁", async () => {
    const old = Promise.withResolvers<void>();
    const current = Promise.withResolvers<void>();
    const harness = rankedHarness({
      data: {
        getCharacter: async (id) => {
          if (id === 14) await old.promise;
          if (id === 15) await current.promise;
          return character(id);
        },
      },
    });
    const first = harness.connect("甲");
    const second = harness.connect("乙", { account: first.record.account, clientChannel: mobile });
    await startBotSeries(harness, first);
    await openPlay(harness);
    const stale = appErrorOf(() => harness.send(first, "cee.ranked.guess", { characterId: 14 }));
    await harness.send(second, "cee.ranked.status", {});
    const accepted = harness
      .send(second, "cee.ranked.guess", { characterId: 15 })
      .catch((error: unknown) => error);
    old.resolve();
    expect((await stale).code).toBe("ROUND_CANCELLED");
    const busy = await appErrorOf(() =>
      harness.send(second, "cee.ranked.guess", { characterId: 16 })
    );
    expect(busy.code).toBe("ACTION_PENDING");
    current.resolve();
    expect(await accepted).toEqual({});
    expect(harness.seriesView(second).game?.guesses.map((guess) => guess.character.id)).toEqual([
      15,
    ]);
  });

  test("同连接补查状态不撤销在途猜测，稍后完成的检索不倒填进审计", async () => {
    const { harness, release } = heldGuess();
    const client = harness.connect("甲");
    await startBotSeries(harness, client);
    await openPlay(harness);
    const pending = harness.send(client, "cee.ranked.guess", { characterId: 14 });
    await harness.send(client, "cee.ranked.status", {});
    await harness.advance(1);
    await harness.send(client, "cee.ranked.characterSearch", { keyword: "角色" });
    release();
    await pending;
    const audit = await exitAndAudit(harness, client);
    expect(audit.guesses[0]).toMatchObject({
      characterId: 14,
      searchedAt: null,
      searchMatched: false,
    });
  });

  test("换设备后每次猜测记实际提交端，席位保留开赛端", async () => {
    const harness = rankedHarness();
    const first = harness.connect("甲");
    const second = harness.connect("乙", { account: first.record.account, clientChannel: mobile });
    await startBotSeries(harness, first);
    await openPlay(harness);
    await harness.send(first, "cee.ranked.characterSearch", { keyword: "角色" });
    await harness.send(first, "cee.ranked.guess", { characterId: 14 });
    await harness.send(second, "cee.ranked.status", {});
    await harness.send(second, "cee.ranked.guess", { characterId: 15 });
    const audit = await exitAndAudit(harness, second);
    expect(audit.players.find((player) => player.seat === 0)?.clientType).toBe("desktop");
    expect(
      audit.guesses.map(({ characterId, clientType, searchMatched }) => [
        characterId,
        clientType,
        searchMatched,
      ])
    ).toEqual([
      [14, "desktop", true],
      [15, "mobile", false],
    ]);
  });
});
