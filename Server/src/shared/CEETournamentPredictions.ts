// ==================== 赛事预测契约（「立刻捡钱」） ====================
// 主办方开什么预测、各人押了什么，以及推给页面的样子。积分只在这个赛事里有用，不能充值也不能兑换。
import { Type as t, type Static } from "@sinclair/typebox";
import {
  CEETournamentIdSchema,
  CEETournamentStageIdSchema,
  CEETournamentTimestampSchema,
  tournamentStrict as strict,
} from "./CEETournamentRules";
import { CEE_TOURNAMENT_BET_METRICS } from "./CEETournamentStats";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  CEE_TOURNAMENT_PURSE,
  type CEETournamentCoin,
  type CEETournamentCombinationPool,
} from "./CEETournamentValues";

const integer = (minimum: number, maximum: number) => t.Integer({ minimum, maximum });
const text = (maxLength: number) => t.String({ minLength: 1, maxLength });
const nullable = <T extends Parameters<typeof t.Union>[0][number]>(schema: T) =>
  t.Union([schema, t.Null()]);
const id = CEETournamentIdSchema;
const stageId = CEETournamentStageIdSchema;
const metric = t.Union(CEE_TOURNAMENT_BET_METRICS.map((name) => t.Literal(name)));
/** 界线：猜高于还是低于它；正好等于就退回，所以次数类一般填半个数。最多两位小数，由领域层取整。 */
const line = t.Number({ minimum: 0, maximum: LIMITS.predictionLine });
/** 一名选手的某项数据是高是低。 */
const statLine = { metric, memberId: id, line };
/** 几名选手里谁的某项数据最高。 */
const statTop = {
  metric,
  memberIds: t.Array(id, { minItems: 2, maxItems: LIMITS.predictionOptions, uniqueItems: true }),
};

/**
 * 赛事通行证里的一个阶段：挑出最后排进前 cut 名的，瑞士轮还能另外挑全胜与全败的。
 * 挑出线的个数是 cut 减去 perfect；一共猜对 pass 个，这个阶段就算过。
 */
const pickemStage = {
  stageId,
  cut: integer(1, LIMITS.entrants),
  perfect: integer(0, LIMITS.entrants),
  winless: integer(0, LIMITS.entrants),
  pass: integer(1, LIMITS.entrants),
};
/** 主办方对赛事通行证的整份设置。 */
export const CEETournamentPickemSchema = t.Object(
  {
    /** 猜过几个阶段升到银币、金币、钻石币，逐级增加；阶段少的可以只设前几级。 */
    tiers: t.Array(integer(1, LIMITS.stages), {
      minItems: 1,
      maxItems: CEE_TOURNAMENT_PURSE.upgrades.length,
    }),
    stages: t.Array(t.Object(pickemStage, strict), { minItems: 1, maxItems: LIMITS.stages }),
  },
  strict
);
export type CEETournamentPickem = Static<typeof CEETournamentPickemSchema>;
export type CEETournamentPickemStage = CEETournamentPickem["stages"][number];

/** Bakabet 的各种预测：按彩池算倍率。 */
const CEETournamentBetSpecSchema = t.Union([
  /** 一个阶段的头名；选最后一个阶段就是猜冠军。 */
  t.Object({ kind: t.Literal("champion"), stageId }, strict),
  t.Object({ kind: t.Literal("winner"), matchId: id }, strict),
  /** 比分，只用于两方对决：多局的猜局分；一局定胜负的猜分差，达到 margin 算大胜，进了加时另算一种。 */
  t.Object(
    { kind: t.Literal("score"), matchId: id, margin: integer(1, LIMITS.matchPoint) },
    strict
  ),
  /** 混战里这一方能不能进前 top 名。 */
  t.Object(
    { kind: t.Literal("place"), matchId: id, entrantId: id, top: integer(1, LIMITS.entrants) },
    strict
  ),
  /** 这一场一共打几题。 */
  t.Object({ kind: t.Literal("questions"), matchId: id, line }, strict),
  /** 这一场的选手数据。 */
  t.Object({ kind: t.Literal("statLine"), matchId: id, ...statLine }, strict),
  t.Object({ kind: t.Literal("statTop"), matchId: id, ...statTop }, strict),
  /** 整个赛事的选手数据。 */
  t.Object({ kind: t.Literal("totalLine"), ...statLine }, strict),
  t.Object({ kind: t.Literal("totalTop"), ...statTop }, strict),
  /** 自定义：系统算不出结果，到 closeAt 截止，由主办方公布。 */
  t.Object(
    {
      kind: t.Literal("custom"),
      /** 旧题未填写时仍为单选。判断题用两个互斥的选项，多选题按整组判定。 */
      selection: t.Optional(
        t.Union([t.Literal("single"), t.Literal("multiple"), t.Literal("boolean")])
      ),
      title: text(LIMITS.predictionTitleLength),
      options: t.Array(text(LIMITS.predictionOptionLength), {
        minItems: 2,
        maxItems: LIMITS.predictionOptions,
      }),
      closeAt: CEETournamentTimestampSchema,
    },
    strict
  ),
]);
export type CEETournamentBetSpec = Static<typeof CEETournamentBetSpecSchema>;
export const CEETournamentPredictionSpecSchema = t.Union([
  t.Object({ kind: t.Literal("pickem"), ...pickemStage }, strict),
  CEETournamentBetSpecSchema,
]);
export type CEETournamentPredictionSpec = Static<typeof CEETournamentPredictionSpecSchema>;

