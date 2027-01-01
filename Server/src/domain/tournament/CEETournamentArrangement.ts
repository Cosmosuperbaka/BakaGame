// ==================== 赛事：对局的安排、名单与赛果 ====================
// 同样是收记录、给新记录的纯函数。凡是会动到赛程的改动，都重算一遍确认后面已排好的对局不受影响。
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  ceeTournamentCutsOf,
  type CEETournamentBestOf,
  type CEETournamentCrew,
  type CEETournamentMatchDraft,
  type CEETournamentMatchResult,
  type CEETournamentNode,
} from "../../shared/CEETournament";
import {
  cleanCEETournamentName,
  cleanCEETournamentRules,
  cleanCEETournamentText,
} from "./CEETournamentDirectory";
import { tiedCEETournamentCut } from "./CEETournamentFixtures";
import {
  ceeTournamentEntrantName,
  ceeTournamentRoster,
  ceeTournamentRulesOf,
  ceeTournamentScheduleOf,
  ceeTournamentStageOf,
  requireCEETournamentLocked,
  type CEETournamentFrozen,
  type CEETournamentMatchPlanRecord,
  type CEETournamentMatchRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import {
  keepCEETournamentSchedule,
  overrideCEETournament,
  type CEETournamentAuthority,
} from "./CEETournamentReschedule";
import { isCEETournamentCastable } from "./CEETournamentRoster";
import { AppError } from "../Errors";

export function requireCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string
): CEETournamentMatchRecord {
  const match = record.matches.find((entry) => entry.id === matchId);
  if (!match) throw new AppError("MATCH_NOT_FOUND", "这场对局已经删除");
  return match;
}
const patchMatch = (
  record: CEETournamentRecord,
  matchId: string,
  patch: Partial<CEETournamentMatchRecord>
): CEETournamentRecord => ({
  ...record,
  matches: record.matches.map((match) => (match.id === matchId ? { ...match, ...patch } : match)),
});

// ---------- 对阵与名单 ----------

function requireNode(record: CEETournamentRecord, nodeId: string): CEETournamentNode {
  for (const { run } of ceeTournamentScheduleOf(record).stages) {
    const node = run.nodes.find((entry) => entry.id === nodeId);
    if (node) return node;
  }
  throw new AppError("NODE_NOT_FOUND", "赛程已经变化，请重新选择要安排的场次");
}

type Contest = Pick<CEETournamentMatchRecord, "draft" | "frozen" | "entrantIds" | "substitutions">;
/** 打几局、哪几条名次线上要分出先后。实际只有两方时可单场改局数，三方以上固定一局。 */
export function ceeTournamentFormatOf(
  record: CEETournamentRecord,
  { draft, frozen, entrantIds }: Contest
): Pick<CEETournamentFrozen, "bestOf" | "cuts"> {
  if (frozen) return frozen;
  const node = draft.contest.mode === "node" ? requireNode(record, draft.contest.nodeId) : null;
  const bestOf: CEETournamentBestOf =
    entrantIds.length > 2 ? 1 : (draft.bestOf ?? node?.bestOf ?? 1);
  return { bestOf, cuts: ceeTournamentCutsOf(node, entrantIds.length) };
}

