import { describe, expect, it } from "vitest";
import type { GameRecordDetail } from "@bakagame/shared";
import {
  ADMIN_GAME_RECORDS,
  ADMIN_SCORELESS_RECORD,
  ADMIN_SOLO_RECORD,
  LONGEST_NAME,
} from "@/stories/fixtures/AdminGameRecords";
import { readGameRecord, type EntryView, type RoundView } from "./AdminGameRecord";

type Rounds = GameRecordDetail["rounds"];
type Timeline = GameRecordDetail["timeline"];

const START = Date.parse("2027-01-01T10:00:00+08:00");
const iso = (seconds: number) => new Date(START + seconds * 1000).toISOString();
const player = (id: string, score: number, name = id.toUpperCase()) => ({
  playerId: id,
  userId: null,
  name,
  score,
});

/** 一局最小的记录：两个人、一个从第 0 秒到第 60 秒的回合。 */
const recordOf = (
  game: GameRecordDetail["game"],
  {
    round = {},
    timeline = [],
    ...rest
  }: Partial<Omit<GameRecordDetail, "timeline">> & {
    round?: Partial<Rounds[number]>;
    timeline?: Array<{ type: string; at?: number } & Record<string, unknown>>;
  } = {}
): GameRecordDetail => ({
  id: "record",
  game,
  roomId: "R1",
  roundCount: 1,
  startedAt: iso(0),
  endedAt: iso(60),
  players: [player("a", 3), player("b", 1)],
  rounds: [{ number: 1, startedAt: iso(0), endedAt: iso(60), players: [], summary: {}, ...round }],
  timeline: timeline.map((event, index) => ({
    at: START + (index + 1) * 1000,
    round: 1,
    ...event,
  })) as Timeline,
  ...rest,
});

const entriesOf = (round: RoundView): EntryView[] =>
  round.chapters.flatMap((chapter) => chapter.entries);
/** 去掉列表键与相对时间，只留写出来的内容。 */
const contentOf = (entry: EntryView) =>
  Object.fromEntries(
    Object.entries(entry).filter(([field]) => field !== "key" && field !== "offset")
  );

describe("名次", () => {
  it("按总分排，并列同名次，得分条按最高分归一", () => {
    const { standings } = readGameRecord(ADMIN_GAME_RECORDS.faker);
    if (standings.kind !== "ranked") throw new Error("应当排出名次");
    expect(standings.rows.map(({ rank, score, share }) => [rank, score, share])).toEqual([
      [1, 5, 1],
      [2, 4, 0.8],
      [3, 3, 0.6],
      [3, 3, 0.6],
      [5, 1, 0.2],
      [5, 1, 0.2],
      [7, 0, 0],
      // 负分照实写，条是空的。
      [8, -1, 0],
    ]);
    expect(standings.rows[0].name).toBe(LONGEST_NAME);
  });

  it("单人局、全员零分、没有名单时都不排名次", () => {
    expect(readGameRecord(ADMIN_SOLO_RECORD).standings).toEqual({
      kind: "solo",
      name: LONGEST_NAME,
      score: 17,
    });
    expect(readGameRecord(ADMIN_SCORELESS_RECORD).standings).toMatchObject({ kind: "scoreless" });
    expect(readGameRecord(recordOf("song", { players: [] })).standings).toEqual({ kind: "none" });
  });

  it("没有名字的席位写成已离场玩家，不露编号", () => {
    const { standings } = readGameRecord(
      recordOf("song", { players: [player("player_1a", 2, "player_1a"), player("b", 1)] })
    );
    expect(standings).toMatchObject({ rows: [{ name: "已离场玩家" }, { name: "B" }] });
  });
});

