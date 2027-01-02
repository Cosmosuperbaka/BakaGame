// ==================== 赛事规则与赛制契约 ====================
// 主办方能填的一切：赛事信息、对局规则、赛制图、人员与对局安排。入口校验、落盘解码与客户端表单共用。
import { Type as t, type Static } from "@sinclair/typebox";
import { QQ_NUMBER_PATTERN } from "./Account";
import { CEESettingsSchema } from "./CEESettings";
import {
  CEE_TOURNAMENT_CLUES,
  CEE_TOURNAMENT_LIMITS as LIMITS,
  CEE_TOURNAMENT_REGISTRATION_MODES,
  CEE_TOURNAMENT_STAFF,
  CEE_TOURNAMENT_STAR_LIMITS,
  CEE_TOURNAMENT_VISIBILITIES,
} from "./CEETournamentValues";

export const tournamentStrict = { additionalProperties: false } as const;
const strict = tournamentStrict;
const integer = (minimum: number, maximum: number) => t.Integer({ minimum, maximum });
const text = (maxLength: number) => t.String({ minLength: 1, maxLength });
const nullable = <T extends Parameters<typeof t.Union>[0][number]>(schema: T) =>
  t.Union([schema, t.Null()]);

/** 赛事、队伍、成员与对局的编号都由服务端生成；这里只挡形状明显不对的。 */
export const CEETournamentIdSchema = t.String({ pattern: "^[\\w-]{1,64}$" });
const id = CEETournamentIdSchema;
/** 阶段编号由编辑器起，场次编号以它开头。 */
export const CEETournamentStageIdSchema = t.String({ pattern: "^[a-z][a-z0-9]{0,7}$" });
export const CEETournamentTimestampSchema = integer(0, LIMITS.latestAt);
const timestamp = CEETournamentTimestampSchema;

// ---------- 对局规则 ----------

const CEETournamentWinSchema = t.Union([
  /** 赛点制：先到 target 分的一方到达赛点；clinch 为真时到了赛点还要再猜中一题才算赢。 */
  t.Object(
    { mode: t.Literal("matchPoint"), target: integer(1, LIMITS.matchPoint), clinch: t.Boolean() },
    strict
  ),
  /** 总计时：只累计答题中的时间，到点后打完手上这一题，分高者胜。 */
  t.Object({ mode: t.Literal("clock"), minutes: integer(1, LIMITS.clockMinutes) }, strict),
  /** 固定题数：打满 count 题，分高者胜。 */
  t.Object({ mode: t.Literal("questions"), count: integer(1, LIMITS.questions) }, strict),
]);
export type CEETournamentWin = Static<typeof CEETournamentWinSchema>;

const CEETournamentScoringSchema = t.Object(
  {
    /** 每题每方只取最好的一次命中，猜中答案与猜到同系列不叠加；前者的分不能低于后者，由领域层另查。 */
    franchisePoints: integer(0, LIMITS.points),
    exactPoints: integer(1, LIMITS.points),
    win: CEETournamentWinSchema,
    /**
     * 两方打平时怎么加时。race：先猜中 target 题且领先者胜；mr3：只有一方猜中才算一回合，
     * 先赢四回合者胜，三比三重开一段。混战里名次线上打平的几方一题一题加赛，不看这一项。
     */
    overtime: t.Union([
      t.Object({ mode: t.Literal("race"), target: integer(1, LIMITS.overtimeTarget) }, strict),
      t.Object({ mode: t.Literal("mr3") }, strict),
    ]),
    /** 作品 BP 各方独立。null 为关闭；every 为 1 时仅当题锁定，其余按结算题数清空跨题锁。 */
    bans: nullable(
      t.Object(
        {
          every: nullable(integer(1, LIMITS.resetBansEvery)),
          onOvertime: t.Boolean(),
          betweenGames: t.Boolean(),
        },
        strict
      )
    ),
  },
  strict
);
export type CEETournamentScoring = Static<typeof CEETournamentScoringSchema>;