/** 出场名单：开打前跟着报名与分队变，开打后就是定下来的那一份。 */
export function ceeTournamentLineupOf(
  record: CEETournamentRecord,
  { draft: { contest }, frozen, entrantIds, substitutions }: Contest
): CEETournamentFrozen["seats"] {
  if (frozen) return frozen.seats;
  return entrantIds.flatMap((entrantId, index) => {
    const members =
      contest.mode === "exhibition"
        ? record.members.filter((member) => contest.sides[index]!.memberIds.includes(member.id))
        : ceeTournamentRoster(record, entrantId).filter(
            (member) => contest.memberIds?.includes(member.id) ?? true
          );
    return members.map(({ id: memberId, label }) => {
      const sub = substitutions?.find((item) => item.originalId === memberId);
      if (!sub) return { memberId, entrantId, label };
      const actual = record.members.find((member) => member.id === sub.memberId)!;
      return {
        memberId: actual.id,
        entrantId,
        label: actual.label,
        original: { id: memberId, label },
      };
    });
  });
}
/** 各方此刻的名字与开局带的分；表演赛的各方只在这一场里有名字。 */
export function ceeTournamentEntrantsOf(
  record: CEETournamentRecord,
  { draft, frozen, entrantIds }: Contest
): CEETournamentFrozen["entrants"] {
  if (frozen) return frozen.entrants;
  const { contest } = draft;
  if (contest.mode === "exhibition")
    return entrantIds.map((id, index) => ({ id, name: contest.sides[index]!.name }));
  const stage = ceeTournamentStageOf(record, draft);
  const seats = ceeTournamentScheduleOf(record).stages.find(
    (state) => state.stage === stage
  )?.seats;
  return entrantIds.map((id) => {
    const headStart = seats?.find((seat) => seat.entrantId === id)?.headStart ?? 0;
    const name = ceeTournamentEntrantName(record, id);
    return headStart > 0 ? { id, name, headStart } : { id, name };
  });
}
/** 名单还差什么才能开打；没有问题为 null。 */
export function ceeTournamentLineupProblem(
  record: CEETournamentRecord,
  match: Contest
): string | null {
  const seats = ceeTournamentLineupOf(record, match);
  const empty = ceeTournamentEntrantsOf(record, match).find(
    ({ id }) => !seats.some((seat) => seat.entrantId === id)
  );
  if (empty) return `「${empty.name}」还没有可以出场的选手`;
  return seats.length > LIMITS.seatsPerMatch
    ? `出场选手超过 ${LIMITS.seatsPerMatch} 人，请指定名单`
    : null;
}

// ---------- 安排 ----------

type Contested = Pick<CEETournamentMatchRecord, "entrantIds"> & {
  readonly contest: CEETournamentMatchDraft["contest"];
};

function placeNode(
  record: CEETournamentRecord,
  contest: Extract<CEETournamentMatchDraft["contest"], { mode: "node" }>,
  title: string
): Contested {
  requireCEETournamentLocked(record, "安排对局");
  const node = requireNode(record, contest.nodeId);
  if (
    node.status !== "ready" ||
    record.plans?.some((plan) => plan.draft.contest.nodeId === node.id)
  )
    throw new AppError("NODE_NOT_READY", `「${title}」对应的场次还没定下各方，或已经安排过`);
  const entrantIds = node.slots.map((slot) => slot.entrantId!);
  const eligible = new Set(
    entrantIds.flatMap((entrantId) =>
      ceeTournamentRoster(record, entrantId).map((member) => member.id)
    )
  );
  if (contest.memberIds?.some((memberId) => !eligible.has(memberId)))
    throw new AppError("MEMBER_NOT_FOUND", `「${title}」的出场名单里有不属于各方的选手`);
  return { entrantIds, contest };
}

/** 表演赛：谁都能上场，不同队伍的选手与工作人员可以混编，但一个人只能站一边。 */
function placeExhibition(
  record: CEETournamentRecord,
  contest: Extract<CEETournamentMatchDraft["contest"], { mode: "exhibition" }>,
  title: string
): Contested {
  // 赛程自己的场数在保存赛制时查过了；表演赛另外计数，免得占掉赛程的名额。
  const others = record.matches.filter((match) => match.draft.contest.mode === "exhibition");
  if (others.length >= LIMITS.exhibitions)
    throw new AppError("TOURNAMENT_FULL", "表演赛的数量已到上限");
  if (contest.stageId !== null && !record.stages.some((stage) => stage.id === contest.stageId))
    throw new AppError("STAGE_NOT_FOUND", `「${title}」要挂的阶段已经不在了`);
  const cast = contest.sides.flatMap((side) => side.memberIds);
  const eligible = new Set(
    record.members.filter(isCEETournamentCastable).map((member) => member.id)
  );
  if (cast.some((memberId) => !eligible.has(memberId)))
    throw new AppError("MEMBER_NOT_FOUND", `「${title}」的出场名单里有不在名单上的人`);
  if (new Set(cast).size !== cast.length)
    throw new AppError("INVALID_LINEUP", `「${title}」里有人同时站了两边`);
  return {
    entrantIds: contest.sides.map((_, index) => `side${index + 1}`),
    contest: {
      ...contest,
      sides: contest.sides.map((side) => ({
        ...side,
        name: cleanCEETournamentName(side.name, "队名", LIMITS.teamNameLength),
      })),
    },
  };
}

