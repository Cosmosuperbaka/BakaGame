import { afterEach, describe, expect, test } from "bun:test";
import { Value } from "@sinclair/typebox/value";
import type { GameRoundRecord } from "../src/domain/GameRecord";
import { CEESettingsSchema, createDefaultCEESettings, parseCEESettings } from "../src/shared/CEE";
import type { CEECompetitionClues, CEEGuess } from "../src/shared/Index";
import { ceeTestHarness, type CEETestClient, type CEETestIdentity } from "./CEENativeFixtures";

// 比赛线索只裁「发给客户端的猜测反馈」：判定、计分、对局记录与谁能看到答案都照旧。
// 夹具里角色 2 与答案（角色 1）有共同作品，用它验证共同作品从哪里都看不出来。

const active: ReturnType<typeof ceeTestHarness>[] = [];
const harness = (options: Parameters<typeof ceeTestHarness>[2] = {}) => {
  const result = ceeTestHarness({}, undefined, options);
  active.push(result);
  return result;
};
afterEach(() => {
  active.splice(0).forEach((room) => room.service.close());
});

/** 放行性别与热度，不放行年份与评分。 */
const CLUES: CEECompetitionClues = { gender: true, year: false, rating: false, popularity: true };
const UNKNOWN = { value: "?", comparison: "?" } as const;

/** 每条猜测只剩放行的两项；猜的角色编号都离答案很近，热度差落在「相同」档内。 */
const expectTrimmed = (guesses: CEEGuess[]) => {
  expect(guesses.length).toBeGreaterThan(0);
  for (const { character, partial, feedback } of guesses) {
    expect(partial).toBe(false);
    expect(feedback).toEqual({
      gender: { value: "female", comparison: "yes" },
      popularity: { value: 100 + character.id, comparison: "=" },
      rating: UNKNOWN,
      appearancesCount: UNKNOWN,
      earliestAppearance: UNKNOWN,
      latestAppearance: UNKNOWN,
      sharedAppearances: [],
      tags: [],
      extraTags: [],
    });
  }
};

/** 揭晓前搜遍下行帧也找不到的文字：共同作品与三类标签。 */
const WITHHELD_TEXT = ["共同作品", "校园", "蓝发", "声优甲"];
const expectNoWithheldText = (client: CEETestClient) => {
  const wire = JSON.stringify(client.sent);
  for (const text of WITHHELD_TEXT) expect(wire).not.toContain(text);
};

type Settings = Parameters<ReturnType<typeof harness>["configure"]>[1];

/** 房主与一名玩家参赛、一人旁观，已进入猜题阶段。 */
const startPlaying = async (
  settings: Settings,
  options: Parameters<typeof ceeTestHarness>[2] = {}
) => {
  const h = harness(options);
  const host = await h.create();
  const guest = await h.join("玩家");
  const spectator = await h.join("旁观者");
  await h.configure(host, settings);
  await h.send(spectator, "cee.player.spectate", { spectator: true });
  await h.ready(guest);
  await h.send(host, "cee.game.start", {});
  return { h, host, guest, spectator };
};

describe("CEE 比赛线索", () => {
  test("只有房主能在等待阶段设置，全房看到同一份，开局后冻结", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    await expect(h.configure(guest, { competitionClues: CLUES })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await h.configure(host, { competitionClues: CLUES });
    expect(h.snapshot(guest).settings.competitionClues).toEqual(CLUES);
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await expect(h.configure(host, {})).rejects.toMatchObject({
      code: "INVALID_PHASE",
    });
  });

  test("局中、重连与结算里的每条猜测都只剩放行的比较项", async () => {
    const { h, host, guest } = await startPlaying({ competitionClues: CLUES });
    await h.guess(host, 2);
    expectTrimmed(h.privateState(host).guesses);

    const back = h.connect("房主重连");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    expectTrimmed(h.privateState(back).guesses);
    for (const viewer of [host, back, guest]) expectNoWithheldText(viewer);

    await h.guess(back, 1);
    const summary = h.snapshot(guest).roundSummary!;
    expect(summary.answer.id).toBe(1);
    expect(summary.guesses.map((guess) => guess.correct)).toEqual([false, true]);
    expectTrimmed(summary.guesses);
    expectTrimmed(h.privateState(guest).guesses);
  });

  test("命中共同作品：猜测进度按未命中显示，作品分照记", async () => {
    const { h, host, guest } = await startPlaying({ competitionClues: CLUES });
    await h.guess(host, 2);
    const marksOf = (viewer: CEETestClient) =>
      h.snapshot(viewer).players.find((player) => player.id === host.id)?.marks;
    expect(marksOf(host)).toBe("❌");
    expect(marksOf(guest)).toBe("❌");

    await h.guess(guest, 1);
    const line = h.snapshot(guest).roundSummary?.scores.find((score) => score.playerId === host.id);
    expect(line).toMatchObject({ partial: 1, score: 1 });
  });

  test("对局记录仍按完整判定写入", async () => {
    const rounds: GameRoundRecord[] = [];
    const { h, host, guest } = await startPlaying(
      { competitionClues: CLUES },
      {
        gameRecorder: {
          record: (round) => {
            rounds.push(round);
            return null;
          },
          finishRoom() {},
        },
      }
    );
    await h.guess(host, 2);
    await h.guess(guest, 1);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.summary).toMatchObject({ mode: { clues: CLUES } });
    expect(rounds[0]?.timeline).toMatchObject([
      { correct: false, partial: true },
      { correct: true, partial: false },
    ]);
  });

  test("不给文本与图片提示；关掉后下一局恢复提示与完整反馈", async () => {
    const hints = { useHints: [10], useImageHint: 10 };
    const { h, host, guest } = await startPlaying({ ...hints, competitionClues: CLUES });
    expect(h.privateState(host)).toMatchObject({ hints: [], imageHintAvailable: false });
    await expect(h.send(host, "cee.game.imageHint", {})).rejects.toMatchObject({
      code: "HINT_LOCKED",
    });
    await h.guess(host, 1);

    await h.send(host, "cee.game.next", {});
    await h.configure(host, hints);
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    expect(h.privateState(host).hints).toHaveLength(1);
    expect(h.privateState(host).imageHintAvailable).toBe(true);
    await h.guess(host, 2);
    const [guess] = h.privateState(host).guesses;
    expect(guess?.partial).toBe(true);
    expect(guess?.feedback.sharedAppearances).toHaveLength(1);
    expect(guess?.feedback.tags.length).toBeGreaterThan(0);
  });
});

