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
import { CEETournamentScheduleConflict } from "./CEETournamentFixtures";
import {
  ceeTournamentEntrantName,
  ceeTournamentRoster,
  ceeTournamentRulesOf,
  ceeTournamentScheduleOf,
  checkCEETournamentSchedule,
  type CEETournamentFrozen,
  type CEETournamentMatchRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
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

/** 赛程头一处对不上的地方；都对得上为 null。 */
function conflictOf(record: CEETournamentRecord): CEETournamentScheduleConflict["at"] | null {
  try {
    checkCEETournamentSchedule(record);
    return null;
  } catch (error) {
    if (error instanceof CEETournamentScheduleConflict) return error.at;
    throw error;
  }
}
/**
 * 改动后赛程仍要对得上：对不上说明后面已经按原来的结果排好了对局、或抽过了签。
 * 没开打的删得掉，开打过的与抽过的签动不了：假设能删的都删了再核对一遍，
 * 免得让人删完一场才发现后面还有一场删不掉。
 */
function keepSchedule(record: CEETournamentRecord, action: "改判" | "删除"): CEETournamentRecord {
  const locked = (message: string, blocking?: CEETournamentMatchRecord) =>
    new AppError("TOURNAMENT_SCHEDULE_LOCKED", message, blocking && { matchId: blocking.id });
  let first: CEETournamentMatchRecord | undefined;
  let rest = record;
  for (let at = conflictOf(rest); at; at = conflictOf(rest)) {
    if ("draw" in at) {
      const stageId = at.draw.split("-")[0];
      const name = record.stages.find((entry) => entry.id === stageId)!.name;
      throw locked(`「${name}」后面的签已经按现在的赛果抽好，不能重抽，所以不能再${action}`);
    }
    const blocking = requireCEETournamentMatch(rest, at.matchId);
    if (blocking.frozen)
      throw locked(
        `「${blocking.draft.title}」已经按这个赛果开打，这一场不能再${action}`,
        blocking
      );
    first ??= blocking;
    rest = { ...rest, matches: rest.matches.filter((match) => match !== blocking) };
  }
  if (!first) return record;
  throw locked(`「${first.draft.title}」已经按这个赛果排好了，先把它删掉再${action}`, first);
}

// ---------- 对阵与名单 ----------

function requireNode(record: CEETournamentRecord, nodeId: string): CEETournamentNode {
  for (const { run } of ceeTournamentScheduleOf(record).stages) {
    const node = run.nodes.find((entry) => entry.id === nodeId);
    if (node) return node;
  }
  throw new AppError("NODE_NOT_FOUND", "赛程已经变化，请重新选择要安排的场次");
}

type Contest = Pick<CEETournamentMatchRecord, "draft" | "frozen" | "entrantIds">;
/** 打几局、哪几条名次线上要分出先后。赛程里的由赛制决定，局数可以单场改；混战固定一局。 */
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
  { draft: { contest }, frozen, entrantIds }: Contest
): CEETournamentFrozen["seats"] {
  if (frozen) return frozen.seats;
  return entrantIds.flatMap((entrantId, index) => {
    const members =
      contest.mode === "exhibition"
        ? record.members.filter((member) => contest.sides[index]!.memberIds.includes(member.id))
        : ceeTournamentRoster(record, entrantId).filter(
            (member) => contest.memberIds?.includes(member.id) ?? true
          );
    return members.map(({ id: memberId, label }) => ({ memberId, entrantId, label }));
  });
}
/** 各方此刻的名字；表演赛的各方只在这一场里有名字。 */
export function ceeTournamentEntrantsOf(
  record: CEETournamentRecord,
  { draft: { contest }, frozen, entrantIds }: Contest
): CEETournamentFrozen["entrants"] {
  if (frozen) return frozen.entrants;
  return entrantIds.map((id, index) => ({
    id,
    name:
      contest.mode === "exhibition"
        ? contest.sides[index]!.name
        : ceeTournamentEntrantName(record, id),
  }));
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
  const node = requireNode(record, contest.nodeId);
  if (node.status !== "ready")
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

function checkDraft(
  record: CEETournamentRecord,
  draft: CEETournamentMatchDraft,
  now: number
): Pick<CEETournamentMatchRecord, "draft" | "entrantIds"> {
  const title = cleanCEETournamentText(draft.title, "对局标题", LIMITS.titleLength);
  const { startAt, endAt } = draft;
  if (startAt >= endAt || endAt <= now)
    throw new AppError("INVALID_TIME", `「${title}」的结束时间要晚于开始时间和现在`);
  if (endAt - startAt > LIMITS.matchWindowMs)
    throw new AppError("INVALID_TIME", `「${title}」的开放时间太长`);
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
      // 混战固定一局，填了也不起作用。
      bestOf: entrantIds.length > 2 ? null : draft.bestOf,
      rules: cleanCEETournamentRules(draft.rules),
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

export function arrangeCEETournamentMatches(
  record: CEETournamentRecord,
  entries: ReadonlyArray<{ match: CEETournamentMatchDraft; crew: CEETournamentCrew }>,
  now: number,
  createId: () => string
): CEETournamentRecord {
  // 逐场加入再查下一场：同一批里重复占用同一个场次会在这里被拦下。
  return entries.reduce(
    (current, { match, crew }) => ({
      ...current,
      matches: [
        ...current.matches,
        {
          id: createId(),
          ...checkDraft(current, match, now),
          crew: checkCrew(current, crew),
          frozen: null,
          result: null,
          awards: [],
        },
      ],
    }),
    record
  );
}

/** 开打之前可以整份重排；换到别的场次时原来的场次随之让出。 */
export function rearrangeCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string,
  draft: CEETournamentMatchDraft,
  now: number
): CEETournamentRecord {
  const match = requireCEETournamentMatch(record, matchId);
  if (match.frozen || match.result)
    throw new AppError("MATCH_STARTED", "开打后不能再改安排，可以延长时间或裁定赛果");
  const others = { ...record, matches: record.matches.filter((entry) => entry !== match) };
  return patchMatch(record, matchId, checkDraft(others, draft, now));
}

export function removeCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string
): CEETournamentRecord {
  const match = requireCEETournamentMatch(record, matchId);
  if (match.frozen) throw new AppError("MATCH_STARTED", "已经开打的对局不能删除，可以改为裁定赛果");
  const matches = record.matches.filter((entry) => entry !== match);
  return keepSchedule({ ...record, matches }, "删除");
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
  if (requireCEETournamentMatch(record, matchId).result)
    throw new AppError("MATCH_FINISHED", "这场对局已经有了赛果");
  return patchMatch(record, matchId, { crew: checkCrew(record, crew) });
}

