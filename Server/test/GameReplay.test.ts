import { describe, expect, test } from "bun:test";

import {
  ceeReplayCharacterIds,
  ceeReplayRules,
  projectCEERound,
  projectFakerRound,
  projectSongRound,
  recordedSong,
} from "../src/application/GameReplay";
import type { StoredGameRecordRound } from "../src/infrastructure/db/GameRecordRepository";
import type { CEECharacterView, CEEFeedback } from "../src/shared/Index";
import { gameReplayRoundSchema } from "../src/shared/ReplayContract";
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

const noCast = { character: () => undefined, feedback: null };

describe("谁是卧底的回放", () => {
  test("新记录按席位编号对人，出局、平票与白板猜词的细节原样带出", () => {
    const view = projectFakerRound(
      round({
        timeline: [
          {
            at: 1_010,
            type: "description",
            playerId: "seat-a",
            name: "小鹿",
            kind: "description",
            text: "能吃",
            cycle: 1,
            order: 0,
          },
          {
            at: 1_020,
            type: "vote",
            day: 1,
            tieBreak: false,
            votes: [
              { voterId: "seat-a", targetId: "seat-b" },
              { voterId: "seat-b", targetId: ABSTAIN_TARGET_ID },
            ],
            eliminatedIds: ["seat-b"],
            tieBreakCandidateIds: ["seat-a", "seat-b"],
          },
          {
            at: 1_030,
            type: "blankGuess",
            day: 1,
            playerId: "seat-b",
            guessedWords: ["苹果", "桃"],
            success: false,
            reason: "eliminated",
            reviewed: true,
          },
        ],
        summary: {
          winner: "good",
          reason: "卧底全部出局",
          words: { civilianWord: "苹果", undercoverWord: "桃" },
          questioner: "出题的人",
          questionerId: "seat-q",
          revealRoleOnDeath: true,
          roles: [{ playerId: "seat-a", name: "小鹿", role: "civilian", total: 12 }],
        },
      })
    );
    expect(gameReplayRoundSchema.parse(view)).toEqual(view);
    expect(view.seats).toEqual([
      { id: "seat-a", name: "小鹿", score: 2, total: 12, role: "civilian" },
      { id: "seat-b", name: "纸船", score: -1, total: null, role: null },
    ]);
    expect(view.questioner).toEqual({ id: "seat-q", name: "出题的人" });
    expect(view.revealRoleOnDeath).toBe(true);
    expect(view.events[1]).toMatchObject({
      eliminatedIds: ["seat-b"],
      tieBreakCandidateIds: ["seat-a", "seat-b"],
    });
    expect(view.events[2]).toMatchObject({ playerId: "seat-b", reason: "eliminated" });
  });

  test("旧记录只有名字：对回座位、推出第几天，离场的人补一个座位", () => {
    const view = projectFakerRound(
      round({
        timeline: [
          { at: 1_050, type: "description", kind: "description", name: "小鹿", text: "第二天" },
          { at: 1_000, type: "description", kind: "description", name: "小鹿", text: "第一天" },
          { at: 1_010, type: "description", kind: "tieBreak", name: "纸船", text: "再说一句" },
          { at: 1_020, type: "vote", day: 1, votes: [], eliminated: ["纸船"] },
          {
            at: 1_030,
            type: "night",
            day: 1,
            actions: [{ actorId: "seat-gone", actorRole: "undercover", targetId: "seat-a" }],
            eliminated: [],
          },
          { at: 1_060, type: "removal", name: "3f1c-secret", reason: "kicked" },
        ],
        summary: { roles: [{ name: "小鹿", role: "civilian" }] },
      })
    );
    expect(gameReplayRoundSchema.parse(view)).toEqual(view);
    expect(view.events.map((event) => event.at)).toEqual([
      1_000, 1_010, 1_020, 1_030, 1_050, 1_060,
    ]);
    expect(view.events[0]).toMatchObject({ playerId: "seat-a", cycle: 1, order: null });
    expect(view.events[1]).toMatchObject({ playerId: "seat-b", tieBreakIndex: 1 });
    expect(view.events[2]).toMatchObject({ eliminatedIds: ["seat-b"], tieBreakCandidateIds: [] });
    expect(view.events[4]).toMatchObject({ cycle: 2 });
    expect(view.seats.map(({ id, name }) => [id, name])).toEqual([
      ["seat-a", "小鹿"],
      ["seat-b", "纸船"],
      ["gone", "已离场玩家"],
      ["seat-gone", "已离场玩家"],
    ]);
    // 名字当时已经丢了、存成内部编号的，不能原样念给玩家看。
    expect(JSON.stringify(view)).not.toContain("3f1c-secret");
    expect(view).toMatchObject({ words: null, winner: null, questioner: null });
  });

  test("时间线被截断时报出缺了几条，标记本身不混进事件", () => {
    const view = projectFakerRound(round({ timeline: [{ at: 0, type: "truncated", omitted: 7 }] }));
    expect(view).toMatchObject({ omitted: 7, startedAt: 1_000, events: [] });
  });
});