describe("猜歌", () => {
  const { rounds } = readGameRecord(ADMIN_GAME_RECORDS.song);

  it("战报写歌名、歌手、作品与出题人，点名最先猜中的人", () => {
    expect(rounds[0]).toMatchObject({
      title: "残酷な天使のテーゼ",
      details: "高橋洋子，新世纪福音战士，猫猫出题",
      result: { text: "2 人猜中", first: LONGEST_NAME, quiet: false },
      duration: 95_000,
    });
    expect(rounds[1].result).toEqual({ text: "没人猜中", first: null, quiet: true });
  });

  it("得分只列有变化的人", () => {
    expect(rounds[0].gains.map(({ name, score }) => [name, score])).toEqual([
      [LONGEST_NAME, 10],
      ["Kotone_Fujita", 7],
      ["猫猫", 2],
    ]);
    expect(rounds[1].gains).toEqual([]);
  });

  it("经过分得出最先猜中、猜中、没猜中、放弃与超时", () => {
    expect(entriesOf(rounds[0]).map((entry) => [entry.offset, contentOf(entry)])).toEqual([
      [6000, { kind: "guess", name: "路人甲", answer: "钢之炼金术师", outcome: "wrong" }],
      [11_000, { kind: "guess", name: LONGEST_NAME, answer: "新世纪福音战士", outcome: "first" }],
      [19_000, { kind: "guess", name: "Kotone_Fujita", answer: "机动战士高达", outcome: "wrong" }],
      [
        27_000,
        { kind: "guess", name: "Kotone_Fujita", answer: "新世纪福音战士", outcome: "correct" },
      ],
      [44_000, { kind: "guess", name: "今天也要早睡", answer: null, outcome: "gaveUp" }],
      [90_000, { kind: "guess", name: "月见", answer: null, outcome: "timeout" }],
    ]);
  });

  it("跳过的回合没有可展开的内容，自动出题不写出题人", () => {
    expect(rounds[2]).toMatchObject({
      details: "DAOKO / 米津玄師",
      result: { text: "跳过了", quiet: true },
      expandable: false,
    });
  });

  it("单人局不重复写同一个名字", () => {
    const [round] = readGameRecord(ADMIN_SOLO_RECORD).rounds;
    expect(round.result).toEqual({ text: "猜中了", first: null, quiet: false });
    expect(round.gains).toEqual([]);
    expect(entriesOf(round).map(contentOf)).toEqual([
      { kind: "guess", name: null, answer: "晴天 - 周杰伦", outcome: "wrong" },
      { kind: "guess", name: null, answer: "Lemon - 米津玄師", outcome: "first" },
    ]);
  });
});

describe("谁是卧底", () => {
  const { rounds } = readGameRecord(ADMIN_GAME_RECORDS.faker);

  it("战报写胜方与词，身份按人归好，空话不重复", () => {
    expect(rounds[0]).toMatchObject({
      title: "好人阵营胜利",
      winner: "good",
      details: "「苹果」对「梨」",
      questioner: "柚子茶",
    });
    expect(rounds[0].identities).toEqual([
      {
        role: "civilian",
        label: "平民",
        word: "苹果",
        names: [LONGEST_NAME, "Kotone_Fujita", "今天也要早睡", "月见"],
      },
      { role: "undercover", label: "卧底", word: "梨", names: ["路人甲", "末班车"] },
      { role: "angel", label: "天使", word: null, names: ["猫猫"] },
      { role: "blank", label: "白板", word: null, names: ["番剧考古学家"] },
    ]);
    expect(rounds[1].details).toBe("「咖啡」对「奶茶」，2人残局卧底胜");
  });

  it("按第几天、第几夜断开，天亮后的发言算下一天", () => {
    expect(rounds[0].chapters.map(({ title, entries }) => [title, entries.length])).toEqual([
      ["第 1 天", 9],
      ["第 1 夜", 1],
      ["第 2 天", 4],
    ]);
  });

  it("投票按被投的人归票，弃票单列，平票接着 PK", () => {
    const [tied, decided] = entriesOf(rounds[0]).filter((entry) => entry.kind === "vote");
    expect(tied).toMatchObject({
      title: "投票",
      ballots: [
        { target: "番剧考古学家", voters: [LONGEST_NAME, "Kotone_Fujita"] },
        { target: LONGEST_NAME, voters: ["路人甲", "猫猫"] },
        { target: "末班车", voters: ["月见"] },
      ],
      abstained: ["今天也要早睡"],
      out: [],
      verdict: "平票，进入平票 PK",
    });
    expect(decided).toMatchObject({ title: "平票 PK 投票", out: ["番剧考古学家"] });
  });

  it("夜里卧底刀的是别人，平民动刀倒下的是自己", () => {
    const night = entriesOf(rounds[0]).find((entry) => entry.kind === "night");
    expect(night).toMatchObject({
      strikes: [
        { actor: "路人甲", role: "卧底", target: "今天也要早睡", backfired: false },
        { actor: "月见", role: "平民", target: "路人甲", backfired: true },
      ],
      idle: [LONGEST_NAME, "Kotone_Fujita", "末班车"],
      out: ["今天也要早睡", "月见"],
    });
  });

  it("白板猜词、离场与补充发言各有各的说法", () => {
    const entries = entriesOf(rounds[0]).map(contentOf);
    expect(entries).toContainEqual({
      kind: "blankGuess",
      name: "番剧考古学家",
      words: ["苹果", "橘子"],
      success: false,
    });
    expect(entries).toContainEqual({
      kind: "removal",
      name: "末班车",
      reason: "掉线后被出题人移出",
    });
    expect(entries).toContainEqual({
      kind: "speech",
      name: "路人甲",
      note: "补充发言",
      text: "秋天比较好吃",
    });
  });

  it("名单里查不到的投票人写成已离场玩家", () => {
    const votes = entriesOf(rounds[0]).filter((entry) => entry.kind === "vote");
    expect(votes.at(-1)).toMatchObject({ abstained: ["已离场玩家"] });
  });

  it.each([
    [[], "没有人投票，没有人出局"],
    [[["a", "abstain"]], "全部弃票，没有人出局"],
    [
      [
        ["a", "b"],
        ["b", "a"],
      ],
      "平票，没有人出局",
    ],
    [
      [
        ["a", "b"],
        ["b", "abstain"],
      ],
      "弃票太多，没有人出局",
    ],
  ])("没有人出局时说清为什么：%j", (votes, verdict) => {
    const [round] = readGameRecord(
      recordOf("faker", {
        timeline: [
          {
            type: "vote",
            day: 1,
            tieBreak: true,
            votes: votes.map(([voterId, targetId]) => ({ voterId, targetId })),
            eliminated: [],
          },
        ],
      })
    ).rounds;
    expect(entriesOf(round)[0]).toMatchObject({ verdict });
  });
});

