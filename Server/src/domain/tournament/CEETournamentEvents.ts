// ==================== 赛事：对局日志的事件 ====================
// 一场对局的全部变化都是事件，进程重启后按次序重放即可接着打，回放与统计也从它来。
// 答案的资料整份存，猜测存当时的判定结果：题库与判定规则会更新，重新算一遍可能与当时不同。
import { Type as t, type Static } from "@sinclair/typebox";
import {
  CEETournamentIdSchema as id,
  CEETournamentTimestampSchema as at,
  tournamentStrict as strict,
} from "../../shared/CEETournament";

const text = t.String();
const texts = t.Array(text);
const work = { id: t.Integer(), name: text, nameCn: text };
const summary = { ...work, imageUrl: t.Optional(text) };
const tagSections = t.Array(t.Object({ section: text, tags: texts }, strict));
const AnswerSchema = t.Object(
  {
    ...summary,
    gender: t.Union([t.Literal("male"), t.Literal("female"), t.Literal("?")]),
    popularity: t.Number(),
    summary: text,
    appearances: t.Array(
      t.Object({ ...work, year: t.Number(), rating: t.Number(), ratingCount: t.Number() }, strict)
    ),
    highestRating: t.Number(),
    earliestAppearance: t.Number(),
    latestAppearance: t.Number(),
    subjectTags: texts,
    characterTags: texts,
    voiceActors: texts,
    metaTags: texts,
    comparisonAppearances: t.Array(t.Object(work, strict)),
    extraTags: tagSections,
  },
  strict
);
const compared = t.Object(
  {
    value: t.Union([t.Number(), text]),
    comparison: t.Union(
      (["=", "+", "++", "-", "--", "?", "yes", "no"] as const).map((sign) => t.Literal(sign))
    ),
  },
  strict
);
const matched = { text, matched: t.Boolean() };
const FeedbackSchema = t.Object(
  {
    gender: compared,
    popularity: compared,
    rating: compared,
    appearancesCount: compared,
    earliestAppearance: compared,
    latestAppearance: compared,
    sharedAppearances: t.Array(t.Object(work, strict)),
    tags: t.Array(
      t.Object(
        {
          ...matched,
          hidden: t.Boolean(),
          kind: t.Union([t.Literal("subject"), t.Literal("character"), t.Literal("voice")]),
        },
        strict
      )
    ),
    extraTags: t.Array(
      t.Object({ section: text, tags: t.Array(t.Object(matched, strict)) }, strict)
    ),
  },
  strict
);
/**
 * 谁按的：提出的人在前，其余是表示同意的裁判；自动进行的为空。名字当场抄下，之后换人、改名都查得到当时是谁。
 */
const by = texts;
/** 裁判决定不再等时，当时在等谁；没有缺人为 null。 */
const waived = t.Union([text, t.Null()]);
/** 当时推算出的作品系列与它的名字；算不出来为 null。推算结果日后变了不影响已经打过的题。 */
const FranchiseSchema = t.Object({ id: text, name: text }, strict);
export type CEETournamentFranchise = Static<typeof FranchiseSchema>;
const franchise = t.Union([FranchiseSchema, t.Null()]);
const event = <T extends string, P extends Parameters<typeof t.Object>[0]>(type: T, fields: P) =>
  t.Object({ type: t.Literal(type), at, ...fields }, strict);

export const CEETournamentEventSchema = t.Union([
  event("started", {
    answer: AnswerSchema,
    franchise,
    by,
    waived,
    // 旧题即使设置每题清空，也没有在题中锁系列。重放时保留当时实际给出的线索。
    independentBans: t.Optional(t.Literal(true)),
  }),
  event("guessed", {
    seatId: id,
    character: t.Object(summary, strict),
    correct: t.Boolean(),
    partial: t.Boolean(),
    feedback: FeedbackSchema,
    franchise,
  }),
  /** 有一方到时没猜。`offline` 是当时不在线的席位，扣几次由在线人数决定。 */
  event("elapsed", { offline: t.Array(id) }),
  event("paused", {}),
  event("resumed", { by, waived }),
  event("voided", { note: text, by }),
  /** 导播开关 X 光。只有本场当值裁判和导播的页面能提前取得答案。 */
  event("xray", { on: t.Boolean(), by }),
  event("bansReset", { by }),
  event("gameStarted", { by }),
]);
export type CEETournamentEvent = Static<typeof CEETournamentEventSchema>;