describe("猜歌的回放", () => {
  test("反馈方向由答案现算，出题人与观战的队友分得清", () => {
    const view = projectSongRound(
      round({
        timeline: [
          {
            at: 1_030,
            type: "guess",
            playerId: "seat-a",
            name: "小鹿",
            guessNumber: 2,
            result: "wrong",
            song: "a - b - 小溪",
            facts: { releaseYear: 2001, popularity: 90, languageMatch: true, sharedTags: ["流行"] },
          },
        ],
        summary: {
          questionType: "song",
          automatic: false,
          maxGuesses: 5,
          submitter: "纸船",
          submitterId: "seat-b",
          song: {
            title: "晚风",
            artist: "小溪",
            releaseYear: 2010,
            popularity: 50,
            tags: ["流行"],
          },
          seats: [
            { playerId: "seat-a", team: 1, observing: false, total: 30, correctGuesses: 1 },
            { playerId: "seat-b", team: 2, observing: false, total: 8 },
          ],
          difficulty: 0.4,
          factors: [{ playerId: "seat-a", speed: 0.5, precision: 1 }],
        },
      })
    );
    expect(gameReplayRoundSchema.parse(view)).toEqual(view);
    expect(view.seats.map(({ id, part, team, total }) => [id, part, team, total])).toEqual([
      ["seat-a", "guessing", 1, 30],
      ["seat-b", "submitter", 2, 8],
    ]);
    expect(view.events).toEqual([
      {
        type: "guess",
        at: 1_030,
        playerId: "seat-a",
        guessNumber: 2,
        result: "wrong",
        song: { title: "a - b", artist: "小溪" },
        anime: null,
        feedback: {
          releaseYear: 2001,
          releaseYearDirection: "higher",
          popularity: 90,
          popularityDirection: "lower",
          languageMatch: true,
          sharedTags: ["流行"],
        },
      },
    ]);
  });

  test("旧记录没有反馈与歌曲资料也能读，第几次猜自己数，媒体地址不外泄", () => {
    const view = projectSongRound(
      round({
        summary: {
          questionType: "anime",
          skipped: true,
          song: { title: "晚风", artist: "小溪", url: "private-media" },
          anime: { nameCn: "海岸" },
        },
        timeline: [
          { at: 1_030, type: "guess", name: "小鹿", result: "wrong", anime: "森林" },
          { at: 1_040, type: "guess", name: "小鹿", result: "timeout" },
          { at: 1_050, type: "guess", name: "小鹿", result: "内部状态" },
        ],
      })
    );
    expect(gameReplayRoundSchema.parse(view)).toEqual(view);
    expect(
      view.events.map(({ guessNumber, result, anime, feedback }) => [
        guessNumber,
        result,
        anime,
        feedback,
      ])
    ).toEqual([
      [1, "wrong", "森林", null],
      [2, "timeout", null, null],
    ]);
    expect(view).toMatchObject({ skipped: true, automatic: null, anime: { name: "海岸" } });
    expect(JSON.stringify(view)).not.toContain("private-media");
    expect(projectSongRound(round({}))).toMatchObject({ song: null, anime: null, events: [] });
  });

  test("放过的歌按编号认，新记录带着当时那两段，旧记录没有", () => {
    const of = (song: unknown) => recordedSong(round({ summary: { song } }));
    const song = { id: "netease:7", title: "晚风", artist: "小溪" };
    expect(
      of({
        ...song,
        durationMs: 200_000,
        clip: { startTime: 12_500, endTime: 27_500 },
        chorus: { startTime: 60_000 },
      })
    ).toEqual({
      ...song,
      durationMs: 200_000,
      clip: { startTime: 12_500, endTime: 27_500 },
      chorus: { startTime: 60_000, endTime: undefined },
    });
    expect(of(song)).toMatchObject({ ...song, clip: null, chorus: null });
    expect(of({ ...song, clip: "坏数据" })).toMatchObject({ clip: null });
    expect(of({ title: "晚风" })).toBeNull();
    expect(of({ ...song, id: "https://audio.example/a.mp3" })).toBeNull();
  });
});