const CEETournamentFlowSchema = t.Object(
  {
    pauseOnDisconnect: t.Boolean(),
    /** 各方都有人在场时自动开下一题，不必等裁判逐题点。 */
    autoStart: t.Boolean(),
    /** 观众什么时候看到作答：live 随猜随看；settled 等本题结束，防止有人在场外给选手报点。 */
    spectate: t.Union([t.Literal("live"), t.Literal("settled")]),
    /** 仅用于兼容旧客户端与严格校验的赛事存档。两个旧值都在本题结束后公开答案。 */
    reveal: t.Union([t.Literal("settled"), t.Literal("director")]),
  },
  strict
);
export type CEETournamentFlow = Static<typeof CEETournamentFlowSchema>;

/** 只限制系统抽取的答案。整段缺省时继承上层，端点为 null 时该方向不限。 */
const popularityBound = nullable(integer(0, Number.MAX_SAFE_INTEGER));
const CEETournamentAnswerPopularitySchema = t.Object(
  { min: popularityBound, max: popularityBound },
  strict
);
export type CEETournamentAnswerPopularity = Static<typeof CEETournamentAnswerPopularitySchema>;

const sections = {
  scoring: CEETournamentScoringSchema,
  answerPopularity: t.Optional(CEETournamentAnswerPopularitySchema),
  clues: t.Array(t.Union(CEE_TOURNAMENT_CLUES.map((clue) => t.Literal(clue))), {
    uniqueItems: true,
  }),
  /**
   * 题目范围、次数、限时与出题方式沿用房间设置：random 是系统抽题，manual 是裁判每题亲自选角色。
   * 提示与各类房间开关在赛事里不生效，由服务端固定。
   */
  settings: CEESettingsSchema,
  flow: CEETournamentFlowSchema,
};
export const CEETournamentMatchRulesSchema = t.Object(sections, strict);
export type CEETournamentMatchRules = Static<typeof CEETournamentMatchRulesSchema>;
/** 阶段或单场的规则覆盖：以段为单位，没写的段沿用上一级（单场 → 阶段 → 赛事）。 */
export const CEETournamentRuleOverridesSchema = t.Object(
  {
    scoring: t.Optional(sections.scoring),
    answerPopularity: sections.answerPopularity,
    clues: t.Optional(sections.clues),
    settings: t.Optional(sections.settings),
    flow: t.Optional(sections.flow),
  },
  strict
);
export type CEETournamentRuleOverrides = Static<typeof CEETournamentRuleOverridesSchema>;

// ---------- 赛制图 ----------

export const CEETournamentBestOfSchema = t.Union([
  t.Literal(1),
  t.Literal(3),
  t.Literal(5),
  t.Literal(7),
]);
const bestOf = CEETournamentBestOfSchema;
export type CEETournamentBestOf = Static<typeof bestOf>;
/** 每场几方。混战默认一局，只有淘汰赛凑成两方的场次沿用阶段的普通局数。 */
const size = integer(2, LIMITS.entrants);
const place = integer(1, LIMITS.entrants);
const wins = integer(1, LIMITS.swissWins);

const CEETournamentFormatSchema = t.Union([
  /** 单败：每场留下前 keep 名，其余淘汰；打到剩 until 方为止，1 即决出冠军。种子不足时高种子轮空。 */
  t.Object(
    {
      kind: t.Literal("single"),
      size,
      keep: place,
      until: place,
      bestOf,
      finalBestOf: bestOf,
      thirdPlace: t.Boolean(),
    },
    strict
  ),
  /** 双败：没留下的先掉进败者组，再输才淘汰。resetFinal：败者组冠军赢下总决赛后再打一场定冠军。 */
  t.Object(
    {
      kind: t.Literal("double"),
      size,
      keep: place,
      until: place,
      bestOf,
      finalBestOf: bestOf,
      resetFinal: t.Boolean(),
    },
    strict
  ),
  /**
   * 瑞士轮：同战绩的互相对阵，前 up 名记一胜、后 down 名记一负，先到 wins 胜晋级、先到 losses 负淘汰；
   * deciderBestOf 用在一对一赛制里定去留的对局。混战里名次居中的胜负都不变，所以轮数到顶后按战绩排名。
   */
  t.Object(
    {
      kind: t.Literal("swiss"),
      size,
      up: place,
      down: place,
      wins,
      losses: wins,
      bestOf,
      deciderBestOf: bestOf,
    },
    strict
  ),
  /** 循环积分：一对一是两两交手 legs 遍，混战是打 legs 轮、每轮人人各打一场；points 是各名次的得分。 */
  t.Object(
    {
      kind: t.Literal("league"),
      size,
      legs: integer(1, LIMITS.leagueLegs),
      bestOf,
      points: t.Array(integer(0, LIMITS.points), { minItems: 2, maxItems: LIMITS.entrants }),
    },
    strict
  ),
  /** 只分组、不比赛：各组依次占一段名次，后面的小组阶段各取一段。 */
  t.Object({ kind: t.Literal("split"), groups: integer(2, LIMITS.splitGroups) }, strict),
]);
export type CEETournamentFormat = Static<typeof CEETournamentFormatSchema>;
export type CEETournamentFormatKind = CEETournamentFormat["kind"];