/**
 * 选项的写法。胜负、头名与谁最高直接用参赛方或成员编号；比分见下；自定义是选项的序号；
 * 其余只有高低两边：place 的 over 就是「能进」。
 */
const option = text(64);
export const CEETournamentBetChoiceSchema = t.Union([
  option,
  t.Array(option, { minItems: 1, maxItems: LIMITS.predictionOptions, uniqueItems: true }),
]);
export type CEETournamentBetChoice = Static<typeof CEETournamentBetChoiceSchema>;
/** 一局定胜负时的五种比分，前两种是第一方赢。多局的写成 `2-1` 这样的局分。 */
export const CEE_TOURNAMENT_MARGINS = ["wide1", "narrow1", "overtime", "narrow2", "wide2"] as const;
export type CEETournamentMargin = (typeof CEE_TOURNAMENT_MARGINS)[number];

const picks = t.Array(id, { maxItems: LIMITS.entrants, uniqueItems: true });
export const CEETournamentPicksSchema = t.Object(
  { advance: picks, perfect: picks, winless: picks },
  strict
);
export type CEETournamentPicks = Static<typeof CEETournamentPicksSchema>;

const prediction = { tournamentId: id, predictionId: id };
export const CEETournamentPredictionPayloadSchemas = {
  /** 换上赛事通行证的整份设置；null 是关掉。 */
  "cee.tournament.pickem": t.Object(
    {
      tournamentId: id,
      revision: integer(0, Number.MAX_SAFE_INTEGER),
      pickem: nullable(CEETournamentPickemSchema),
    },
    strict
  ),
  /** 一次可以开好几项，要么全部开出来要么都不开。 */
  "cee.tournament.predictionCreate": t.Object(
    {
      tournamentId: id,
      specs: t.Array(CEETournamentBetSpecSchema, {
        minItems: 1,
        maxItems: LIMITS.predictionsPerCommand,
      }),
    },
    strict
  ),
  /** 提前截止；截止了的不能再打开。 */
  "cee.tournament.predictionClose": t.Object(prediction, strict),
  /** 公布自定义预测的结果；winners 为空即作废，押的全部退回；answer 为 null 是撤回公布。 */
  "cee.tournament.predictionAnswer": t.Object(
    {
      ...prediction,
      answer: nullable(
        t.Object(
          {
            winners: t.Array(option, { maxItems: LIMITS.predictionOptions, uniqueItems: true }),
            note: nullable(text(LIMITS.noteLength)),
          },
          strict
        )
      ),
    },
    strict
  ),
  /** 删掉一项还没有结果的预测，押的全部退回。 */
  "cee.tournament.predictionRemove": t.Object(prediction, strict),
  /** 多选传一组选项，其余传一个。每题只能押一注，重复提交相同选择就是加注。 */
  "cee.tournament.bet": t.Object(
    {
      ...prediction,
      option: CEETournamentBetChoiceSchema,
      stake: integer(CEE_TOURNAMENT_PURSE.minStake, LIMITS.stake),
    },
    strict
  ),
  /** 保存赛事通行证里一个阶段的选择；截止前随便改，没挑满也能先存。 */
  "cee.tournament.pick": t.Object({ ...prediction, picks: CEETournamentPicksSchema }, strict),
  /** 赛事进行中，每天捡一次钱。 */
  "cee.tournament.claim": t.Object({ tournamentId: id }, strict),
} as const;