describe("那个游戏", () => {
  const { rounds } = readGameRecord(ADMIN_GAME_RECORDS.cee);

  it("标题用中文名，没有中文名才用原名；模式只写开着的", () => {
    expect(rounds[0]).toMatchObject({
      title: "初音未来",
      details: "初音ミク，猫猫出题，血战模式",
      result: { text: "3 人猜中", first: LONGEST_NAME },
    });
    expect(rounds[1]).toMatchObject({
      title: "岩倉玲音",
      details: "同步模式",
      result: { text: "没人猜中", first: null },
    });
  });

  it("猜到同一部作品的别的角色单独标出来", () => {
    expect(entriesOf(rounds[0]).map((entry) => entry.kind === "guess" && entry.outcome)).toEqual([
      "close",
      "wrong",
      "first",
      "correct",
      "correct",
    ]);
  });

  it("放弃与超时没有对应的猜测，按席位编号念名字，组队时念全队", () => {
    const { rounds: played } = readGameRecord(
      recordOf("cee", {
        round: { summary: { answer: { nameCn: "雪" } } },
        timeline: [
          { type: "timeout", playerIds: ["a"], used: 1 },
          { type: "surrender", playerIds: ["a", "b"], used: 0 },
        ],
      })
    );
    expect(entriesOf(played[0]).map(contentOf)).toEqual([
      { kind: "guess", name: "A", answer: null, outcome: "timeout" },
      { kind: "guess", name: "A、B", answer: null, outcome: "gaveUp" },
    ]);
  });
});

describe("读不懂的旧记录", () => {
  it("缺字段只空那一处，猜中的人从经过里数出来", () => {
    const [round] = readGameRecord(
      recordOf("song", {
        round: { summary: { song: { title: "只有歌名" } } },
        timeline: [
          { type: "guess", name: "B", result: "correct" },
          { type: "guess", name: "A", result: "correct" },
        ],
      })
    ).rounds;
    expect(round).toMatchObject({
      title: "只有歌名",
      details: "",
      result: { text: "2 人猜中", first: "B" },
    });
  });

  it("摘要里的编号认得出人就写名字，认不出就写已离场", () => {
    const [round] = readGameRecord(
      recordOf("song", {
        round: {
          summary: {
            song: { title: "歌" },
            submitter: "a",
            correct: ["song_player_9z", "0b9f2f5e-1b7a-4c55-9b1e-6d8f1d2c3b4a"],
          },
        },
      })
    ).rounds;
    expect(round.details).toBe("A出题");
    expect(round.result).toMatchObject({ first: "已离场玩家" });
  });

  it.each(["song", "faker", "cee"] as const)("%s 的字段类型全错也打得开", (game) => {
    const wrong = {
      winner: 1,
      reason: {},
      words: "苹果",
      questioner: [],
      roles: [null, 3, { name: 1, role: "king" }],
      song: 7,
      anime: [],
      submitter: {},
      correct: "A",
      answer: "初音",
      setter: 0,
      winners: 5,
      mode: null,
    };
    const { rounds } = readGameRecord(
      recordOf(game, {
        round: { summary: wrong },
        timeline: [
          { type: "guess", name: 1, result: 2, correct: "yes" },
          { type: "description", text: null },
          { type: "vote", votes: "a" },
          { type: "night", actions: 1 },
        ],
      })
    );
    expect(rounds[0]).toMatchObject({ titleKnown: false, expandable: false });
    expect(rounds[0].title).toBe("这一回合的记录读不出来");
  });

  it("认不出的事件不显示原文，只报条数", () => {
    const [round] = readGameRecord(
      recordOf("song", {
        round: { summary: { song: { title: "歌" } } },
        timeline: [
          { type: "round.start", payload: { secret: 1 } },
          { type: "guess", name: "A", result: "wrong", song: "别的歌" },
        ],
      })
    ).rounds;
    expect(entriesOf(round)).toHaveLength(1);
    expect(round.gaps).toEqual(["有 1 条记录读不出来"]);
  });

  it("只剩截断标记时说清少了多少", () => {
    const round = (omitted: unknown) =>
      readGameRecord(
        recordOf("song", {
          round: { summary: { song: { title: "歌" } } },
          timeline: [{ type: "truncated", at: 0, omitted }],
        })
      ).rounds[0];
    expect(round(37)).toMatchObject({
      chapters: [],
      expandable: true,
      gaps: ["这一回合还有 37 条，太长了没有存下来"],
    });
    expect(round("很多").gaps).toEqual(["这一回合还有一些，太长了没有存下来"]);
    expect(readGameRecord(ADMIN_GAME_RECORDS.faker).rounds[1].gaps).toEqual([
      "后面还有 37 条，太长了没有存下来",
    ]);
  });
});