export const cleanCEETournamentMatchTitle = (title: string): string =>
  cleanCEETournamentText(title, "对局标题", LIMITS.titleLength);

function cleanDraft(draft: CEETournamentMatchDraft, now: number): CEETournamentMatchDraft {
  const title = cleanCEETournamentMatchTitle(draft.title);
  const { startAt, endAt } = draft;
  if (startAt >= endAt || endAt <= now)
    throw new AppError("INVALID_TIME", `「${title}」的结束时间要晚于开始时间和现在`);
  if (endAt - startAt > LIMITS.matchWindowMs)
    throw new AppError("INVALID_TIME", `「${title}」的开放时间太长`);
  return { ...draft, title, rules: cleanCEETournamentRules(draft.rules) };
}

function checkDraft(
  record: CEETournamentRecord,
  draft: CEETournamentMatchDraft
): Pick<CEETournamentMatchRecord, "draft" | "entrantIds"> {
  const { title } = draft;
  const { entrantIds, contest } =
    draft.contest.mode === "node"
      ? placeNode(record, draft.contest, title)
      : placeExhibition(record, draft.contest, title);
  return {
    entrantIds,
    draft: {
      ...draft,
      title,
      contest,
      // 实际上场的有三方以上，单场指定的局数不起作用。
      bestOf: entrantIds.length > 2 ? null : draft.bestOf,
    },
  };
}

/** 指定的人都要在对应的名单上；一个都没指定就是名单上的都可以。 */
function checkCrew(record: CEETournamentRecord, crew: CEETournamentCrew): CEETournamentCrew {
  const pick = (ids: string[] | null, role: "referee" | "director", what: string) => {
    const outside = ids?.some(
      (memberId) =>
        !record.members.some((member) => member.id === memberId && member.staff.includes(role))
    );
    if (outside) throw new AppError("MEMBER_NOT_FOUND", `只能从${what}名单里指定`);
    return ids && ids.length > 0 ? ids : null;
  };
  return {
    ...crew,
    refereeIds: pick(crew.refereeIds, "referee", "裁判"),
    directorIds: pick(crew.directorIds, "director", "导播"),
  };
}

/** 预排只关联赛程位置。名单由赛果或抽签给出，不能先替未知的参赛方选人。 */
function plannedDraft(
  draft: CEETournamentMatchDraft,
  node: CEETournamentNode
): CEETournamentMatchPlanRecord["draft"] {
  if (draft.contest.mode !== "node" || draft.contest.nodeId !== node.id)
    throw new AppError("MATCH_CHANGED", "预排的场次已经变化，请重新打开");
  if (draft.contest.memberIds !== null)
    throw new AppError("INVALID_LINEUP", "参赛方确定后才能指定出场名单");
  return {
    ...draft,
    contest: { mode: "node", nodeId: node.id, memberIds: null },
    bestOf: node.slots.length > 2 ? null : draft.bestOf,
  };
}

function withPlans(
  record: CEETournamentRecord,
  plans: CEETournamentMatchPlanRecord[]
): CEETournamentRecord {
  if (plans.length) return { ...record, plans };
  const { plans: _removed, ...rest } = record;
  return rest;
}

export function arrangeCEETournamentMatches(
  record: CEETournamentRecord,
  entries: ReadonlyArray<{ match: CEETournamentMatchDraft; crew: CEETournamentCrew }>,
  now: number,
  createId: () => string
): CEETournamentRecord {
  // 逐场核对，同一批不能重复占用已排或预排的位置。未全部通过就不提交。
  return entries.reduce((current, entry) => {
    const draft = cleanDraft(entry.match, now);
    const crew = checkCrew(current, entry.crew);
    if (draft.contest.mode === "node") {
      requireCEETournamentLocked(current, "安排对局");
      const node = requireNode(current, draft.contest.nodeId);
      if (node.status === "pending" || node.status === "undrawn") {
        const plans = current.plans ?? [];
        if (plans.some((plan) => plan.draft.contest.nodeId === node.id))
          throw new AppError("NODE_NOT_READY", "这一场已经预排过，请直接修改时间");
        const plan = { id: createId(), draft: plannedDraft(draft, node), crew };
        return withPlans(current, [...plans, plan]);
      }
    }
    const match = {
      id: createId(),
      ...checkDraft(current, draft),
      crew,
      frozen: null,
      result: null,
      awards: [],
    };
    return { ...current, matches: [...current.matches, match] };
  }, record);
}