// ---------- 视图 ----------

/**
 * waiting：候选还没定下来，暂时不能押；open：可以押；closed：截止了，等结果；
 * settled：有结果了；void：作废，押的全部退回。
 */
export type CEETournamentPredictionStatus = "waiting" | "open" | "closed" | "settled" | "void";
export interface CEETournamentPredictionView {
  id: string;
  spec: CEETournamentPredictionSpec;
  createdAt: number;
  status: CEETournamentPredictionStatus;
  /** 截止时刻。还没截止的是预计时刻，按最早一场相关对局的开始时间算；对局还没安排为 null。 */
  closesAt: number | null;
  /**
   * 能选的各项。pool 是押在这一项上的总额，含底池，用全部之和除以它就是此刻的倍率；
   * 赛事通行证列的是候选的各方，pool 恒为 0，backers 是几个人挑了它出线或全胜。
   */
  options: Array<{ id: string; pool: number; backers: number }>;
  /** 仅多选题有。单项只统计选择人数，金额和倍率按整组算。 */
  combinations?: CEETournamentCombinationPool;
  /** 几个人参加了。 */
  backers: number;
  /** 押对的选项；赛事通行证是出线的各方。还没有结果为空。 */
  winners: string[];
  /** 赛事通行证里全胜与全败的各方。 */
  perfect: string[];
  winless: string[];
  /** 作废的原因、这一场改判过，或主办方公布结果时写的说明。 */
  note: string | null;
  /** 对局删了、赛制改了这类依据没了而作废的：赛事页上已经找不到它，靠这里的名字显示；其余为 null。 */
  cancelled: { place: string; names: Array<{ id: string; name: string }> } | null;
}
/** 财富榜的一行，只有昵称，不带账号。 */
export interface CEETournamentPurseRank {
  name: string;
  /** 身家一样的名次也一样。 */
  rank: number;
  /** 余额加上还没有结果的下注。 */
  worth: number;
  /** 有结果的下注里猜中了几项。 */
  won: number;
  settled: number;
  /** 手里的硬币；没参加赛事通行证为 null。 */
  coin: CEETournamentCoin | null;
}
/** 「立刻捡钱」页：大家看到的都一样。 */
export interface CEETournamentPredictionsView {
  tournamentId: string;
  /** 照着赛事第几号修订算的；这一页比赛事页晚到一点，改赛事通行证时要带上这一号。 */
  revision: number;
  /** 赛事通行证的升级线，照主办方填的给；没开为 null。各阶段在 predictions 里。 */
  coin: { tiers: number[] } | null;
  predictions: CEETournamentPredictionView[];
  /** 财富榜的前若干名。 */
  board: CEETournamentPurseRank[];
  /** 斩杀线：每天只捡钱、一注不押会有多少。身家比它少的就是被斩杀了。 */
  killLine: number;
  /** 一共几个人参加。 */
  gamblers: number;
}
/** 本人的钱包；没登录为 null。 */
export interface CEETournamentWalletView {
  tournamentId: string;
  balance: number;
  /** 押出去还没有结果的。 */
  staked: number;
  /** 今天还能捡一次钱；开赛之前、结束之后都捡不了。 */
  claimable: boolean;
  /** 财富榜上第几名、写的是什么名字；还没参加为 null。 */
  rank: number | null;
  name: string | null;
  /** payout 是派回多少：没中为 0，退回等于本金，还没有结果为 null。 */
  bets: Array<{
    predictionId: string;
    option: CEETournamentBetChoice;
    stake: number;
    payout: number | null;
  }>;
  /** 手里的硬币；没参加赛事通行证为 null。 */
  coin: CEETournamentCoin | null;
  /** right 是猜对了几个，还没有结果为 null；猜得够多，这个阶段就算过。 */
  picks: Array<{
    predictionId: string;
    picks: CEETournamentPicks;
    right: number | null;
    passed: boolean;
  }>;
  /** 有限制的预测只能选列出的这些，空的就是不能参加；没有限制的不列。 */
  limits: Record<string, string[]>;
}
