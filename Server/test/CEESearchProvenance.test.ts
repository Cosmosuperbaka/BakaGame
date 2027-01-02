import { describe, expect, test } from "bun:test";
import {
  CEE_SEARCH_RESULT_IDS_MAX,
  CEE_SEARCH_REUSE_MS,
  CEESearchProvenance,
  type CEEGuessSignal,
} from "../src/application/CEEAntiCheatSignals";
import { CEEService } from "../src/application/CEEService";
import { InMemoryCEERankedStore } from "../src/application/CEERankedStore";
import type { GameRoundRecord } from "../src/domain/GameRecord";
import type { CEEDataProvider } from "../src/infrastructure/CEEData";
import {
  CEE_RANKED_COUNTDOWN_MS,
  type CEERankedState,
  type CEERoomEnterResult,
} from "../src/shared/Index";
import { ceeTestHarness, character } from "./CEENativeFixtures";
import {
  RANKED_START_MS,
  exitAndAudit,
  openPlay,
  rankedData,
  rankedHarness,
  rankedPool,
  startBotSeries,
} from "./CEERankedFixtures";
import { createTestConnection } from "./support/Connection";
import { deferred } from "./support/Deferred";

const recorder = (rounds: GameRoundRecord[]) => ({
  record(round: GameRoundRecord) {
    rounds.push(round);
    return null;
  },
  finishRoom() {},
});

async function inRoom(data: Partial<CEEDataProvider> = {}) {
  const rounds: GameRoundRecord[] = [];
  const h = ceeTestHarness(data, undefined, { gameRecorder: recorder(rounds) });
  const host = await h.create();
  const guest = await h.join("玩家");
  await h.configure(host, { subjectSearch: true });
  await h.ready(guest);
  await h.send(host, "cee.game.start", {});
  return { h, host, guest, rounds };
}

describe("CEE 角色检索短时记录", () => {
  test("命中复用的候选时取它最近一次出现的时间，空列表和别的搜索不会挤掉它", () => {
    let now = 10;
    const ledger = new CEESearchProvenance(() => now);
    ledger.note("c", [1, 2]);
    now++;
    ledger.note("c", [2, 3]);
    now++;
    ledger.note("c", []);
    expect(ledger.match("c", 1)).toEqual({ at: 10, matched: true });
    expect(ledger.match("c", 2)).toEqual({ at: 11, matched: true });
    expect(ledger.match("c", 4)).toEqual({ at: 12, matched: false });
    now += CEE_SEARCH_REUSE_MS;
    expect(ledger.match("c", 2)).toEqual({ at: 12, matched: false });
    now++;
    expect(ledger.match("c", 2)).toEqual({ at: null, matched: false });
  });

  test("单连接的角色直搜候选一起封顶", () => {
    let now = 1;
    const ledger = new CEESearchProvenance(() => now);
    ledger.note("c", [1, 2]);
    now++;
    ledger.note(
      "c",
      Array.from({ length: CEE_SEARCH_RESULT_IDS_MAX }, (_, i) => i + 10)
    );
    expect(ledger.match("c", 1)).toEqual({ at: 2, matched: false });
    expect(ledger.match("c", CEE_SEARCH_RESULT_IDS_MAX + 9)).toEqual({ at: 2, matched: true });
  });

  test("完整名册与直搜各自留存，共用同一作品也不会跨席位或随更新串页", () => {
    let now = 1;
    const ledger = new CEESearchProvenance(() => now);
    const seat = {};
    const other = {};
    const ids = Array.from({ length: 771 }, (_, i) => i + 1);
    ledger.note("a", ids, seat, 10);
    ledger.note("b", ids, other, 10);
    ids[770] = 900;
    now++;
    ledger.note("c", ids, other, 10);
    ledger.note("a", ids, other, 10);
    ledger.note(
      "a",
      Array.from({ length: CEE_SEARCH_RESULT_IDS_MAX }, (_, i) => 1000 + i),
      seat
    );
    expect(ledger.match("a", 771, seat)).toEqual({ at: 1, matched: true });
    expect(ledger.match("a", 900, seat)).toEqual({ at: 2, matched: false });
    expect(ledger.match("a", 771, other).matched).toBe(false);
    expect(ledger.match("a", 900, other).matched).toBe(true);
    expect(ledger.match("b", 771, other).matched).toBe(true);
    expect(ledger.match("c", 771, other).matched).toBe(false);
    expect(ledger.match("c", 900, other).matched).toBe(true);
    for (let i = 0; i < 16; i++) ledger.note("c", [], other, 20);
    expect(ledger.match("c", 900, other).matched).toBe(false);
    now += CEE_SEARCH_REUSE_MS;
    expect(ledger.match("a", 771, seat)).toEqual({ at: 2, matched: false });
    expect(ledger.match("b", 771, other)).toEqual({ at: null, matched: false });
  });
});