/**
 * 与定下对阵的改动一起生效。只认公开赛程，不读正在揭晓的签；过期照样保留原时间供主办方改期。
 * 正式对局另取编号，预排页滞后的撤销命令不能误删已经落位的比赛。
 */
export function resolveCEETournamentPlans(
  record: CEETournamentRecord,
  createId: () => string
): CEETournamentRecord {
  if (!record.plans?.length) return record;
  const nodes = new Map(
    ceeTournamentScheduleOf(record).stages.flatMap(({ run }) =>
      run.nodes.map((node) => [node.id, node] as const)
    )
  );
  const added: CEETournamentMatchRecord[] = [];
  const pending = record.plans.filter(({ draft, crew }) => {
    const node = nodes.get(draft.contest.nodeId);
    if (!node) return false;
    if (node.status === "pending" || node.status === "undrawn") return true;
    // 轮空、无需重置的决赛等不再有这一场。
    if (node.status === "ready") {
      const entrantIds = node.slots.map(({ entrantId }) => entrantId!);
      added.push({
        id: createId(),
        entrantIds,
        draft: { ...draft, bestOf: entrantIds.length > 2 ? null : draft.bestOf },
        crew,
        frozen: null,
        result: null,
        awards: [],
      });
    }
    return false;
  });
  if (pending.length === record.plans.length) return record;
  return withPlans({ ...record, matches: [...record.matches, ...added] }, pending);
}

/** 开打之前可以整份重排；换到别的场次时原来的场次随之让出。 */
export function rearrangeCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string,
  draft: CEETournamentMatchDraft,
  now: number
): CEETournamentRecord {
  const plan = record.plans?.find((item) => item.id === matchId);
  if (plan) {
    const node = requireNode(record, plan.draft.contest.nodeId);
    const update = plannedDraft(cleanDraft(draft, now), node);
    return withPlans(
      record,
      record.plans!.map((item) => (item === plan ? { ...item, draft: update } : item))
    );
  }
  const match = requireCEETournamentMatch(record, matchId);
  if (match.frozen || match.result)
    throw new AppError("MATCH_STARTED", "开打后不能再改安排，可以延长时间或裁定赛果");
  const others = { ...record, matches: record.matches.filter((entry) => entry !== match) };
  return patchMatch(record, matchId, checkDraft(others, cleanDraft(draft, now)));
}

/** 赛事管理员只能删没开打的；站点管理员连开打过的也删得掉，后面按它排的随之作废。 */
export function removeCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string,
  authority: CEETournamentAuthority = "manager"
): CEETournamentRecord {
  if (record.plans?.some((plan) => plan.id === matchId))
    return withPlans(
      record,
      record.plans.filter((plan) => plan.id !== matchId)
    );
  const match = requireCEETournamentMatch(record, matchId);
  const next = { ...record, matches: record.matches.filter((entry) => entry !== match) };
  if (authority !== "manager") return overrideCEETournament(next, authority, match.frozen !== null);
  if (match.frozen) throw new AppError("MATCH_STARTED", "已经开打的对局不能删除，可以改为裁定赛果");
  return keepCEETournamentSchedule(next, "删除");
}

export function extendCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string,
  endAt: number
): CEETournamentRecord {
  const { draft, result } = requireCEETournamentMatch(record, matchId);
  if (result) throw new AppError("MATCH_FINISHED", "这场对局已经有了赛果");
  if (endAt <= draft.endAt || endAt - draft.startAt > LIMITS.matchWindowMs)
    throw new AppError("INVALID_TIME", "新的结束时间要晚于原来的时间");
  return patchMatch(record, matchId, { draft: { ...draft, endAt } });
}

