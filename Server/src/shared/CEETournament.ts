// ==================== 赛事共享契约 ====================
// 事件与命令只在这里定义一份。规则、赛制推算、评奖、往届记录、视图与纯值分别在 ./CEETournamentRules、
// ./CEETournamentPlan、./CEETournamentStars、./CEETournamentChronicle、./CEETournamentViews 与 ./CEETournamentValues；
// 对 ./CEE 一律 import type，避免共享层内部成环。
import { Type as t, type Static } from "@sinclair/typebox";
import { QQ_NUMBER_PATTERN } from "./Account";
import type {
  CEECharacterMatch,
  CEECharacterSummary,
  CEEDirectoryResult,
  CEESubjectSummary,
} from "./CEE";
import {
  CEETournamentCrewSchema,
  CEETournamentGrantSchema,
  CEETournamentGroupsSchema,
  CEETournamentIdSchema,
  CEETournamentInfoSchema,
  CEETournamentLiveDrawSchema,
  CEETournamentMatchDraftSchema,
  CEETournamentMatchRulesSchema,
  CEETournamentPracticeSetupSchema,
  type CEETournamentPracticeSetup,
  CEETournamentQuestionNumberSchema,
  CEETournamentRankingSchema,
  CEETournamentRosterEntrySchema,
  CEETournamentRoundKeySchema,
  CEETournamentRulingSchema,
  CEETournamentStaffSchema,
  CEETournamentStageIdSchema,
  CEETournamentStageSchema,
  CEETournamentStarRulesSchema,
  CEETournamentTimestampSchema,
  tournamentStrict as strict,
} from "./CEETournamentRules";
import { CEETournamentPredictionPayloadSchemas } from "./CEETournamentPredictions";
import type { CEETournamentPackedStats } from "./CEETournamentStats";
import { CEE_TOURNAMENT_ID, CEE_TOURNAMENT_LIMITS as LIMITS } from "./CEETournamentValues";
import type {
  CEETournamentArchivePage,
  CEETournamentInviteOffer,
  CEETournamentMatchLog,
  CEETournamentQuestionLog,
} from "./CEETournamentViews";

export * from "./CEETournamentChronicle";
export * from "./CEETournamentPlan";
export * from "./CEETournamentPredictions";
export * from "./CEETournamentRules";
export * from "./CEETournamentStars";
export * from "./CEETournamentStats";
export * from "./CEETournamentValues";
export * from "./CEETournamentViews";

/** 打开大厅、赛事页、对局页时先推一份全量再回包，之后随变化以差量更新；关闭或失去权限时推 null。 */
export const CEE_TOURNAMENT_LOBBY_EVENT = "cee.tournament.lobby";
export const CEE_TOURNAMENT_STATE_EVENT = "cee.tournament.state";
/** 与赛事页同开同关，先于它推送。 */
export const CEE_TOURNAMENT_SELF_EVENT = "cee.tournament.self";
export const CEE_TOURNAMENT_MATCH_EVENT = "cee.tournament.match";
/** 「数据」与「立刻捡钱」只推给正开着那一页的人；钱包只推给本人。关掉那一页时推 null。 */
export const CEE_TOURNAMENT_STATS_EVENT = "cee.tournament.stats";
export const CEE_TOURNAMENT_PREDICTIONS_EVENT = "cee.tournament.predictions";
export const CEE_TOURNAMENT_WALLET_EVENT = "cee.tournament.wallet";

const integer = (minimum: number, maximum: number) => t.Integer({ minimum, maximum });
const text = (maxLength: number) => t.String({ minLength: 1, maxLength });
const nullable = <T extends Parameters<typeof t.Union>[0][number]>(schema: T) =>
  t.Union([schema, t.Null()]);

const id = CEETournamentIdSchema;
const empty = t.Object({}, strict);
const revision = integer(0, Number.MAX_SAFE_INTEGER);
const label = text(LIMITS.labelLength);
const note = text(LIMITS.noteLength);
const teamName = text(LIMITS.teamNameLength);
const inviteCode = t.String({
  pattern: `^[${CEE_TOURNAMENT_ID.alphabet}]{${CEE_TOURNAMENT_ID.inviteLength}}$`,
});
const catalogId = integer(1, 2147483647);
const keyword = t.Object({ keyword: text(80) }, strict);
const tournament = { tournamentId: id };
const match = { tournamentId: id, matchId: id };
const practiceSources = [
  t.Object({ nodeId: id, title: CEETournamentMatchDraftSchema.properties.title }, strict),
  t.Object({ matchId: id }, strict),
] as const;
const round = {
  tournamentId: id,
  stageId: CEETournamentStageIdSchema,
  round: CEETournamentRoundKeySchema,
};
/**
 * 站点管理员强行改动已经定下的赛程。没带时先以 `FORCE_REQUIRED` 拒绝，`details` 是会跟着作废的
 * `CEETournamentLoss`；看过之后带上它重发才真的改。赛事管理员带了也不起作用。
 */
