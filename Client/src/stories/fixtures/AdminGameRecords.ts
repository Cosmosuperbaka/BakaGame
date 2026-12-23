import type { GameRecordDetail, RecordedGameKind } from "@bakagame/shared";

// ==================== 三款游戏的对局详情 ====================
// 形状与服务端真实写入一致：猜歌 `songuessr/RoundScoring`、谁是卧底 `whoisfaker/RoundRecording`、
// 那个游戏 `CEERoomRecording`，截断标记来自 `GameRecordService`。人物、房号全部虚构。

type Round = GameRecordDetail["rounds"][number];
type Player = GameRecordDetail["players"][number];
type StoryEvent = { type: string } & Record<string, unknown>;

const BASE = Date.parse("2027-01-01T10:00:00+08:00");
const iso = (seconds: number) => new Date(BASE + seconds * 1000).toISOString();

/** 24 个字，昵称的上限。 */
export const LONGEST_NAME = "这个名字真的非常非常长长到表格根本放不下的站长大";

const PEOPLE = [
  LONGEST_NAME,
  "Kotone_Fujita",
  "路人甲",
  "猫猫",
  "今天也要早睡",
  "番剧考古学家",
  "月见",
  "末班车",
  "柚子茶",
].map((name, seat) => ({
  playerId: `player_${seat + 1}`,
  userId: seat % 3 === 2 ? null : `u-${seat + 1}`,
  name,
}));
const seat = (index: number) => PEOPLE[index].playerId;
const nameOf = (index: number) => PEOPLE[index].name;

const scored = (scores: Array<[seat: number, score: number]>): Player[] =>
  scores.map(([index, score]) => ({ ...PEOPLE[index], score }));

/** 一个回合：事件的时刻写成距回合开始的秒数；时刻为空的事件落库时就是 0。 */
const round = (
  number: number,
  start: number,
  length: number,
  players: Player[],
  summary: Record<string, unknown>,
  events: Array<[seconds: number | null, event: StoryEvent]> = []
): { round: Round; timeline: GameRecordDetail["timeline"] } => ({
  round: {
    number,
    startedAt: iso(start),
    endedAt: iso(start + length),
    players,
    summary,
  },
  timeline: events.map(([seconds, event]) => ({
    at: seconds === null ? 0 : BASE + (start + seconds) * 1000,
    round: number,
    ...event,
  })),
});

const record = (
  game: RecordedGameKind,
  roomId: string,
  length: number,
  players: Player[],
  parts: ReturnType<typeof round>[]
): GameRecordDetail => ({
  id: `record-${game}`,
  game,
  roomId,
  roundCount: parts.length,
  startedAt: iso(0),
  endedAt: iso(length),
  players,
  rounds: parts.map((part) => part.round),
  timeline: parts.flatMap((part) => part.timeline),
});

// ---------- 猜歌：猜番、猜歌、没人猜中、跳过 ----------

const songGuess = (index: number, result: string, answer: Record<string, string> = {}) => ({
  type: "guess",
  name: nameOf(index),
  result,
  ...answer,
});

const SONG = record(
  "song",
  "R48213",
  412,
  scored([
    [0, 44],
    [1, 37],
    [3, 30],
    [2, 30],
    [4, 8],
    [5, 0],
    [6, 0],
  ]),
  [
    round(
      1,
      5,
      95,
      scored([
        [0, 10],
        [1, 7],
        [2, 0],
        [3, 2],
        [4, 0],
        [5, 0],
        [6, 0],
      ]),
      {
        questionType: "anime",
        song: { id: "1", title: "残酷な天使のテーゼ", artist: "高橋洋子" },
        anime: { id: 265, name: "新世紀エヴァンゲリオン", nameCn: "新世纪福音战士" },
        submitter: nameOf(3),
        correct: [nameOf(0), nameOf(1)],
        skipped: false,
        solo: false,
      },
      [
        [6, songGuess(2, "wrong", { anime: "钢之炼金术师" })],
        [11, songGuess(0, "correct", { anime: "新世纪福音战士" })],
        [19, songGuess(1, "wrong", { anime: "机动战士高达" })],
        [27, songGuess(1, "correct", { anime: "新世纪福音战士" })],
        [44, songGuess(4, "gaveUp")],
        [90, songGuess(6, "timeout")],
      ]
    ),
    round(
      2,
      110,
      90,
      scored([
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
      ]),
      {
        questionType: "song",
        song: {
          id: "2",
          title:
            "一首歌名特别特别长长到一行绝对放不下的现场特别纪念完整版（2026 年巡回演唱会最终场）",
          artist: "某位歌手 / 另一位歌手 / 还有一位歌手",
        },
        submitter: nameOf(0),
        correct: [],
        skipped: false,
        solo: false,
      },
      [
        [15, songGuess(1, "wrong", { song: "晴天 - 周杰伦" })],
        [
          60,
          songGuess(2, "wrong", {
            song: "另一首歌名也不短的歌（电视动画片尾曲 完整版） - 某位歌手 / 另一位歌手",
          }),
        ],
        [90, songGuess(3, "timeout")],
      ]
    ),
    // 自动出题没有出题人，写成空字符串。
    round(3, 210, 12, scored([]), {
      questionType: "song",
      song: { id: "3", title: "打上花火", artist: "DAOKO / 米津玄師" },
      submitter: "",
      correct: [],
      skipped: true,
      solo: false,
    }),
  ]
);