/** 换裁判与导播，打到一半也可以。 */
export function assignCEETournamentCrew(
  record: CEETournamentRecord,
  matchId: string,
  crew: CEETournamentCrew
): CEETournamentRecord {
  if (record.plans?.some((plan) => plan.id === matchId))
    return withPlans(
      record,
      record.plans.map((plan) =>
        plan.id === matchId ? { ...plan, crew: checkCrew(record, crew) } : plan
      )
    );
  if (requireCEETournamentMatch(record, matchId).result)
    throw new AppError("MATCH_FINISHED", "这场对局已经有了赛果");
  return patchMatch(record, matchId, { crew: checkCrew(record, crew) });
}

// ---------- 开打与赛果 ----------

/** 正式开题与练习建房共同使用，已开打的场次只取当时定下的那一份。 */
export function ceeTournamentSnapshotOf(
  record: CEETournamentRecord,
  match: Contest
): CEETournamentFrozen {
  return (
    match.frozen ?? {
      ...ceeTournamentFormatOf(record, match),
      rules: ceeTournamentRulesOf(record, match),
      entrants: ceeTournamentEntrantsOf(record, match),
      seats: ceeTournamentLineupOf(record, match),
    }
  );
}

/** 第一题开出时定下打法、规则、名字与名单。 */
export function freezeCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string
): CEETournamentRecord {
  const match = requireCEETournamentMatch(record, matchId);
  const problem = ceeTournamentLineupProblem(record, match);
  if (problem) throw new AppError("LINEUP_INCOMPLETE", problem);
  return patchMatch(record, matchId, { frozen: ceeTournamentSnapshotOf(record, match) });
}

type Played = Pick<CEETournamentMatchResult, "wins" | "games">;
/** 每打完一局就随赛事落盘，过期或中途裁定都不必靠比分倒猜局数。 */
export const countCompletedCEETournamentGames = (
  record: CEETournamentRecord,
  match: CEETournamentMatchRecord,
  completedGames: number
): CEETournamentRecord =>
  !match.result &&
  match.draft.contest.mode === "node" &&
  completedGames > (match.completedGames ?? 0)
    ? patchMatch(record, match.id, { completedGames })
    : record;

export const finishCEETournamentMatch = (
  record: CEETournamentRecord,
  matchId: string,
  outcome: Played & Pick<CEETournamentMatchResult, "ranking" | "endedAt">
): CEETournamentRecord =>
  patchMatch(record, matchId, {
    completedGames: outcome.games.length,
    result: { ...outcome, reason: "played", completed: true, note: null },
  });

/** 裁定的名次要写全各方，要分先后的名次线上不能并列。 */
function requireRanking(
  { entrantIds }: CEETournamentMatchRecord,
  ranking: readonly (readonly string[])[],
  cuts: readonly number[]
): void {
  if (ranking.flat().sort().join() !== [...entrantIds].sort().join())
    throw new AppError("INVALID_AWARD", "请给每一方都排上名次");
  const cut = tiedCEETournamentCut(ranking, cuts);
  if (cut !== undefined)
    throw new AppError(
      "INVALID_AWARD",
      cut === 1 ? "请选出唯一的胜者" : `第 ${cut} 名和第 ${cut + 1} 名之间要分出先后`
    );
}

/** 裁定赛果，也用来改判。`by` 是谁裁的；`played` 是打到此刻的比分，没开打就裁定的为 null。 */
export function awardCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string,
  { ranking, note: reason, by }: { ranking: string[][]; note: string; by: readonly string[] },
  played: Played | null,
  now: number,
  authority: CEETournamentAuthority = "manager"
): CEETournamentRecord {
  const match = requireCEETournamentMatch(record, matchId);
  requireRanking(match, ranking, ceeTournamentFormatOf(record, match).cuts);
  const note = cleanCEETournamentText(reason, "裁定原因", LIMITS.noteLength);
  const score = played ?? { wins: match.entrantIds.map(() => 0), games: [] };
  const next = patchMatch(record, matchId, {
    result: {
      ...score,
      ranking,
      reason: "awarded",
      completed: match.result?.completed ?? false,
      endedAt: match.result?.endedAt ?? now,
      note,
    },
    awards: [...match.awards, { at: now, by: [...by], ranking, note }],
  });
  return authority === "manager"
    ? keepCEETournamentSchedule(next, "改判")
    : overrideCEETournament(next, authority, false);
}
