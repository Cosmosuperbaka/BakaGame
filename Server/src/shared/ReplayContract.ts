import { z } from "zod";

import type {
  CEECharacterSummary,
  CEECharacterView,
  CEECompetitionClues,
  CEEFeedback,
  CEEFeedbackValue,
  CEEGuess,
} from "./CEE";
import type { CEERankedGameSummary, CEERankedSeriesView } from "./CEERanked";
import { GAME_IDS } from "./Protocol";
import type { SongGuessFeedback } from "./SonGuessr";
import { WHOISFAKER_ROLES } from "./WhoIsFaker";

/**
 * 对局回放的 HTTP 契约。
 *
 * 只放回放画面要用的字段：反作弊信号、账号标识与原始审计数据一律不在这里，
 * 旧记录里读不出来的一项给 `null`，由画面少演一点，不替它编一个值。
 * 回放按回合取详情：一间房可能打几十回合，猜角色的反馈又要逐条重算，一次全给既慢又大。
 */

const timestamp = z.number().int();

/** 席位编号在一局内稳定，只用来把事件和人对上；旧记录里找不到席位的人另发一个占位编号。 */
const seatSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** 本回合得分增量。 */
  score: z.number(),
  /** 结算后在房间里的累计总分；旧记录没有。 */
  total: z.number().nullable(),
});

const roundBase = {
  number: z.number().int(),
  startedAt: timestamp,
  endedAt: timestamp,
  /** 时间线太长没有存全时，缺了多少条；完整为 0。 */
  omitted: z.number().int(),
};

// ==================== 谁是卧底 ====================

const fakerEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("description"),
    at: timestamp,
    playerId: z.string(),
    kind: z.enum(["description", "tieBreak", "supplement"]),
    text: z.string(),
    /** 第几天；旧记录按前后的投票与夜晚推出来。 */
    cycle: z.number().int(),
    order: z.number().int().nullable(),
    tieBreakIndex: z.number().int().nullable(),
    supplementIndex: z.number().int().nullable(),
  }),
  z.object({
    type: z.literal("vote"),
    at: timestamp,
    day: z.number().int(),
    tieBreak: z.boolean(),
    votes: z.array(z.object({ voterId: z.string(), targetId: z.string() })),
    eliminatedIds: z.array(z.string()),
    /** 这次投票平票后要进 PK 的人；旧记录没有。 */
    tieBreakCandidateIds: z.array(z.string()),
  }),
  z.object({
    type: z.literal("night"),
    at: timestamp,
    day: z.number().int(),
    actions: z.array(
      z.object({
        actorId: z.string(),
        actorRole: z.enum(["civilian", "undercover"]),
        targetId: z.string().optional(),
      })
    ),
    eliminatedIds: z.array(z.string()),
  }),
  z.object({
    type: z.literal("blankGuess"),
    at: timestamp,
    day: z.number().int(),
    playerId: z.string(),
    words: z.array(z.string()),
    success: z.boolean(),
    reason: z.enum(["active", "eliminated", "finale"]).nullable(),
    reviewed: z.boolean(),
  }),
  z.object({
    type: z.literal("removal"),
    at: timestamp,
    day: z.number().int(),
    playerId: z.string(),
    reason: z.enum(["left", "timeout", "kicked", "disconnected"]),
  }),
]);

const fakerRoundSchema = z.object({
  game: z.literal("faker"),
  ...roundBase,
  seats: z.array(seatSchema.extend({ role: z.enum(WHOISFAKER_ROLES).nullable() })),
  questioner: z.object({ id: z.string(), name: z.string() }).nullable(),
  words: z.object({ civilianWord: z.string(), undercoverWord: z.string() }).nullable(),
  winner: z.enum(["good", "undercover", "blank", "aborted"]).nullable(),
  reason: z.string(),
  /** 当时的房间规则：出局即公开身份。 */
  revealRoleOnDeath: z.boolean(),
  events: z.array(fakerEventSchema),
});

// ==================== 猜歌 ====================

const direction = z.enum(["higher", "lower", "equal", "unknown"]);
const songFeedbackSchema = z.object({
  releaseYear: z.number().optional(),
  releaseYearDirection: direction,
  popularity: z.number().optional(),
  popularityDirection: direction,
  languageMatch: z.boolean().optional(),
  sharedTags: z.array(z.string()),
}) satisfies z.ZodType<SongGuessFeedback>;

const songEventSchema = z.object({
  type: z.literal("guess"),
  at: timestamp,
  playerId: z.string(),
  guessNumber: z.number().int(),
  result: z.enum(["wrong", "timeout", "correct", "gaveUp"]),
  song: z.object({ title: z.string(), artist: z.string() }).nullable(),
  anime: z.string().nullable(),
  feedback: songFeedbackSchema.nullable(),
});