describe("整局太长", () => {
  it("从断开的那一回合起，每一回合都说明经过没有显示", () => {
    const seconds = (number: number) => number * 60;
    const guess = (round: number) => ({
      type: "guess",
      name: "A",
      result: "wrong",
      round,
      at: START + seconds(round) * 1000 + 5000,
    });
    const view = readGameRecord(
      recordOf("song", {
        roundCount: 3,
        endedAt: iso(300),
        rounds: [1, 2, 3].map((number) => ({
          number,
          startedAt: iso(seconds(number)),
          endedAt: iso(seconds(number) + 50),
          players: [],
          summary: { song: { title: `歌 ${number}` } },
        })),
        // 详情接口一次给不完时补在最后的标记，不属于任何一回合。
        timeline: [
          guess(1),
          guess(2),
          { type: "truncated", round: undefined, at: START + 125_000, omitted: 900 },
        ],
      })
    );
    expect(view.rounds.map((round) => round.gaps)).toEqual([
      [],
      ["这一局太长，后面的经过没有显示"],
      ["这一局太长，这一回合的经过没有显示"],
    ]);
    expect(view.rounds[2]).toMatchObject({ expandable: true, duration: 50_000 });
    expect(view.gaps).toEqual([]);
  });
});

describe("时刻", () => {
  const offsets = (record: GameRecordDetail) =>
    entriesOf(readGameRecord(record).rounds[0]).map((entry) => entry.offset);
  const guess = (at: number) => ({ type: "guess", name: "A", result: "wrong", at });

  it("写成 0 的时刻只空出时间，倒退的照实写，顺序不动", () => {
    expect(
      offsets(
        recordOf("song", {
          timeline: [guess(START + 20_000), guess(0), guess(START + 9000), guess(START - 5000)],
        })
      )
    ).toEqual([20_000, null, 9000, null]);
  });

  it("重启后开始时刻被记晚了，以更早的那件事为准", () => {
    const record = recordOf("song", {
      round: { startedAt: iso(60), endedAt: iso(60) },
      timeline: [guess(START + 10_000), guess(START + 25_000)],
    });
    expect(offsets(record)).toEqual([0, 15_000]);
    expect(readGameRecord(record).rounds[0].duration).toBe(50_000);
  });

  it("开始与结束时刻读不懂时不写时长", () => {
    const view = readGameRecord(
      recordOf("song", {
        startedAt: "坏的",
        endedAt: "坏的",
        round: { startedAt: "", endedAt: "" },
      })
    );
    expect([view.startedAt, view.duration, view.rounds[0].duration]).toEqual([null, null, null]);
  });
});

describe("对不上回合的记录", () => {
  it("先按时刻归到那一回合，还是归不了就报条数", () => {
    const view = readGameRecord(
      recordOf("song", {
        timeline: [
          { type: "guess", name: "A", result: "wrong", round: 9 },
          { type: "guess", name: "A", result: "wrong", round: 9, at: START + 999_000 },
        ],
      })
    );
    expect(entriesOf(view.rounds[0])).toHaveLength(1);
    expect(view.gaps).toEqual(["另有 1 条记录对不上是哪一回合"]);
  });

  it("没存下来的回合报个数", () => {
    expect(readGameRecord(recordOf("song", { roundCount: 4 })).gaps).toEqual([
      "另有 3 回合没有存下来",
    ]);
  });
});