const entrantIds = t.Array(id, { maxItems: LIMITS.entrants, uniqueItems: true });
/** 从这条来源进来的各方，在本阶段每一局开局先有这么多分；没有这一项就从零开始。 */
const headStart = t.Optional(integer(1, LIMITS.points));
const CEETournamentEntrySchema = t.Union([
  /** 主办方直接排的种子，次序即种子次序；count 是计划人数，没填满的位置待定，填满才能开打。 */
  t.Object({ kind: t.Literal("seeds"), count: place, entrantIds, headStart }, strict),
  /** 取另一阶段的这些名次，次序即本阶段的先后。 */
  t.Object(
    {
      kind: t.Literal("ranks"),
      stageId: CEETournamentStageIdSchema,
      ranks: t.Array(place, { minItems: 1, maxItems: LIMITS.entrants, uniqueItems: true }),
      headStart,
    },
    strict
  ),
]);
export type CEETournamentEntry = Static<typeof CEETournamentEntrySchema>;

/** 参赛单位：队伍，或选手自己。同一个赛事里的不同阶段可以不一样。 */
export const CEETournamentUnitSchema = t.Union([t.Literal("team"), t.Literal("solo")]);
export type CEETournamentUnit = Static<typeof CEETournamentUnitSchema>;

/**
 * 赛制图的一个阶段。连线就是 entries 里的名次来源，因此阶段既能首尾相接，也能并列；
 * 先排 seeds 的种子，再把各名次来源按位置交错（A 组第一、B 组第一、A 组第二……）。
 */
export const CEETournamentStageSchema = t.Object(
  {
    id: CEETournamentStageIdSchema,
    name: text(LIMITS.stageNameLength),
    unit: CEETournamentUnitSchema,
    format: CEETournamentFormatSchema,
    entries: t.Array(CEETournamentEntrySchema, { minItems: 1, maxItems: LIMITS.stages }),
    /** seeded：按种子与战绩由固定算法配对；draw：每一轮都抽签；manual：每一轮都由主办方亲手排。 */
    pairing: t.Union([t.Literal("seeded"), t.Literal("draw"), t.Literal("manual")]),
    rules: CEETournamentRuleOverridesSchema,
  },
  strict
);
export type CEETournamentStage = Static<typeof CEETournamentStageSchema>;

// ---------- 赛事信息 ----------

const CEETournamentVisibilitySchema = t.Union(
  CEE_TOURNAMENT_VISIBILITIES.map((visibility) => t.Literal(visibility))
);
export type CEETournamentVisibility = Static<typeof CEETournamentVisibilitySchema>;
const CEETournamentRegistrationModeSchema = t.Union(
  CEE_TOURNAMENT_REGISTRATION_MODES.map((mode) => t.Literal(mode))
);
export type CEETournamentRegistrationMode = Static<typeof CEETournamentRegistrationModeSchema>;

export const CEETournamentInfoSchema = t.Object(
  {
    title: text(LIMITS.titleLength),
    /** 主页公告，纯文本，换行照原样显示。 */
    notice: t.String({ maxLength: LIMITS.noticeLength }),
    startAt: timestamp,
    endAt: timestamp,
    visibility: CEETournamentVisibilitySchema,
    registration: t.Object(
      {
        mode: CEETournamentRegistrationModeSchema,
        /** 报名截止时刻；null 为一直开到主办方手动关闭。 */
        until: nullable(timestamp),
        /** 公开报名要不要主办方审核；凭邀请码进来的不审。 */
        approval: t.Boolean(),
      },
      strict
    ),
  },
  strict
);
export type CEETournamentInfo = Static<typeof CEETournamentInfoSchema>;