describe("CEE 比赛线索不改变谁能看到答案", () => {
  test("出题人与队友局中照旧看得到答案与全场猜测", async () => {
    const h = harness();
    const host = await h.create();
    const mate = await h.join("队友");
    const guest = await h.join("猜题者");
    await h.configure(host, { competitionClues: CLUES });
    await h.send(host, "cee.player.team", { team: 1 });
    await h.send(mate, "cee.player.team", { team: 1 });
    await h.chooseSetter(host, host.id!);
    await h.send(host, "cee.game.setAnswer", { characterId: 1, hints: [] });
    await h.guess(guest, 2);
    for (const viewer of [host, mate]) {
      expect(h.privateState(viewer).answer?.id).toBe(1);
      expectTrimmed(h.privateState(viewer).guesses);
    }
    expect(h.privateState(guest).answer).toBeNull();
  });

  test("答完的玩家照旧看得到答案与全场猜测", async () => {
    const { h, host, guest } = await startPlaying({ competitionClues: CLUES, nonstopMode: true });
    await h.guess(guest, 2);
    await h.send(host, "cee.game.surrender", {});
    expect(h.privateState(host).answer?.id).toBe(1);
    expectTrimmed(h.privateState(host).guesses);
    expect(h.privateState(guest).answer).toBeNull();
  });

  test("旁观者关着「可见答案」时什么也收不到", async () => {
    const { h, host, spectator } = await startPlaying({ competitionClues: CLUES });
    await h.guess(host, 2);
    expect(h.privateState(spectator)).toMatchObject({ answer: null, guesses: [] });
  });

  test("旁观者开着「可见答案」时看得到答案与裁过的猜测", async () => {
    const { h, host, spectator } = await startPlaying({
      competitionClues: CLUES,
      spectatorsSeeAnswers: true,
    });
    await h.guess(host, 2);
    expect(h.privateState(spectator).answer?.id).toBe(1);
    expectTrimmed(h.privateState(spectator).guesses);
  });

  test("反作弊房里批准过的旁观者照旧看得到答案", async () => {
    const trusted = (userId: string): CEETestIdentity => ({
      account: { userId, image: null },
      clientChannel: {
        clientId: `client-${userId}`,
        clientType: "desktop",
        clientVersion: "1.0.0",
        keyProtection: "hardware",
      },
    });
    const h = harness();
    const host = await h.create("房主", trusted("u-host"), { bakaAntiCheat: true });
    const guest = await h.join("玩家", trusted("u-guest"));
    const viewer = await h.join("旁观者", trusted("u-viewer"));
    await h.configure(host, { competitionClues: CLUES });
    await h.send(viewer, "cee.player.spectate", { spectator: true });
    await h.send(host, "cee.player.approveSpectate", { playerId: viewer.id!, approved: true });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 2);
    expect(h.privateState(viewer).answer?.id).toBe(1);
    expectTrimmed(h.privateState(viewer).guesses);
  });

  test("同步组队：队友互相看到的猜测也裁过，别队看不到", async () => {
    const h = harness();
    const host = await h.create();
    const mate = await h.join("队友");
    const guest = await h.join("别队");
    await h.configure(host, { competitionClues: CLUES, syncMode: true });
    await h.send(host, "cee.player.team", { team: 1 });
    await h.send(mate, "cee.player.team", { team: 1 });
    await h.ready(mate, guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 2);
    expectTrimmed(h.privateState(mate).guesses);
    expect(h.privateState(guest).guesses).toEqual([]);
  });
});

describe("CEE 比赛线索的设置格式", () => {
  test("关着的设置里没有这一项，还不认识它的一端照样收得下整份设置", () => {
    const defaults = createDefaultCEESettings(2026);
    expect(defaults).not.toHaveProperty("competitionClues");
    expect(parseCEESettings(defaults)).toEqual(defaults);
    expect(parseCEESettings({ ...defaults, competitionClues: CLUES }).competitionClues).toEqual(
      CLUES
    );
  });

  test("四个比较项必须写全，多一个也不收，也不收空值", () => {
    const { gender: _gender, ...incomplete } = CLUES;
    for (const competitionClues of [null, {}, incomplete, { ...CLUES, tags: true }])
      expect(
        Value.Check(CEESettingsSchema, { ...createDefaultCEESettings(2026), competitionClues })
      ).toBe(false);
  });
});