describe("猜角色的回放", () => {
  const view = (id: number, nameCn: string) => ({ id, name: `c${id}`, nameCn }) as CEECharacterView;
  const cast = new Map([
    [1, view(1, "雪")],
    [2, view(2, "雨")],
  ]);

  test("反馈由题库现算，放弃与超时排进时间线，反作弊信号不外泄", () => {
    const stored = round({
      timeline: [
        {
          at: 1_010,
          type: "guess",
          playerId: "seat-a",
          name: "小鹿",
          characterId: 2,
          character: "雨",
          correct: false,
          partial: true,
          syncRound: 1,
          attempts: 1,
          clientType: "private-platform",
          searchedAt: 1001,
          searchMatched: true,
        },
        { at: 1_020, type: "timeout", playerIds: ["seat-a"], used: 2 },
        { at: 1_030, type: "surrender", playerIds: ["seat-b"], used: 0 },
      ],
      summary: {
        answer: { id: 1, nameCn: "雪" },
        mode: { sync: true },
        maxAttempts: 10,
        feedback: { metaTags: ["动画"], subjectTagNum: 4, characterTagNum: 3 },
        seats: [{ playerId: "seat-a", rank: 1, total: 9, base: 5, reason: "猜中" }],
      },
    });
    expect(ceeReplayCharacterIds(stored)).toEqual([1, 2]);
    expect(ceeReplayRules(stored)).toEqual({
      metaTags: ["动画"],
      subjectTagNum: 4,
      characterTagNum: 3,
    });
    const compared: number[][] = [];
    const projected = projectCEERound(stored, {
      character: (id) => cast.get(id),
      feedback: (guess, answer) => {
        compared.push([guess.id, answer.id]);
        return {} as CEEFeedback;
      },
    });
    expect(compared).toEqual([[2, 1]]);
    expect(projected.events.map((event) => event.type)).toEqual(["guess", "timeout", "surrender"]);
    expect(projected.events[1]).toEqual({
      type: "timeout",
      at: 1_020,
      playerIds: ["seat-a"],
      used: 2,
    });
    expect(projected.seats[0]).toMatchObject({ rank: 1, total: 9, detail: { base: 5, setter: 0 } });
    expect(projected.rules).toEqual({
      syncMode: true,
      nonstopMode: false,
      maxAttempts: 10,
      clues: null,
    });
  });

  test("开着比赛线索的局：没放行的比较项与作品命中都不给", () => {
    const clues = { gender: true, year: false, rating: false, popularity: true };
    const value = { value: "1", comparison: "=" } as const;
    const projected = projectCEERound(
      round({
        timeline: [
          {
            at: 1_010,
            type: "guess",
            playerId: "seat-a",
            name: "小鹿",
            characterId: 2,
            character: "雨",
            correct: false,
            partial: true,
          },
        ],
        summary: { answer: { id: 1, nameCn: "雪" }, mode: { clues } },
      }),
      {
        character: (id) => cast.get(id),
        feedback: () => ({
          gender: value,
          popularity: value,
          rating: value,
          appearancesCount: value,
          earliestAppearance: value,
          latestAppearance: value,
          sharedAppearances: [{ id: 9, name: "作品", nameCn: "" }],
          tags: [],
          extraTags: [],
        }),
      }
    );
    expect(projected.rules.clues).toEqual(clues);
    expect(projected.events[0]).toMatchObject({
      partial: false,
      feedback: {
        gender: value,
        popularity: value,
        rating: { comparison: "?" },
        appearancesCount: { comparison: "?" },
        sharedAppearances: [],
      },
    });
    const sent = JSON.stringify(projected);
    for (const secret of ["private-platform", "searchedAt", "searchMatched", "attempts"])
      expect(sent).not.toContain(secret);
  });

  test("旧记录没有角色编号：只剩名字与对错，名次从胜者名单里取", () => {
    const stored = round({
      timeline: [
        { at: 1_010, type: "guess", name: "纸船", character: "雪", correct: true },
        { at: 1_012, type: "unknown", detail: "内部日志" },
      ],
      summary: { answer: { nameCn: "雪", id: 999 }, winners: [{ name: "纸船", rank: 1 }] },
    });
    expect(ceeReplayRules(stored)).toBeNull();
    const projected = projectCEERound(stored, noCast);
    expect(gameReplayRoundSchema.parse(projected)).toEqual(projected);
    expect(projected).toMatchObject({ answerName: "雪", answer: null, setterId: null });
    expect(projected.events).toEqual([
      {
        type: "guess",
        at: 1_010,
        playerId: "seat-b",
        correct: true,
        partial: false,
        syncRound: null,
        characterName: "雪",
        character: null,
        feedback: null,
      },
    ]);
    expect(projected.seats.map((seat) => seat.rank)).toEqual([null, 1]);
  });
});