// ---------- 人员 ----------

export const CEETournamentStaffSchema = t.Array(
  t.Union(CEE_TOURNAMENT_STAFF.map((role) => t.Literal(role))),
  { uniqueItems: true }
);
/** 是不是选手：none 只是工作人员；pending 等审核。 */
export const CEETournamentPlayerStatusSchema = t.Union([
  t.Literal("none"),
  t.Literal("pending"),
  t.Literal("approved"),
  t.Literal("rejected"),
]);
export type CEETournamentPlayerStatus = Static<typeof CEETournamentPlayerStatusSchema>;

/** 直接放进名单、或随邀请码给出的位置。 */
export const CEETournamentGrantSchema = t.Object(
  { staff: CEETournamentStaffSchema, player: t.Boolean(), teamId: nullable(id) },
  strict
);
export type CEETournamentGrant = Static<typeof CEETournamentGrantSchema>;

/** 预填名单的一行。账号昵称会重名，QQ 号才认得准人；还没注册的等他登录后再对上。 */
export const CEETournamentRosterEntrySchema = t.Object(
  {
    qqNumber: t.String({ pattern: QQ_NUMBER_PATTERN.source }),
    label: text(LIMITS.labelLength),
    grant: CEETournamentGrantSchema,
  },
  strict
);
export type CEETournamentRosterEntry = Static<typeof CEETournamentRosterEntrySchema>;

// ---------- 对局安排 ----------

const memberIds = t.Array(id, { minItems: 1, maxItems: LIMITS.seatsPerMatch, uniqueItems: true });
const CEETournamentContestSchema = t.Union([
  /** 赛程里的一场：各方由赛制决定；memberIds 指定出场选手，null 为各方全部选手。 */
  t.Object({ mode: t.Literal("node"), nodeId: id, memberIds: nullable(memberIds) }, strict),
  /** 表演赛：各方自由组队，不影响赛程、名次与数据；挂在某个阶段旁边，null 为不挂。 */
  t.Object(
    {
      mode: t.Literal("exhibition"),
      stageId: nullable(CEETournamentStageIdSchema),
      sides: t.Array(t.Object({ name: text(LIMITS.teamNameLength), memberIds }, strict), {
        minItems: 2,
        maxItems: LIMITS.entrants,
      }),
    },
    strict
  ),
]);
export type CEETournamentContest = Static<typeof CEETournamentContestSchema>;

/** 主办方填写的对局安排。第一题开出之前可以整份改，之后规则与名单都不再变。 */
export const CEETournamentMatchDraftSchema = t.Object(
  {
    title: text(LIMITS.titleLength),
    startAt: timestamp,
    endAt: timestamp,
    contest: CEETournamentContestSchema,
    /** 实际只有两方时可单独指定局数。null 按赛制，表演赛默认一局。 */
    bestOf: nullable(bestOf),
    rules: CEETournamentRuleOverridesSchema,
  },
  strict
);
export type CEETournamentMatchDraft = Static<typeof CEETournamentMatchDraftSchema>;

/** 自定练习只描述打法与空席位，不接受正式赛的成员编号、赛果或其他运行状态。 */
export const CEETournamentPracticeSetupSchema = t.Object(
  {
    title: text(LIMITS.titleLength),
    rules: CEETournamentMatchRulesSchema,
    bestOf,
    sides: t.Array(
      t.Object(
        {
          name: text(LIMITS.labelLength),
          size: integer(1, LIMITS.seatsPerMatch),
          headStart: integer(0, LIMITS.points),
        },
        strict
      ),
      { minItems: 2, maxItems: LIMITS.entrants }
    ),
    /** 必须分出先后的名次线，未指定时只分出第一名。 */
    cuts: t.Optional(t.Array(place, { uniqueItems: true, maxItems: LIMITS.entrants })),
    pauseWithoutDirector: t.Boolean(),
  },
  strict
);
export type CEETournamentPracticeSetup = Static<typeof CEETournamentPracticeSetupSchema>;