const override = t.Optional(t.Boolean());

export const CEETournamentPayloadSchemas = {
  /** 订阅大厅；同一条连接同时只在大厅、赛事页、对局页里各占一处。 */
  "cee.tournament.lobbyOpen": empty,
  "cee.tournament.lobbyClose": empty,
  /** 翻看已完成的赛事，从最近结束的往前。 */
  "cee.tournament.archive": t.Object(
    {
      official: t.Boolean(),
      before: nullable(t.Object({ endAt: CEETournamentTimestampSchema, id }, strict)),
    },
    strict
  ),
  "cee.tournament.create": t.Object({ info: CEETournamentInfoSchema }, strict),
  /** 创建者删除整个赛事；已经有对局开打的只能由站点管理员在后台删。 */
  "cee.tournament.remove": t.Object(tournament, strict),
  /** 读取并订阅一个赛事；同一条连接同时只看一个。 */
  "cee.tournament.open": t.Object(tournament, strict),
  "cee.tournament.close": empty,
  /** 打开正看着的赛事里的「数据」或「立刻捡钱」；null 为关上。关掉或换赛事时自动关上。 */
  "cee.tournament.panel": t.Object(
    { panel: nullable(t.Union([t.Literal("stats"), t.Literal("predictions")])) },
    strict
  ),

  "cee.tournament.apply": t.Object({ ...tournament, label, teamWish: nullable(teamName) }, strict),
  /** 凭一次性邀请码进名单，不用再审。 */
  "cee.tournament.join": t.Object({ ...tournament, code: inviteCode, label }, strict),
  /** 打开带邀请码的链接时先问一次：这个码还能不能用、给什么位置。查询不消耗它。 */
  "cee.tournament.inviteCheck": t.Object({ ...tournament, code: inviteCode }, strict),
  /** 撤回还没定下名单的报名。 */
  "cee.tournament.withdraw": t.Object(tournament, strict),
  /** 直接把人填进名单；同一个 QQ 号已经在名单里的更新名字与队伍，身份只加不减。 */
  "cee.tournament.rosterAdd": t.Object(
    {
      ...tournament,
      entries: t.Array(CEETournamentRosterEntrySchema, {
        minItems: 1,
        maxItems: LIMITS.rosterPerCommand,
      }),
    },
    strict
  ),
  /** 审核、改名、分队与安排身份是同一件事：把这个人改成给定的样子。 */
  "cee.tournament.member": t.Object(
    {
      ...tournament,
      memberId: id,
      /** 填错了号或换了账号时改绑；null 为不变。已经上过场的不能换人。 */
      qqNumber: nullable(t.String({ pattern: QQ_NUMBER_PATTERN.source })),
      label,
      staff: CEETournamentStaffSchema,
      player: t.Union([t.Literal("none"), t.Literal("approved"), t.Literal("rejected")]),
      teamId: nullable(id),
    },
    strict
  ),
  "cee.tournament.memberRemove": t.Object({ ...tournament, memberId: id }, strict),
  /** 只替这一场。可直接指定站内账号，不要求先报名；null 撤销本席的安排。 */
  "cee.tournament.substitute": t.Object(
    {
      ...match,
      originalId: id,
      /** 仅本次换人。保留时，涉及本席的单场个人预测和已有下注由新出场者承接。 */
      keepPredictions: t.Optional(t.Boolean()),
      replacement: nullable(
        t.Union([
          t.Object({ memberId: id }, strict),
          t.Object(
            { qqNumber: t.String({ pattern: QQ_NUMBER_PATTERN.source }), label: t.Optional(label) },
            strict
          ),
        ])
      ),
    },
    strict
  ),
  "cee.tournament.inviteCreate": t.Object(
    {
      ...tournament,
      count: integer(1, LIMITS.invitesPerCommand),
      grant: CEETournamentGrantSchema,
    },
    strict
  ),
  /** 撤销没用过的邀请码。 */
  "cee.tournament.inviteRevoke": t.Object(
    {
      ...tournament,
      codes: t.Array(inviteCode, { minItems: 1, maxItems: LIMITS.invites, uniqueItems: true }),
    },
    strict
  ),

  "cee.tournament.info": t.Object(
    { ...tournament, revision, info: CEETournamentInfoSchema },
    strict
  ),
  "cee.tournament.rules": t.Object(
    { ...tournament, revision, rules: CEETournamentMatchRulesSchema },
    strict
  ),
  /** MVP 与 EVP 各怎么评、颁给谁；赛事结束才公布，可以提前挑好。 */
  "cee.tournament.stars": t.Object(
    { ...tournament, revision, stars: CEETournamentStarRulesSchema },
    strict
  ),
  /** 队伍表：带编号的是改名，没带的是新增，漏掉的是删除。 */
  "cee.tournament.teams": t.Object(
    {
      ...tournament,
      revision,
      teams: t.Array(t.Object({ id: nullable(id), name: teamName }, strict), {
        maxItems: LIMITS.teams,
      }),
    },
    strict
  ),
  /** 整张赛制图。锁定之后只能改名字、规则与还没用上的种子名单。 */
  "cee.tournament.stages": t.Object(
    {
      ...tournament,
      revision,
      stages: t.Array(CEETournamentStageSchema, { maxItems: LIMITS.stages }),
      force: override,
    },
    strict
  ),
  /** 锁定或解锁整个赛制：锁定之后才能抽签、排对阵与安排赛程里的对局。 */
  "cee.tournament.lock": t.Object({ ...tournament, revision, locked: t.Boolean() }, strict),

  /** 约定、改约或取消（null）一轮直播抽签；已经开始抽的不能再动。 */
  "cee.tournament.drawPlan": t.Object(
    { ...round, live: nullable(CEETournamentLiveDrawSchema) },
    strict
  ),
  /** 不直播，抽好直接公布。 */
  "cee.tournament.drawNow": t.Object(round, strict),
  /** 揭晓下一签；第一次揭晓时开始抽。`revealed` 是此刻看到的已揭晓数，免得连点跳签。 */
  "cee.tournament.drawReveal": t.Object(
    { ...round, revealed: integer(0, LIMITS.entrants) },
    strict
  ),
  /** 主办方亲手排一轮对阵，各场（或各组）坐谁按次序写全；null 为收回。 */
  "cee.tournament.drawPlace": t.Object(
    { ...round, groups: nullable(CEETournamentGroupsSchema) },
    strict
  ),
  /** 站点管理员作废一轮抽签或对阵，后面按它排的随之作废。 */
  "cee.tournament.drawVoid": t.Object({ ...round, force: override }, strict),

  /** 一次安排一场或一整轮，要么全部成功要么都不生效。 */
  "cee.tournament.matchCreate": t.Object(
    {
      ...tournament,
      matches: t.Array(
        t.Object({ match: CEETournamentMatchDraftSchema, crew: CEETournamentCrewSchema }, strict),
        { minItems: 1, maxItems: LIMITS.matchesPerCommand }
      ),
    },
    strict
  ),
  "cee.tournament.matchUpdate": t.Object(
    { ...match, match: CEETournamentMatchDraftSchema },
    strict
  ),
  /** 换裁判与导播，打到一半也可以。 */
  "cee.tournament.matchCrew": t.Object({ ...match, crew: CEETournamentCrewSchema }, strict),
  /** 删除还没开题的对局，并让出赛程场次；站点管理员连开打过的也能删。 */
  "cee.tournament.matchRemove": t.Object({ ...match, force: override }, strict),
  /** 管理员裁定或改判赛果，要写全各方的名次。后面的对局安排前可以改判。 */
  "cee.tournament.matchAward": t.Object(
    { ...match, ranking: CEETournamentRankingSchema, note, force: override },
    strict
  ),
  "cee.tournament.matchExtend": t.Object({ ...match, endAt: CEETournamentTimestampSchema }, strict),

  /** 读取有效数值供自主设置逐项复制，已开打的对局使用开局快照。 */
  "cee.tournament.practiceTemplate": t.Object(
    {
      ...tournament,
      source: t.Union([
        ...practiceSources,
        t.Object({ stageId: CEETournamentStageIdSchema }, strict),
      ]),
    },
    strict
  ),
  /** 只建房，凭回执里的对局编号用 matchOpen 进入。 */
  "cee.tournament.practiceCreate": t.Object(
    {
      ...tournament,
      source: t.Union([
        ...practiceSources,
        t.Object({ custom: CEETournamentPracticeSetupSchema }, strict),
      ]),
    },
    strict
  ),
  /** 关房与从头再来立即生效，不走合议。 */
  "cee.tournament.practiceClose": t.Object(match, strict),
  "cee.tournament.practiceRestart": t.Object(match, strict),
  /** 双重身份在这间练习房选择只当导播，或恢复执裁。 */
  "cee.tournament.practiceRole": t.Object(
    { matchId: id, role: t.Union([t.Literal("referee"), t.Literal("director")]) },
    strict
  ),
  /** 只改正打开的练习房。自己坐下、离席；管理者可以腾空任意席位（含模拟选手）、放入模拟选手。 */
  "cee.tournament.practiceSeat": t.Object(
    {
      matchId: id,
      seatId: id,
      action: t.Union([t.Literal("sit"), t.Literal("leave"), t.Literal("clear"), t.Literal("bot")]),
    },
    strict
  ),

  /** 进入一场对局并订阅；以下命令都作用在这条连接当前进入的对局上。 */
  "cee.tournament.matchOpen": t.Object(match, strict),
  "cee.tournament.matchClose": empty,
  /** 正式对局里有双重资格的管理员仅切换当前页面的身份。 */
  "cee.tournament.matchRole": t.Object(
    { matchId: id, role: t.Union([t.Literal("referee"), t.Literal("director")]) },
    strict
  ),
  /** 带上撰写时的频道和本次入座编号，不能把旧队聊发到全场或换座后的另一队。 */
  "cee.tournament.chat": t.Object(
    {
      matchId: id,
      seatSessionId: t.Optional(id),
      channel: t.Union([t.Literal("team"), t.Literal("all")]),
      text: text(LIMITS.chatLength),
    },
    strict
  ),
  /** 打完的一场里各选手的数据；正在打的随对局推送。 */
  "cee.tournament.matchStats": t.Object(match, strict),
  /** 打完的对局才有回放；先取有哪些题，再按题号取经过。 */
  "cee.tournament.matchLog": t.Object(match, strict),
  "cee.tournament.matchQuestion": t.Object({ ...match, number: t.Integer({ minimum: 1 }) }, strict),
  /** 裁判裁决：在场裁判只有一位时立即生效，否则成为合议，等其余几位都同意。 */
  "cee.tournament.ruling": t.Object({ ruling: CEETournamentRulingSchema }, strict),
  /** 对合议表态；反对即作废。 */
  "cee.tournament.motionVote": t.Object({ motionId: id, approve: t.Boolean() }, strict),
  "cee.tournament.motionWithdraw": t.Object({ motionId: id }, strict),
  "cee.tournament.guess": t.Object(
    { number: CEETournamentQuestionNumberSchema, characterId: catalogId },
    strict
  ),
  /** 导播开关 X 光。只有本场当值裁判和导播的页面能提前取得答案。 */
  "cee.tournament.xray": t.Object({ on: t.Boolean() }, strict),

  "cee.tournament.characterSearch": keyword,
  "cee.tournament.subjectSearch": keyword,
  "cee.tournament.subjectCharacters": t.Object({ subjectId: catalogId }, strict),
  /** 题目范围里追加的作品只存编号，名字另查。 */
  "cee.tournament.subjectLookup": t.Object(
    { subjectIds: t.Array(catalogId, { maxItems: 500 }) },
    strict
  ),
  /** 按目录出题只抽已经同步过的作品，主办方存规则前先同步。 */
  "cee.tournament.directoryImport": t.Object({ indexId: catalogId }, strict),
  "cee.tournament.characterImage": t.Object(
    {
      characterId: catalogId,
      size: t.Optional(t.Union([t.Literal("grid"), t.Literal("large")])),
    },
    strict
  ),
  ...CEETournamentPredictionPayloadSchemas,
} as const;
export type CEETournamentCommand = keyof typeof CEETournamentPayloadSchemas;
export type CEETournamentPayload<T extends CEETournamentCommand> = Static<
  (typeof CEETournamentPayloadSchemas)[T]
