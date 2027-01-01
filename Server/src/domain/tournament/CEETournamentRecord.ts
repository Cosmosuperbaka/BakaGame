// ==================== 赛事记录 ====================
// 一个赛事的全部持久状态，也是落盘格式。赛程、名次与各种状态都由它推导，不另存一份。
import { Type as t, type Static } from "@sinclair/typebox";
import {
  CEE_TOURNAMENT_LIMITS,
  CEETournamentBestOfSchema,
  CEETournamentChronicleSchema,
  CEETournamentCrewSchema,
  CEETournamentGrantSchema,
  CEETournamentIdSchema,
  CEETournamentInfoSchema,
  CEETournamentMatchDraftSchema,
  CEETournamentMatchRulesSchema,
  CEETournamentPlayerStatusSchema,
  CEETournamentPredictionSpecSchema,
  CEETournamentRankingSchema,
  CEETournamentRoundKeySchema,
  CEETournamentStaffSchema,
  CEETournamentStageIdSchema,
  CEETournamentStageSchema,
  CEETournamentStarRulesSchema,
  CEETournamentTimestampSchema,
  tournamentStrict as strict,
  type CEETournamentMatchRules,
  type CEETournamentPhase,
  type CEETournamentStage,
} from "../../shared/CEETournament";
import { ceeTournamentCutsOf, ceeTournamentLineageOf } from "../../shared/CEETournamentPlan";
import { AppError } from "../Errors";
import {
  CEETournamentScheduleConflict,
  tiedCEETournamentCut,
  type CEETournamentFixture,
} from "./CEETournamentFixtures";
import { projectCEETournament, type CEETournamentSchedule } from "./CEETournamentSchedule";

const id = CEETournamentIdSchema;
const timestamp = CEETournamentTimestampSchema;
const text = t.String({ minLength: 1 });
const count = t.Integer({ minimum: 0 });
const nullable = <T extends Parameters<typeof t.Union>[0][number]>(schema: T) =>
  t.Union([schema, t.Null()]);