/** 这一场由谁执裁、谁导播；null 为名单上的都可以。打到一半也能换。 */
export const CEETournamentCrewSchema = t.Object(
  {
    refereeIds: nullable(t.Array(id, { maxItems: LIMITS.refereesPerMatch, uniqueItems: true })),
    directorIds: nullable(t.Array(id, { maxItems: LIMITS.refereesPerMatch, uniqueItems: true })),
    /** 没有导播在场就暂停比赛，保证直播画面不断。 */
    pauseWithoutDirector: t.Boolean(),
  },
  strict
);
export type CEETournamentCrew = Static<typeof CEETournamentCrewSchema>;

// ---------- 裁决 ----------

/** 发命令时看到的题号：别处先推进过就拒绝，不会作用到下一题上。 */
export const CEETournamentQuestionNumberSchema = integer(1, 100_000);
const number = CEETournamentQuestionNumberSchema;
/** 有人掉线还没回来时，要明确表示不再等他，免得误点。 */
const force = t.Boolean();
/** 裁判出题时选定的角色；系统抽题没有这一项。 */
const characterId = t.Optional(integer(1, 2147483647));
const note = text(LIMITS.noteLength);
/** 裁定的名次：从高到低分批，同一批并列。 */
export const CEETournamentRankingSchema = t.Array(
  t.Array(id, { minItems: 1, maxItems: LIMITS.entrants }),
  { minItems: 1, maxItems: LIMITS.entrants }
);

/** 裁判能做的裁决。在场裁判不止一位时，要其余几位都同意才执行。 */
export const CEETournamentRulingSchema = t.Union([
  t.Object({ kind: t.Literal("start"), number, force, characterId }, strict),
  /** 作废当前题：不计分、不锁系列，可以接着开下一题。 */
  t.Object({ kind: t.Literal("void"), number, note }, strict),
  t.Object({ kind: t.Literal("resume"), force }, strict),
  t.Object({ kind: t.Literal("resetBans"), number }, strict),
  t.Object({ kind: t.Literal("nextGame"), game: integer(1, 7) }, strict),
  t.Object({ kind: t.Literal("award"), ranking: CEETournamentRankingSchema, note }, strict),
]);
export type CEETournamentRuling = Static<typeof CEETournamentRulingSchema>;

// ---------- 抽签 ----------

/** 轮次键：`r2` 瑞士轮第二轮、`u1`/`l1` 胜者组与败者组、`g1` 循环赛、`p1` 分组。 */
export const CEETournamentRoundKeySchema = t.String({ pattern: "^[a-z][0-9]{1,2}$" });
/** 一轮的分场：各场（或各组）坐谁，次序同这一轮的场次。 */
export const CEETournamentGroupsSchema = t.Array(
  t.Array(id, { minItems: 1, maxItems: LIMITS.entrants }),
  { minItems: 1, maxItems: LIMITS.entrants }
);
/** 直播抽签：manual 由在场的管理员一签一签揭晓；auto 到点自动开始，无人值守。 */
export const CEETournamentLiveDrawSchema = t.Object(
  { reveal: t.Union([t.Literal("manual"), t.Literal("auto")]), at: timestamp },
  strict
);
export type CEETournamentLiveDraw = Static<typeof CEETournamentLiveDrawSchema>;

// ---------- 奖项 ----------

/** 一个奖项怎么评：系统按数据评、主办方颁给谁，或不设。 */
const starRule = (most: number) =>
  t.Union([
    t.Object({ by: t.Literal("data") }, strict),
    t.Object(
      { by: t.Literal("host"), memberIds: t.Array(id, { maxItems: most, uniqueItems: true }) },
      strict
    ),
    t.Object({ by: t.Literal("none") }, strict),
  ]);
export const CEETournamentStarRulesSchema = t.Object(
  { MVP: starRule(CEE_TOURNAMENT_STAR_LIMITS.MVP), EVP: starRule(CEE_TOURNAMENT_STAR_LIMITS.EVP) },
  strict
);
export type CEETournamentStarRules = Static<typeof CEETournamentStarRulesSchema>;