// ---------- 开打与赛果 ----------

/** 第一题开出时定下打法、规则、名字与名单。 */
export function freezeCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string
): CEETournamentRecord {
  const match = requireCEETournamentMatch(record, matchId);
  const problem = ceeTournamentLineupProblem(record, match);
  if (problem) throw new AppError("LINEUP_INCOMPLETE", problem);
  return patchMatch(record, matchId, {
    frozen: {
      ...ceeTournamentFormatOf(record, match),
      rules: ceeTournamentRulesOf(record, match),
      entrants: ceeTournamentEntrantsOf(record, match),
      seats: ceeTournamentLineupOf(record, match),
    },
  });
}

type Played = Pick<CEETournamentMatchResult, "wins" | "games">;
export const finishCEETournamentMatch = (
  record: CEETournamentRecord,
  matchId: string,
  outcome: Played & Pick<CEETournamentMatchResult, "ranking" | "endedAt">
): CEETournamentRecord =>
  patchMatch(record, matchId, {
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
  let taken = 0;
  for (const batch of ranking) {
    const above = taken;
    taken += batch.length;
    const cut = cuts.find((line) => line > above && line < taken);
    if (cut !== undefined)
      throw new AppError(
        "INVALID_AWARD",
        cut === 1 ? "请选出唯一的胜者" : `第 ${cut} 名和第 ${cut + 1} 名之间要分出先后`
      );
  }
}

/** 裁定赛果，也用来改判。`by` 是谁裁的；`played` 是打到此刻的比分，没开打就裁定的为 null。 */
export function awardCEETournamentMatch(
  record: CEETournamentRecord,
  matchId: string,
  { ranking, note: reason, by }: { ranking: string[][]; note: string; by: readonly string[] },
  played: Played | null,
  now: number
): CEETournamentRecord {
  const match = requireCEETournamentMatch(record, matchId);
  requireRanking(match, ranking, ceeTournamentFormatOf(record, match).cuts);
  const note = cleanCEETournamentText(reason, "裁定原因", LIMITS.noteLength);
  const score = played ?? { wins: match.entrantIds.map(() => 0), games: [] };
  return keepSchedule(
    patchMatch(record, matchId, {
      result: {
        ...score,
        ranking,
        reason: "awarded",
        completed: match.result?.completed ?? false,
        endedAt: match.result?.endedAt ?? now,
        note,
      },
      awards: [...match.awards, { at: now, by: [...by], ranking, note }],
    }),
    "改判"
  );
}
