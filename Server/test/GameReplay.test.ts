import { describe, expect, test } from "bun:test";

import { projectGameReplay } from "../src/application/GameReplay";
import type { StoredGameRecordRound } from "../src/infrastructure/db/GameRecordRepository";
import { ABSTAIN_TARGET_ID } from "../src/shared/WhoIsFakerValues";

const players = [
  { playerId: "seat-a", userId: "account-a", name: "小鹿", score: 2 },
  { playerId: "seat-b", userId: null, name: "纸船", score: -1 },
];

const round = (overrides: Partial<StoredGameRecordRound>): StoredGameRecordRound => ({
  number: 1,
  startedAt: new Date(1_000),
  endedAt: new Date(3_000),
  players,
  timeline: [],
  summary: {},
  ...overrides,
});

describe("玩家的结算事件回放", () => {
  test("卧底投票与夜晚行动解析当轮昵称，离场座位不泄露内部编号", () => {
    const record = {
      game: "faker" as const,
      roomId: "123456",
      rounds: [
        round({
          timeline: [
            {
              at: 2_020,
              type: "night",
              day: 1,
              actions: [{ actorId: "seat-a", actorRole: "undercover", targetId: "seat-b" }],
              eliminated: ["纸船"],
            },
            {
              at: 1_010,
              type: "vote",
              day: 1,
              tieBreak: true,
              votes: [
                { voterId: "seat-a", targetId: "seat-b" },
                { voterId: "seat-b", targetId: ABSTAIN_TARGET_ID },
              ],
              eliminated: [],
            },
            { at: 1_000, type: "description", kind: "supplement", name: "小鹿", text: "能吃" },
            { at: 2_040, type: "removal", name: "missing-secret-seat", reason: "kicked" },
            {
              at: 2_030,
              type: "blankGuess",
              name: "纸船",
              guessedWords: ["苹果", "桃"],
              success: false,
            },
          ],
          summary: { winner: "good", words: { civilianWord: "苹果", undercoverWord: "桃" } },
        }),
      ],
    };
    const replay = projectGameReplay(record, "account-a");
    const view = replay!.rounds[0]!;
    expect(view.events.map((event) => event.at)).toEqual([1_000, 1_010, 2_020, 2_030, 2_040]);
    expect(view.events[0]).toMatchObject({ title: "小鹿 · 补充发言", detail: "能吃" });
    expect(view.events[1]?.detail).toBe("小鹿 投给 纸船；纸船 弃票；无人出局");
    expect(view.events[2]?.detail).toBe("小鹿（卧底） 对 纸船 出刀；纸船 出局");
    expect(view.events[3]?.detail).toBe("纸船 · 苹果、桃 · 未猜中");
    expect(view.result).toBe("好人阵营胜利 · 平民词「苹果」 · 卧底词「桃」");
    expect(JSON.stringify(replay)).not.toContain("seat");
  });

  test("夜晚放弃行动、平安夜及空投票分别呈现，结算时揭晓身份", () => {
    const view = projectGameReplay(
      {
        game: "faker",
        roomId: "123456",
        rounds: [
          round({
            summary: { winner: "blank", roles: [{ name: "小鹿", role: "blank" }] },
            timeline: [
              { at: 1200, type: "vote", votes: [], eliminated: [] },
              {
                at: 1500,
                type: "night",
                actions: [{ actorId: "seat-b", actorRole: "civilian" }],
                eliminated: [],
              },
            ],
          }),
        ],
      },
      "account-a"
    )!.rounds[0]!;
    expect(view.events.map(({ detail }) => detail)).toEqual([
      "无人投票，无人出局",
      "纸船（平民） 未行动；平安夜，无人出局",
    ]);
    expect(view.result).toBe("白板胜利 · 小鹿（白板）");
  });

  test("猜歌区分答案、作答、跳过和超时，缺少歌曲资料的旧记录也可读取", () => {
    const record = {
      game: "song" as const,
      roomId: "123456",
      rounds: [
        round({
          summary: {
            questionType: "anime",
            skipped: true,
            song: { title: "晚风", artist: "小溪", url: "private-media" },
            anime: { nameCn: "海岸" },
          },
          timeline: [
            { at: 1_030, type: "guess", name: "小鹿", result: "wrong", anime: "森林" },
            { at: 1_040, type: "guess", name: "纸船", result: "timeout" },
          ],
        }),
        round({ number: 2 }),
      ],
    };
    const replay = projectGameReplay(record, "account-a")!;
    expect(replay.rounds[0]?.result).toBe("本轮已跳过 · 答案「海岸」 · 题曲「晚风 - 小溪」");
    expect(replay.rounds[0]?.events).toEqual([
      { at: 1_030, title: "小鹿 · 猜错", detail: "森林" },
      { at: 1_040, title: "纸船 · 超时", detail: "" },
    ]);
    expect(replay.rounds[1]).toMatchObject({ result: "本回合已结算", events: [] });
    expect(JSON.stringify(replay)).not.toContain("private-media");
  });

  test("增强房只投影公开猜测和结算，不返回反作弊信号、额外字段或其他回合", () => {
    const record = {
      game: "cee" as const,
      roomId: "123456",
      rounds: [
        round({ players: [players[1]!], summary: { answer: { name: "其他回合秘密" } } }),
        round({
          number: 2,
          summary: { answer: { nameCn: "雪", id: 999 } },
          timeline: [
            {
              at: 1_010,
              type: "guess",
              name: "小鹿",
              character: "雨",
              correct: false,
              partial: true,
              attempts: 1,
              clientType: "private-platform",
              searchedAt: 1001,
              searchMatched: true,
            },
            { at: 1_012, type: "unknown", detail: "内部日志" },
            { at: 1_015, type: "guess", name: "纸船", character: "雪", correct: true },
            { at: 1_015, type: "truncated", omitted: 3 },
          ],
        }),
      ],
    };
    expect(projectGameReplay(record, "account-a")).toEqual({
      game: "cee",
      roomId: "123456",
      rounds: [
        {
          number: 2,
          startedAt: 1_000,
          endedAt: 3_000,
          events: [
            { at: 1_010, title: "小鹿 · 命中共同作品", detail: "雨" },
            { at: 1_015, title: "纸船 · 猜中", detail: "雪" },
            { at: 1_015, title: "后续记录已截断", detail: "未收录 3 条事件" },
          ],
          result: "答案「雪」",
          scores: [
            { name: "小鹿", score: 2 },
            { name: "纸船", score: -1 },
          ],
        },
      ],
    });
    expect(projectGameReplay(record, "seat-b")).toBeNull();
    expect(projectGameReplay(record, "小鹿")).toBeNull();
    expect(projectGameReplay(record, "")).toBeNull();
  });
});