describe("CEE 增强房角色来源", () => {
  test("直搜和作品角色列表都记，作品搜索本身不算，乱序完成仍可从旧候选选人", async () => {
    const slow = deferred<ReturnType<typeof character>[]>();
    const { h, guest, rounds } = await inRoom({
      searchCharacters: () => slow.promise,
      getSubjectCharacters: async () => [
        ...Array.from({ length: 300 }, (_, i) => character(100 + i)),
        character(4),
      ],
    });
    await h.send(guest, "cee.subject.search", { keyword: "作品" });
    await h.guess(guest, 5);
    const direct = h.send(guest, "cee.character.search", { keyword: "角色" });
    const castAt = h.now();
    await h.send(guest, "cee.subject.characters", { subjectId: 100 });
    h.passTime(10);
    slow.resolve([character(3)]);
    await direct;
    await h.guess(guest, 4);
    await h.guess(guest, 3);
    await h.guess(guest, 1);
    expect(rounds[0].timeline).toMatchObject([
      { characterId: 5, searchedAt: null, searchMatched: false },
      { characterId: 4, searchedAt: castAt, searchMatched: true },
      { characterId: 3, searchedAt: castAt + 10, searchMatched: true },
      { characterId: 1, searchedAt: castAt + 10, searchMatched: false },
    ]);
  });

  test("受理猜测时冻结来源，等待资料时后到的检索不能倒填", async () => {
    const load = deferred<ReturnType<typeof character>>();
    const { h, guest, rounds } = await inRoom({
      getCharacter: () => load.promise,
      searchCharacters: async () => [character(3)],
    });
    const signals: CEEGuessSignal[] = [];
    const recording = h.service.state.recording;
    const note = recording.noteGuessSignal.bind(recording);
    recording.noteGuessSignal = (roomId, signal) => {
      signals.push(signal);
      note(roomId, signal);
    };
    guest.record.account = { userId: "提交时账号", image: null };
    const pending = h.guess(guest, 3);
    guest.record.account = undefined;
    h.passTime(1);
    await h.send(guest, "cee.character.search", { keyword: "角色" });
    load.resolve(character(3));
    await pending;
    await h.guess(guest, 1);
    expect(signals.map((signal) => signal.userId)).toEqual(["提交时账号", null]);
    expect(JSON.stringify(h.privateState(guest))).not.toContain("提交时账号");
    expect(rounds[0].timeline[0]).toMatchObject({ searchedAt: null, searchMatched: false });
  });

  test("断线立即清理，未完成的查询不能恢复旧记录", async () => {
    const slow = deferred<ReturnType<typeof character>[]>();
    const { h, guest } = await inRoom({
      searchCharacters: async (keyword) => (keyword === "慢" ? slow.promise : [character(2)]),
    });
    await h.send(guest, "cee.character.search", { keyword: "快" });
    expect(h.provenance.trackedConnections).toBe(1);
    const pending = h.send(guest, "cee.character.search", { keyword: "慢" });
    h.service.unregisterConnection(guest.record.id);
    slow.resolve([character(3)]);
    await pending;
    expect(h.provenance.trackedConnections).toBe(0);
  });

  test("同一连接离房后重进，旧席位的记录和迟到的查询都不归新席位", async () => {
    const slow = deferred<ReturnType<typeof character>[]>();
    const { h, host, guest, rounds } = await inRoom({
      searchCharacters: async (keyword) => (keyword === "慢" ? slow.promise : [character(3)]),
    });
    await h.send(guest, "cee.character.search", { keyword: "快" });
    const pending = h.send(guest, "cee.character.search", { keyword: "慢" });
    await h.send(guest, "cee.room.leave", {});
    await h.send(guest, "cee.room.join", { userName: "重进" });
    await h.guess(host, 1);
    await h.send(host, "cee.game.start", {});
    slow.resolve([character(4)]);
    await pending;
    await h.guess(guest, 3);
    await h.guess(guest, 4);
    await h.guess(guest, 1);
    expect(rounds[1].timeline.map((guess) => guess.searchedAt)).toEqual([null, null, null]);
  });
});