// ---------- 谁是卧底：平票 PK、白板猜词、平民动刀、掉线、截断、中断 ----------

const speech = (index: number, text: string, kind = "description") => ({
  type: "description",
  playerId: seat(index),
  name: nameOf(index),
  kind,
  text,
});
const ballot = (voter: number, target: number | null) => ({
  voterId: seat(voter),
  targetId: target === null ? "abstain" : seat(target),
});
const action = (actor: number, actorRole: string, target?: number) => ({
  actorId: seat(actor),
  actorRole,
  ...(target === undefined ? {} : { targetId: seat(target) }),
});

const FAKER = record(
  "faker",
  "F1029",
  1880,
  scored([
    [0, 5],
    [1, 4],
    [3, 3],
    [2, 3],
    [4, 1],
    [5, 1],
    [6, 0],
    [7, -1],
  ]),
  [
    round(
      1,
      10,
      640,
      scored([
        [0, 3],
        [1, 3],
        [2, -1],
        [3, 3],
        [4, 3],
        [5, 0],
        [6, 0],
        [7, -1],
      ]),
      {
        winner: "good",
        reason: "阶段结算后已满足胜利条件",
        words: { civilianWord: "苹果", undercoverWord: "梨" },
        questioner: nameOf(8),
        roles: [
          { name: nameOf(0), role: "civilian" },
          { name: nameOf(1), role: "civilian" },
          { name: nameOf(2), role: "undercover" },
          { name: nameOf(3), role: "angel" },
          { name: nameOf(4), role: "civilian" },
          { name: nameOf(5), role: "blank" },
          { name: nameOf(6), role: "civilian" },
          { name: nameOf(7), role: "undercover" },
        ],
        days: 2,
      },
      [
        [21, speech(0, "红色的，很常见，小时候生病了家里人会削给我吃")],
        [40, speech(1, "可以做成派")],
        [58, speech(2, "汁水很多")],
        [71, speech(2, "秋天比较好吃", "supplement")],
        [90, speech(5, "是一种水果")],
        [
          150,
          {
            type: "vote",
            day: 1,
            tieBreak: false,
            votes: [
              ballot(0, 5),
              ballot(1, 5),
              ballot(2, 0),
              ballot(3, 0),
              ballot(4, null),
              ballot(6, 7),
            ],
            eliminated: [],
          },
        ],
        [175, speech(5, "我真的是好人，是圆的那种", "tieBreak")],
        [
          210,
          {
            type: "vote",
            day: 1,
            tieBreak: true,
            votes: [ballot(1, 5), ballot(2, 5), ballot(3, 0), ballot(4, 5)],
            eliminated: [nameOf(5)],
          },
        ],
        [
          232,
          {
            type: "blankGuess",
            day: 1,
            name: nameOf(5),
            guessedWords: ["苹果", "橘子"],
            success: false,
          },
        ],
        [
          300,
          {
            type: "night",
            day: 1,
            actions: [
              action(2, "undercover", 4),
              action(6, "civilian", 2),
              action(0, "civilian"),
              action(1, "civilian"),
              action(7, "undercover"),
            ],
            eliminated: [nameOf(4), nameOf(6)],
          },
        ],
        [360, speech(0, "牛顿")],
        [380, speech(2, "可以煮糖水")],
        [402, { type: "removal", day: 2, name: nameOf(7), reason: "disconnected" }],
        [
          480,
          {
            type: "vote",
            day: 2,
            tieBreak: false,
            // 最后一票的人已经离房，名单里查不到他。
            votes: [
              ballot(0, 2),
              ballot(1, 2),
              ballot(3, 2),
              ballot(2, 0),
              { voterId: "player_gone", targetId: "abstain" },
            ],
            eliminated: [nameOf(2)],
          },
        ],
      ]
    ),
    round(
      2,
      700,
      760,
      scored([
        [2, 4],
        [0, 2],
        [1, 1],
      ]),
      {
        winner: "undercover",
        reason: "2人残局卧底胜",
        words: { civilianWord: "咖啡", undercoverWord: "奶茶" },
        questioner: nameOf(4),
        roles: [
          { name: nameOf(0), role: "civilian" },
          { name: nameOf(1), role: "civilian" },
          { name: nameOf(2), role: "undercover" },
          { name: nameOf(3), role: "civilian" },
        ],
        days: 1,
      },
      [
        [20, speech(1, "提神")],
        [
          120,
          {
            type: "night",
            day: 1,
            actions: [action(2, "undercover", 1), action(0, "civilian")],
            eliminated: [nameOf(1)],
          },
        ],
        [null, { type: "truncated", omitted: 37 }],
      ]
    ),
    round(3, 1500, 42, scored([[0, 0]]), {
      winner: "aborted",
      reason: "当前人数不足，系统已取消本局",
      words: null,
      questioner: null,
      roles: [],
      days: 1,
    }),
  ]
);