const TeamSchema = t.Object({ id, name: text }, strict);
/** 名单上的一个人：可以是选手，也可以是工作人员，或两者都是。 */
const MemberSchema = t.Object(
  {
    id,
    /** 预填的名单里还没登录过的人只有 QQ 号，对上账号之后只留账号。 */
    accountId: nullable(text),
    qqNumber: nullable(text),
    label: text,
    staff: CEETournamentStaffSchema,
    player: CEETournamentPlayerStatusSchema,
    teamId: nullable(id),
    teamWish: nullable(text),
    /** 从未报名、只为代打一场而加入的人。撤回最后一次安排时一并移除。 */
    temporary: t.Optional(t.Literal(true)),
  },
  strict
);
const InviteSchema = t.Object(
  { code: text, grant: CEETournamentGrantSchema, memberId: nullable(id) },
  strict
);
/** 一轮抽签，或主办方亲手排的一轮（当场就算全部揭晓）。全部揭晓之后才进赛程，所以赛程只取决于这份记录。 */
const DrawSchema = t.Object(
  {
    stageId: CEETournamentStageIdSchema,
    round: CEETournamentRoundKeySchema,
    reveal: t.Union([t.Literal("instant"), t.Literal("manual"), t.Literal("auto")]),
    at: nullable(timestamp),
    groups: nullable(t.Array(t.Array(id, { minItems: 1 }), { minItems: 1 })),
    drawnAt: nullable(timestamp),
    revealed: count,
  },
  strict
);
/** 第一题开出时定下的名单与规则：之后改赛事规则、改名字都不影响这一场。 */
const FrozenSchema = t.Object(
  {
    rules: CEETournamentMatchRulesSchema,
    bestOf: CEETournamentBestOfSchema,
    /** 要分出先后的名次线。 */
    cuts: t.Array(count),
    /** 开局带分的才有 `headStart`。 */
    entrants: t.Array(t.Object({ id, name: text, headStart: t.Optional(count) }, strict), {
      minItems: 2,
    }),
    /** 每名出场选手一席，席位编号就是成员编号。 */
    seats: t.Array(
      t.Object(
        {
          memberId: id,
          entrantId: id,
          label: text,
          original: t.Optional(t.Object({ id, label: text }, strict)),
        },
        strict
      ),
      { minItems: 2 }
    ),
  },
  strict
);
const ResultSchema = t.Object(
  {
    ranking: CEETournamentRankingSchema,
    reason: t.Union([t.Literal("played"), t.Literal("awarded")]),
    completed: t.Boolean(),
    endedAt: timestamp,
    wins: t.Array(count),
    games: t.Array(
      t.Object({ scores: t.Array(count), extra: nullable(t.Array(nullable(count))) }, strict)
    ),
    note: nullable(text),
  },
  strict
);
/** 裁定过一次赛果。名字当场抄下，理由同对局事件里的。 */
const AwardSchema = t.Object(
  { at: timestamp, by: t.Array(text), ranking: CEETournamentRankingSchema, note: text },
  strict
);
/** 参赛方未定，只约场次，不占正式对局或写入任何选手身份。 */
const PlanSchema = t.Object(
  {
    id,
    draft: t.Object(
      {
        ...CEETournamentMatchDraftSchema.properties,
        contest: t.Object({ mode: t.Literal("node"), nodeId: id, memberIds: t.Null() }, strict),
      },
      strict
    ),
    crew: CEETournamentCrewSchema,
  },
  strict
);
const MatchSchema = t.Object(
  {
    id,
    draft: CEETournamentMatchDraftSchema,
    /** 赛程里的一场是队伍或选手；表演赛的各方只在这一场里有编号。 */
    entrantIds: t.Array(id, { minItems: 2 }),
    crew: CEETournamentCrewSchema,
    substitutions: t.Optional(t.Array(t.Object({ originalId: id, memberId: id }, strict))),
    /** 局分不含并列，裁定的比分又可能含未打完的一局，另记真正打完的局数。 */
    completedGames: t.Optional(count),
    frozen: nullable(FrozenSchema),
    result: nullable(ResultSchema),
    /** 历次裁定，改判一次添一条；`result` 里只有最后的样子。 */
    awards: t.Array(AwardSchema),
  },
  strict
);
/** 一项预测。谁押了什么在各人的钱包里，结果由赛果推导，只有自定义的要主办方公布。 */
const PredictionSchema = t.Object(
  {
    id,
    spec: CEETournamentPredictionSpecSchema,
    createdAt: timestamp,
    /** 截止的时刻与当时能选的各项：之后有人出局，押他的也不能当成没有这个选项而退回。 */
    closed: nullable(t.Object({ at: timestamp, options: t.Array(text) }, strict)),
    /** 自定义预测公布的结果；winners 为空即作废。 */
    answer: nullable(t.Object({ winners: t.Array(text), note: nullable(text) }, strict)),
    /** 依据没了、但已经有人参加：留着告诉他们退回了。用到的名字当场抄下，之后无处可查。 */
    cancelled: nullable(t.Object({ note: text, place: text, names: t.Array(TeamSchema) }, strict)),
  },
  strict
);
export const CEETournamentRecordSchema = t.Object(
  {
    id,
    revision: count,
    createdAt: timestamp,
    ownerAccountId: text,
    official: t.Boolean(),
    info: CEETournamentInfoSchema,
    rules: CEETournamentMatchRulesSchema,
    teams: t.Array(TeamSchema),
    members: t.Array(MemberSchema),
    invites: t.Array(InviteSchema),
    stages: t.Array(CEETournamentStageSchema),
    /** 赛制整体锁定的时刻；没有这一项就还没锁定。锁定之后才能抽签、排对阵与安排赛程里的对局。 */
    lockedAt: t.Optional(timestamp),
    draws: t.Array(DrawSchema),
    matches: t.Array(MatchSchema),
    plans: t.Optional(t.Array(PlanSchema)),
    predictions: t.Array(PredictionSchema),
    /** 赛事通行证的升级线，写法见契约；没有这一项就是没开。各阶段在 predictions 里。 */
    coin: t.Optional(t.Object({ tiers: t.Array(count, { minItems: 1 }) }, strict)),
    /** MVP 与 EVP 各怎么评；没有这一项就是两样都由系统按数据评。 */
    stars: t.Optional(CEETournamentStarRulesSchema),
    /** 往届记录：赛程与名次照抄在这里，赛制图与对局一直是空的。别的赛事为 null。 */
    chronicle: nullable(CEETournamentChronicleSchema),
  },
  strict
);

export type CEETournamentRecord = Static<typeof CEETournamentRecordSchema>;
export type CEETournamentMemberRecord = Static<typeof MemberSchema>;
export type CEETournamentDrawRecord = Static<typeof DrawSchema>;
export type CEETournamentMatchPlanRecord = Static<typeof PlanSchema>;
export type CEETournamentMatchRecord = Static<typeof MatchSchema>;
export type CEETournamentFrozen = Static<typeof FrozenSchema>;
export type CEETournamentPredictionRecord = Static<typeof PredictionSchema>;

// ---------- 人员 ----------

export const isCEETournamentPlayer = (member: CEETournamentMemberRecord): boolean =>
  member.player === "approved";