>;

/** 有返回内容的命令；其余回空对象，状态一律走推送。 */
interface CEETournamentResponses {
  "cee.tournament.archive": CEETournamentArchivePage;
  "cee.tournament.create": { tournamentId: string };
  "cee.tournament.inviteCheck": CEETournamentInviteOffer;
  "cee.tournament.inviteCreate": { codes: string[] };
  "cee.tournament.matchCreate": { matchIds: string[] };
  "cee.tournament.practiceCreate": { matchId: string };
  "cee.tournament.practiceTemplate": { setup: CEETournamentPracticeSetup };
  /** 立即执行了，还是要等其他裁判同意。 */
  "cee.tournament.ruling": { pending: boolean };
  /** 一题都没结算过为 null。 */
  "cee.tournament.matchStats": { stats: CEETournamentPackedStats | null };
  "cee.tournament.matchLog": CEETournamentMatchLog;
  "cee.tournament.matchQuestion": CEETournamentQuestionLog;
  "cee.tournament.characterSearch": { results: CEECharacterMatch[] };
  "cee.tournament.subjectCharacters": { results: CEECharacterSummary[] };
  "cee.tournament.subjectSearch": { results: CEESubjectSummary[] };
  "cee.tournament.subjectLookup": { results: CEESubjectSummary[] };
  "cee.tournament.directoryImport": CEEDirectoryResult;
  "cee.tournament.characterImage": { imageUrl?: string };
}
export type CEETournamentResponse<T extends CEETournamentCommand> =
  T extends keyof CEETournamentResponses ? CEETournamentResponses[T] : Record<string, never>;