// ---------- 那个游戏：血战、同作品、同步且没人猜中 ----------

const characterGuess = (
  index: number,
  character: string,
  hit: { correct?: boolean; partial?: boolean } = {}
) => ({
  type: "guess",
  name: nameOf(index),
  character,
  correct: false,
  partial: false,
  attempts: 1,
  clientType: "desktop",
  searchedAt: BASE,
  searchMatched: true,
  ...hit,
});

const CEE = record(
  "cee",
  "C77",
  380,
  scored([
    [0, 14],
    [1, 9],
    [2, 5],
    [3, 2],
  ]),
  [
    round(
      1,
      0,
      123,
      scored([
        [0, 8],
        [1, 5],
        [2, 3],
        [3, 2],
      ]),
      {
        answer: { id: 1, name: "初音ミク", nameCn: "初音未来" },
        setter: nameOf(3),
        winners: [
          { name: nameOf(0), rank: 1, score: 8 },
          { name: nameOf(1), rank: 2, score: 5 },
          { name: nameOf(2), rank: 3, score: 3 },
        ],
        mode: { sync: false, nonstop: true, answer: "manual" },
      },
      [
        [8, characterGuess(0, "镜音铃", { partial: true })],
        [21, characterGuess(1, "绫波丽")],
        [33, characterGuess(0, "初音未来", { correct: true, partial: true })],
        [70, characterGuess(1, "初音未来", { correct: true, partial: true })],
        [104, characterGuess(2, "初音未来", { correct: true, partial: true })],
      ]
    ),
    round(
      2,
      140,
      200,
      scored([
        [0, 0],
        [1, 0],
        [2, 0],
      ]),
      {
        answer: { id: 2, name: "岩倉玲音", nameCn: "" },
        setter: null,
        winners: [],
        mode: { sync: true, nonstop: false, answer: "random" },
      },
      [
        [30, characterGuess(2, "绫波丽")],
        [42, characterGuess(1, "长门有希")],
      ]
    ),
  ]
);

export const ADMIN_GAME_RECORDS: Record<RecordedGameKind, GameRecordDetail> = {
  song: SONG,
  faker: FAKER,
  cee: CEE,
};

/** 一个人猜歌：没有名次可排。 */
export const ADMIN_SOLO_RECORD: GameRecordDetail = {
  ...record("song", "S2071", 230, scored([[0, 17]]), [
    round(
      1,
      5,
      48,
      scored([[0, 17]]),
      {
        questionType: "song",
        song: { id: "1", title: "Lemon", artist: "米津玄師" },
        submitter: "",
        correct: [nameOf(0)],
        skipped: false,
        solo: true,
      },
      [
        [9, songGuess(0, "wrong", { song: "晴天 - 周杰伦" })],
        [31, songGuess(0, "correct", { song: "Lemon - 米津玄師" })],
      ]
    ),
  ]),
  id: "record-solo",
};

/** 只打了一回合，谁都没猜中：取猜歌那一局没人得分的第 2 回合，当成这一局的第 1 回合。 */
export const ADMIN_SCORELESS_RECORD: GameRecordDetail = {
  ...SONG,
  id: "record-scoreless",
  roomId: "R50026",
  roundCount: 1,
  players: SONG.players.map((player) => ({ ...player, score: 0 })),
  rounds: [{ ...SONG.rounds[1], number: 1 }],
  timeline: SONG.timeline
    .filter((event) => event.round === 2)
    .map((event) => ({ ...event, round: 1 })),
};

/** 40 回合、每回合 30 条猜测，用来看全部展开时卡不卡。 */
export const ADMIN_MARATHON_RECORD: GameRecordDetail = {
  ...record(
    "song",
    "R60040",
    40 * 120,
    SONG.players,
    Array.from({ length: 40 }, (_, index) =>
      round(
        index + 1,
        index * 120,
        100,
        SONG.rounds[0].players,
        SONG.rounds[0].summary,
        Array.from({ length: 30 }, (_, order) => [
          order * 3 + 2,
          songGuess(order % 7, order === 12 || order === 25 ? "correct" : "wrong", {
            anime: ["钢之炼金术师", "机动战士高达", "新世纪福音战士"][order % 3],
          }),
        ])
      )
    )
  ),
  id: "record-marathon",
};