const songRoundSchema = z.object({
  game: z.literal("song"),
  ...roundBase,
  questionType: z.enum(["song", "anime"]),
  automatic: z.boolean().nullable(),
  maxGuesses: z.number().int().nullable(),
  /** 房主跳过了这一轮。 */
  skipped: z.boolean(),
  solo: z.boolean(),
  seats: z.array(
    seatSchema.extend({
      team: z.number().int().nullable(),
      /** 出题人、作答的人，或因队友出题而观战。 */
      part: z.enum(["submitter", "guessing", "observing"]),
      correctGuesses: z.number().int().nullable(),
      totalGuesses: z.number().int().nullable(),
    })
  ),
  song: z
    .object({
      title: z.string(),
      artist: z.string(),
      album: z.string().optional(),
      pictureUrl: z.string().optional(),
      releaseYear: z.number().optional(),
      language: z.string().optional(),
      tags: z.array(z.string()),
    })
    .nullable(),
  anime: z
    .object({
      name: z.string(),
      nameCn: z.string(),
      imageUrl: z.string().optional(),
      year: z.number().optional(),
      rating: z.number().optional(),
      tags: z.array(z.string()),
    })
    .nullable(),
  difficulty: z.number().nullable(),
  /** 猜中者的得分系数；旧口径没有。 */
  factors: z.array(z.object({ playerId: z.string(), speed: z.number(), precision: z.number() })),
  events: z.array(songEventSchema),
});

/** 歌曲里的一段，单位毫秒；没有终点就放到曲终。 */
const songSpanSchema = z.object({ startTime: z.number(), endTime: z.number().optional() });

/** 猜歌回放要放的声音：地址由浏览器直接向上游取，会过期，所以不随回合详情一起给。 */
export const songReplayAudioSchema = z.object({
  url: z.string(),
  /** 当时放给大家听的那一段；旧记录没存。 */
  clip: songSpanSchema.nullable(),
  /** 揭晓后放的副歌；平台没有标注时为空，从头放。 */
  chorus: songSpanSchema.nullable(),
});

// ==================== 猜角色 ====================

const characterSummarySchema = z.object({
  id: z.number().int(),
  name: z.string(),
  nameCn: z.string(),
  imageUrl: z.string().optional(),
}) satisfies z.ZodType<CEECharacterSummary>;

const comparisonAppearanceSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  nameCn: z.string(),
});

const characterViewSchema = characterSummarySchema.extend({
  gender: z.enum(["male", "female", "?"]),
  popularity: z.number(),
  summary: z.string(),
  appearances: z.array(
    comparisonAppearanceSchema.extend({
      year: z.number(),
      rating: z.number(),
      ratingCount: z.number(),
    })
  ),
  highestRating: z.number(),
  earliestAppearance: z.number(),
  latestAppearance: z.number(),
  subjectTags: z.array(z.string()),
  characterTags: z.array(z.string()),
  voiceActors: z.array(z.string()),
  metaTags: z.array(z.string()),
  comparisonAppearances: z.array(comparisonAppearanceSchema),
  extraTags: z.array(z.object({ section: z.string(), tags: z.array(z.string()) })),
}) satisfies z.ZodType<CEECharacterView>;

const feedbackValueSchema = z.object({
  value: z.union([z.number(), z.string()]),
  comparison: z.enum(["=", "+", "++", "-", "--", "?", "yes", "no"]),
}) satisfies z.ZodType<CEEFeedbackValue>;

const ceeFeedbackSchema = z.object({
  gender: feedbackValueSchema,
  popularity: feedbackValueSchema,
  rating: feedbackValueSchema,
  appearancesCount: feedbackValueSchema,
  earliestAppearance: feedbackValueSchema,
  latestAppearance: feedbackValueSchema,
  sharedAppearances: z.array(comparisonAppearanceSchema),
  tags: z.array(
    z.object({
      text: z.string(),
      matched: z.boolean(),
      hidden: z.boolean(),
      kind: z.enum(["subject", "character", "voice"]),
    })
  ),
  extraTags: z.array(
    z.object({
      section: z.string(),
      tags: z.array(z.object({ text: z.string(), matched: z.boolean() })),
    })
  ),
}) satisfies z.ZodType<CEEFeedback>;

const ceeGuessSchema = z.object({
  id: z.string(),
  playerId: z.string(),
  playerName: z.string(),
  character: characterSummarySchema,
  correct: z.boolean(),
  partial: z.boolean(),
  syncRound: z.number().int(),
  createdAt: timestamp,
  feedback: ceeFeedbackSchema,
}) satisfies z.ZodType<CEEGuess>;

const ceeEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("guess"),
    at: timestamp,
    playerId: z.string(),
    correct: z.boolean(),
    partial: z.boolean(),
    syncRound: z.number().int().nullable(),
    /** 旧记录只存了角色名，没有编号也就算不出反馈。 */
    characterName: z.string(),
    character: characterSummarySchema.nullable(),
    feedback: ceeFeedbackSchema.nullable(),
  }),
  z.object({
    type: z.enum(["surrender", "timeout"]),
    at: timestamp,
    playerIds: z.array(z.string()),
    /** 超时扣掉的次数；放弃为 0。 */
    used: z.number().int(),
  }),
]);

const ceeRoundSchema = z.object({
  game: z.literal("cee"),
  ...roundBase,
  rules: z.object({
    syncMode: z.boolean(),
    nonstopMode: z.boolean(),
    maxAttempts: z.number().int().nullable(),
    /** 开着比赛线索时只给放行的几项比较。 */
    clues: z
      .object({
        gender: z.boolean(),
        year: z.boolean(),
        rating: z.boolean(),
        popularity: z.boolean(),
      })
      .nullable() satisfies z.ZodType<CEECompetitionClues | null>,
  }),
  seats: z.array(
    seatSchema.extend({
      team: z.number().int().nullable(),
      rank: z.number().int().nullable(),
      /** 得分明细；旧记录没有。 */
      detail: z
        .object({
          base: z.number(),
          firstGuess: z.number(),
          quickGuess: z.number(),
          partial: z.number(),
          setter: z.number(),
          reason: z.string(),
        })
        .nullable(),
    })
  ),
  setterId: z.string().nullable(),
  /** 答案的名字；题库里已经没有这个角色时，资料卡为空、名字照旧。 */
  answerName: z.string(),
  answer: characterViewSchema.nullable(),
  events: z.array(ceeEventSchema),
});

// ==================== 出口 ====================

export const gameReplayRoundSchema = z.discriminatedUnion("game", [
  fakerRoundSchema,
  songRoundSchema,
  ceeRoundSchema,
]);

/** 玩家仅可读取本人参加过的已结算回合；概览只给时刻与本人得分，经过按回合再取。 */
export const gameReplaySchema = z.object({
  id: z.string(),
  game: z.enum(GAME_IDS),
  roomId: z.string(),
  rounds: z.array(
    z.object({
      number: z.number().int(),
      startedAt: timestamp,
      endedAt: timestamp,
      players: z.number().int(),
    })
  ),
});

/** 「我的对局」里的一局。 */
export const gameReplayItemSchema = z.object({
  id: z.string(),
  game: z.enum(GAME_IDS),
  roomId: z.string(),
  roundCount: z.number().int(),
  startedAt: timestamp,
  endedAt: timestamp,
  /** 本局累计总分，从高到低；`self` 标出本人。 */
  players: z.array(z.object({ name: z.string(), score: z.number(), self: z.boolean() })),
});

export const rankedReplaySchema = z.object({
  seriesId: z.string(),
  endedAt: timestamp,
  tier: z.object({
    id: z.enum(["d1", "d2", "d3", "d4", "d5"]),
    name: z.string(),
  }) satisfies z.ZodType<CEERankedSeriesView["tier"]>,
  self: z.object({ name: z.string(), points: z.number() }),
  opponent: z.object({ name: z.string(), points: z.number(), isBot: z.boolean() }),
  games: z.array(
    z.object({
      number: z.number().int(),
      startedAt: timestamp,
      endedAt: timestamp,
      answer: characterViewSchema,
      winner: z.enum(["self", "opponent"]).nullable(),
      reason: z.enum(["solved", "surrender", "draw"]),
      overtime: z.boolean(),
      guesses: z.array(ceeGuessSchema),
      opponentGuesses: z.array(ceeGuessSchema),
    }) satisfies z.ZodType<CEERankedGameSummary>
  ),
});

export type GameReplay = z.infer<typeof gameReplaySchema>;
export type GameReplayItem = z.infer<typeof gameReplayItemSchema>;
export type GameReplayRound = z.infer<typeof gameReplayRoundSchema>;
export type FakerReplayRound = z.infer<typeof fakerRoundSchema>;
export type FakerReplayEvent = FakerReplayRound["events"][number];
export type SongReplayRound = z.infer<typeof songRoundSchema>;
export type SongReplayEvent = SongReplayRound["events"][number];
export type SongReplaySpan = z.infer<typeof songSpanSchema>;
export type SongReplayAudio = z.infer<typeof songReplayAudioSchema>;
export type CEEReplayRound = z.infer<typeof ceeRoundSchema>;
export type CEEReplayEvent = CEEReplayRound["events"][number];
export type RankedReplay = z.infer<typeof rankedReplaySchema>;