describe("CEE 排位角色来源", () => {
  test("同连接进入下一场系列赛，不能沿用上一场的检索", async () => {
    const h = rankedHarness();
    const client = h.connect("玩家");
    await startBotSeries(h, client);
    await openPlay(h);
    await h.send(client, "cee.ranked.characterSearch", { keyword: "角色" });
    await exitAndAudit(h, client);
    await h.send(client, "cee.ranked.leave", {});
    await startBotSeries(h, client);
    await openPlay(h);
    await h.send(client, "cee.ranked.guess", { characterId: 14 });
    const audit = await exitAndAudit(h, client);
    expect(audit.guesses[0]).toMatchObject({ searchedAt: null, searchMatched: false });
  });

  test("排位断线后清空候选，作品角色列表迟到也不会重建记录", async () => {
    const slow = deferred<ReturnType<typeof character>[]>();
    const h = rankedHarness({ data: { getSubjectCharacters: () => slow.promise } });
    const client = h.connect("玩家");
    await startBotSeries(h, client);
    await h.send(client, "cee.ranked.characterSearch", { keyword: "角色" });
    expect(h.provenance.trackedConnections).toBe(1);
    const pending = h.send(client, "cee.ranked.subjectCharacters", { subjectId: 100 });
    client.record.close();
    expect(h.provenance.trackedConnections).toBe(0);
    slow.resolve([character(14)]);
    await pending;
    expect(h.provenance.trackedConnections).toBe(0);
  });

  test("作品搜索不算角色候选，点进作品取到角色列表后才能匹配", async () => {
    const h = rankedHarness({
      data: {
        getSubjectCharacters: async () => [
          ...Array.from({ length: 300 }, (_, i) => character(100 + i)),
          character(15),
        ],
      },
    });
    const client = h.connect("玩家");
    await startBotSeries(h, client);
    await openPlay(h);
    await h.send(client, "cee.ranked.subjectSearch", { keyword: "作品" });
    await h.send(client, "cee.ranked.guess", { characterId: 14 });
    await h.send(client, "cee.ranked.subjectCharacters", { subjectId: 100 });
    const searchedAt = h.clock();
    await h.send(client, "cee.ranked.guess", { characterId: 15 });
    const audit = await exitAndAudit(h, client);
    expect(audit.guesses).toMatchObject([
      { characterId: 14, searchedAt: null, searchMatched: false },
      { characterId: 15, searchedAt, searchMatched: true },
    ]);
  });

  test("换端后再切回，不把原绑定期间尚未完成的查询记入审计", async () => {
    const slow = deferred<ReturnType<typeof character>[]>();
    const h = rankedHarness({ data: { searchCharacters: () => slow.promise } });
    const first = h.connect("原连接");
    const second = h.connect("新连接", { account: first.record.account });
    await startBotSeries(h, first);
    await openPlay(h);
    const pending = h.send(first, "cee.ranked.characterSearch", { keyword: "角色" });
    await h.send(second, "cee.ranked.status", {});
    await h.send(first, "cee.ranked.status", {});
    slow.resolve([character(14)]);
    await pending;
    await h.send(first, "cee.ranked.guess", { characterId: 14 });
    const audit = await exitAndAudit(h, first);
    expect(audit.guesses[0]).toMatchObject({ searchedAt: null, searchMatched: false });
  });

  test("统一入口同一连接在增强房检索，不能给排位猜测补证据", async () => {
    let now = RANKED_START_MS;
    const pool = rankedPool();
    const store = new InMemoryCEERankedStore();
    const service = new CEEService({
      data: rankedData(pool),
      rankedStore: store,
      rankedPool: { getRankedPool: async () => pool },
      now: () => now,
      random: () => 0,
    });
    const client = createTestConnection("原生与排位共用", {
      account: { userId: "u1", image: null },
      clientChannel: {
        clientId: "fixture",
        clientType: "desktop",
        clientVersion: "9.9.9",
        keyProtection: "hardware",
      },
    });
    service.registerConnection(client);
    try {
      const entry = (await service.execute(client.id, {
        id: "create",
        type: "cee.room.create",
        payload: {
          source: "native",
          roomId: "1234",
          name: "测试房",
          userName: "玩家",
          visibility: "public",
          allowSpectators: true,
        },
      })) as CEERoomEnterResult;
      await service.execute(client.id, { id: "queue", type: "cee.ranked.queue", payload: {} });
      now += CEE_RANKED_COUNTDOWN_MS;
      const state = (await service.execute(client.id, {
        id: "state",
        type: "cee.ranked.status",
        payload: {},
      })) as CEERankedState;
      if (state.status !== "series") throw new Error("未进入排位");
      await service.execute(client.id, {
        id: "search",
        type: "cee.character.search",
        sessionToken: entry.sessionToken,
        roomId: "1234",
        payload: { keyword: "角色" },
      });
      await service.execute(client.id, {
        id: "guess",
        type: "cee.ranked.guess",
        payload: { characterId: 14 },
      });
      await service.execute(client.id, { id: "exit", type: "cee.ranked.exit", payload: {} });
      const audit = await store.getSeriesAudit(state.series.seriesId);
      expect(audit?.guesses[0]).toMatchObject({ searchedAt: null, searchMatched: false });
    } finally {
      await service.close();
    }
  });
});