/** 参赛方的名字：队名，或选手自己的参赛名。 */
export const ceeTournamentEntrantName = (record: CEETournamentRecord, entrantId: string): string =>
  record.teams.find((team) => team.id === entrantId)?.name ??
  record.members.find((member) => member.id === entrantId)!.label;

/** 可以代表这一方出场的选手，按进名单的次序。 */
export const ceeTournamentRoster = (
  record: CEETournamentRecord,
  entrantId: string
): CEETournamentMemberRecord[] =>
  record.members.filter(
    (member) =>
      isCEETournamentPlayer(member) && (member.id === entrantId || member.teamId === entrantId)
  );

/** 开打时连同替补和原选手一起锁定：那些对局还要靠他们认人，不能再移出名单。 */
export const isCEETournamentMemberSeated = (
  record: CEETournamentRecord,
  memberId: string
): boolean =>
  record.matches.some((match) =>
    match.frozen?.seats.some((seat) => seat.memberId === memberId || seat.original?.id === memberId)
  );

/** 被指派的替补只获得对应场次的出场资格，不成为别场的默认选手。 */
const reserves = new WeakMap<CEETournamentRecord, ReadonlySet<string>>();
export function ceeTournamentSubstituteIds(record: CEETournamentRecord): ReadonlySet<string> {
  const known = reserves.get(record);
  if (known) return known;
  const ids = new Set(
    record.matches.flatMap((match) => match.substitutions?.map(({ memberId }) => memberId) ?? [])
  );
  reserves.set(record, ids);
  return ids;
}

export const ceeTournamentParticipantIds = (record: CEETournamentRecord): ReadonlySet<string> =>
  new Set([
    ...record.members.filter(isCEETournamentPlayer).map(({ id }) => id),
    ...ceeTournamentSubstituteIds(record),
  ]);

// ---------- 规则与赛程 ----------

const stageIdOf = (nodeId: string) => nodeId.split("-")[0]!;
/** 一场对局所在的阶段：赛程里的看场次编号，表演赛看它挂在哪；没有挂为 null。 */
export function ceeTournamentStageOf(
  record: CEETournamentRecord,
  { contest }: CEETournamentMatchRecord["draft"]
): CEETournamentStage | null {
  const stageId = contest.mode === "node" ? stageIdOf(contest.nodeId) : contest.stageId;
  return record.stages.find((stage) => stage.id === stageId) ?? null;
}

/**
 * 赛制整体锁定了没有。约过或抽过签、排过赛程里的对局就一定锁着：这些都要先锁定才做得了，
 * 解锁时又会一并取消约好的签。
 */
export const isCEETournamentLocked = ({
  lockedAt,
  draws,
  matches,
  plans,
}: Pick<CEETournamentRecord, "lockedAt" | "draws" | "matches" | "plans">): boolean =>
  lockedAt !== undefined ||
  Boolean(plans?.length) ||
  draws.length > 0 ||
  matches.some(({ draft }) => draft.contest.mode === "node");
export function requireCEETournamentLocked(record: CEETournamentRecord, action: string): void {
  if (!isCEETournamentLocked(record))
    throw new AppError("TOURNAMENT_UNLOCKED", `赛制还没有锁定，先锁定整个赛制再${action}`);
}

/** 种子也定死了的阶段：有对局排上去、抽过签或排过对阵的，以及它们的全部上游。约好还没抽的不算。 */
export const ceeTournamentLockedStages = ({
  stages,
  matches,
  draws,
}: CEETournamentRecord): ReadonlySet<string> =>
  ceeTournamentLineageOf(stages, [
    ...matches.flatMap(({ draft: { contest } }) =>
      contest.mode === "node" ? [stageIdOf(contest.nodeId)] : []
    ),
    ...draws.flatMap((draw) => (draw.groups ? [draw.stageId] : [])),
  ]);

/** 开打前按「单场 → 阶段 → 赛事」逐段取，开打后就是定下的那一份。 */
export const ceeTournamentRulesOf = (
  record: CEETournamentRecord,
  { frozen, draft }: Pick<CEETournamentMatchRecord, "frozen" | "draft">
): CEETournamentMatchRules =>
  frozen?.rules ?? {
    ...record.rules,
    ...ceeTournamentStageOf(record, draft)?.rules,
    ...draft.rules,
  };

export const ceeTournamentDrawKey = (draw: Pick<CEETournamentDrawRecord, "stageId" | "round">) =>
  `${draw.stageId}-${draw.round}`;
/** 一轮签一共几签；还没抽为 0。 */
export const ceeTournamentDrawTotal = (draw: CEETournamentDrawRecord): number =>
  draw.groups?.flat().length ?? 0;
export const isCEETournamentDrawDone = (draw: CEETournamentDrawRecord): boolean =>
  draw.groups !== null && draw.revealed >= ceeTournamentDrawTotal(draw);

const fixturesOf = (record: CEETournamentRecord): CEETournamentFixture[] =>
  record.matches.flatMap(({ id: matchId, draft, entrantIds, result }) =>
    draft.contest.mode === "node"
      ? [{ nodeId: draft.contest.nodeId, matchId, entrantIds, result }]
      : []
  );
const project = (
  record: CEETournamentRecord,
  counts: (draw: CEETournamentDrawRecord) => boolean
): CEETournamentSchedule =>
  projectCEETournament(
    record.stages,
    fixturesOf(record),
    new Map(
      record.draws.flatMap((draw) =>
        draw.groups && counts(draw) ? [[ceeTournamentDrawKey(draw), draw.groups] as const] : []
      )
    )
  );
/** 记录从不原地修改，同一份记录的赛程只推导一次；大厅、赛事页与各场对局都会来取。 */
const schedules = new WeakMap<CEETournamentRecord, CEETournamentSchedule>();
/** 推导赛程，签全部揭晓才算数。已安排的对局或签与赛程对不上时抛 `CEETournamentScheduleConflict`。 */
export function ceeTournamentScheduleOf(record: CEETournamentRecord): CEETournamentSchedule {
  const known = schedules.get(record);
  if (known) return known;
  const schedule = project(record, isCEETournamentDrawDone);
  schedules.set(record, schedule);
  return schedule;
}
/**
 * 连抽出来还没揭完的签一起核对：会让它作废的改动要拦下。名次线挪过之后，打完的在新线上仍是并列、
 * 正在打的开打时没约定要在那里分先后，也算对不上：照它往下排，去留的人数会不对。
 */
export function checkCEETournamentSchedule(record: CEETournamentRecord): void {
  const { stages } = project(record, () => true);
  const matches = new Map(record.matches.map((match) => [match.id, match]));
  for (const node of stages.flatMap(({ run }) => run.nodes)) {
    const match = node.matchId === null ? undefined : matches.get(node.matchId);
    if (!match) continue;
    const { id: matchId, result, frozen } = match;
    const cuts = ceeTournamentCutsOf(node, node.slots.length);
    const fits = result
      ? tiedCEETournamentCut(result.ranking, cuts) === undefined
      : !frozen || cuts.every((cut) => frozen.cuts.includes(cut));
    if (!fits) throw new CEETournamentScheduleConflict({ matchId });
  }
}

// ---------- 状态 ----------

/** 名次全部决出了。往届记录抄进来时就是打完的。 */
const isCEETournamentDecided = (record: CEETournamentRecord): boolean =>
  record.chronicle !== null || ceeTournamentScheduleOf(record).finished;

/** 现在收不收报名。名次全部决出的赛事不再收，哪怕还没到结束时刻。 */
export const isCEETournamentApplying = (record: CEETournamentRecord, now: number): boolean => {
  const { registration, endAt } = record.info;
  return (
    registration.mode !== "closed" &&
    !isCEETournamentDecided(record) &&
    now < endAt &&
    (registration.until === null || now < registration.until)
  );
};

/** 有没有对局真正开打过：开打过就有了比赛记录。 */
export const isCEETournamentStarted = (record: CEETournamentRecord): boolean =>
  record.chronicle !== null || record.matches.some((match) => match.frozen !== null);

/** 开打过的对局最晚能答到这一刻，到点仍没答完的题作废。 */
export const ceeTournamentDrainAt = ({ draft }: CEETournamentMatchRecord): number =>
  draft.endAt + CEE_TOURNAMENT_LIMITS.drainMs;

/** 只靠赛事记录判断还有没有可能打出新的赛果。开过题的等到收尾期结束，未开题的只等到约定的时刻。 */
export const ceeTournamentPlayUntil = (match: CEETournamentMatchRecord): number =>
  match.result ? 0 : match.frozen ? ceeTournamentDrainAt(match) : match.draft.endAt;

/** 提前开打的从第一场起就算进行中；过了结束时刻但还有对局在打的，也仍算进行中。 */
export function ceeTournamentPhaseOf(record: CEETournamentRecord, now: number): CEETournamentPhase {
  if (isCEETournamentDecided(record)) return "finished";
  const playing = record.matches.some(
    (match) => match.frozen && !match.result && now < match.draft.endAt
  );
  if (now >= record.info.endAt && !playing) return "finished";
  const begun = record.matches.some((match) => match.frozen !== null || match.result !== null);
  return now < record.info.startAt && !begun ? "upcoming" : "running";
}
