// ==================== 单场替补与整届席位归属 ====================
import type {
  CEETournamentSubstitution,
  CEETournamentSubstitutionStanding,
} from "../../shared/CEETournament";
import { AppError } from "../Errors";
import { ceeTournamentLineupOf, requireCEETournamentMatch } from "./CEETournamentArrangement";
import {
  canStillPlayCEETournamentMatch,
  ceeTournamentPhaseOf,
  ceeTournamentSubstituteIds,
  type CEETournamentMatchRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";

/** 第一题锁定整场：不改赛程里的队伍或个人编号，只换这一场实际出席的人。 */
export function substituteCEETournamentMember(
  record: CEETournamentRecord,
  matchId: string,
  originalId: string,
  memberId: string | null,
  now: number
): CEETournamentRecord {
  const match = requireCEETournamentMatch(record, matchId);
  if (match.frozen || match.result || now >= match.draft.endAt)
    throw new AppError("MATCH_STARTED", "只能在这场开题前安排替补");
  const replacements = match.substitutions ?? [];
  const substitutions = replacements.filter((entry) => entry.originalId !== originalId);
  if (memberId !== null) substitutions.push({ originalId, memberId });
  else if (replacements.length === substitutions.length)
    throw new AppError("INVALID_LINEUP", "这个席位没有安排替补");
  const changed: CEETournamentMatchRecord = { ...match, substitutions };
  if (!substitutions.length) delete changed.substitutions;
  return {
    ...record,
    matches: record.matches.map((entry) => (entry === match ? changed : entry)),
  };
}

/** 改分队、改出场名单和连带撤销对局也会影响替补，和直接指派一样在换上新记录前检查。 */
export function checkCEETournamentSubstitutions(record: CEETournamentRecord): CEETournamentRecord {
  const assigned = ceeTournamentSubstituteIds(record);
  for (const match of record.matches) {
    if (!match.substitutions?.length || match.frozen) continue;
    const lineup = ceeTournamentLineupOf(record, { ...match, substitutions: [] });
    const originals = new Set(lineup.map(({ memberId }) => memberId));
    const occupied = new Set(originals);
    for (const { originalId, memberId } of match.substitutions) {
      if (!originals.delete(originalId))
        throw new AppError(
          "INVALID_LINEUP",
          `「${match.draft.title}」的原选手不在出场名单上，请先调整替补`
        );
      if (occupied.has(memberId))
        throw new AppError("INVALID_LINEUP", "同一场不能由一人占用两个席位，也不能替自己出场");
      if (!record.members.some((member) => member.id === memberId && member.accountId))
        throw new AppError("MEMBER_NOT_FOUND", "替补需要有效的站内账号");
      occupied.add(memberId);
    }
  }
  const members = record.members.filter(
    (member) =>
      !member.temporary ||
      assigned.has(member.id) ||
      member.player !== "none" ||
      member.staff.length > 0 ||
      member.accountId === record.ownerAccountId
  );
  return members.length === record.members.length ? record : { ...record, members };
}

/** 对局上的名字始终取当场快照，不因后来改名或最终接替而改写。 */
export function ceeTournamentSubstitutionsOf(
  record: CEETournamentRecord,
  match: CEETournamentMatchRecord
): CEETournamentSubstitution[] {
  if (!match.substitutions?.length) return [];
  return ceeTournamentLineupOf(record, match).flatMap(({ original, memberId, entrantId, label }) =>
    original
      ? [{ originalId: original.id, originalLabel: original.label, memberId, label, entrantId }]
      : []
  );
}

function completedGamesOf({ completedGames, result }: CEETournamentMatchRecord): number {
  if (completedGames !== undefined) return completedGames;
  if (!result) return 0;
  // 兼容旧赛事。多局制每个打完的小局都分胜负，提前裁定时最后一项比分可能是一局残局。
  return result.completed ? result.games.length : result.wins.reduce((sum, wins) => sum + wins, 0);
}

/** 每名替补独立和本席整届的实打局数比较。未开题的判胜、表演赛和没打完的小局都不占分母。 */
export function ceeTournamentSubstitutionStandings(
  record: CEETournamentRecord,
  now: number
): CEETournamentSubstitutionStanding[] {
  if (!ceeTournamentSubstituteIds(record).size) return [];
  const totals = new Map<string, number>();
  const bySeat = new Map<string, Map<string, number>>();
  let pending = false;
  for (const match of record.matches) {
    if (match.draft.contest.mode !== "node") continue;
    if (canStillPlayCEETournamentMatch(match, now)) pending = true;
    const games = completedGamesOf(match);
    for (const seat of match.frozen?.seats ?? []) {
      const id = seat.original?.id ?? seat.memberId;
      totals.set(id, (totals.get(id) ?? 0) + games);
    }
    for (const { originalId, memberId } of match.substitutions ?? []) {
      const pair = bySeat.get(originalId) ?? new Map<string, number>();
      pair.set(memberId, (pair.get(memberId) ?? 0) + games);
      bySeat.set(originalId, pair);
    }
  }
  // 大厅按赛事日期归档，最后一场仍可能答完最后一题，让本席的实打局数再多一局。
  const final = !pending && ceeTournamentPhaseOf(record, now) === "finished";
  const names = new Map(record.members.map(({ id, label }) => [id, label]));
  return [...bySeat].flatMap(([originalId, pair]) => {
    const totalGames = totals.get(originalId) ?? 0;
    return [...pair].map(([memberId, games]) => ({
      originalId,
      originalLabel: names.get(originalId)!,
      memberId,
      label: names.get(memberId)!,
      games,
      totalGames,
      tookOver: final ? games * 2 > totalGames : null,
    }));
  });
}

export function ceeTournamentSuccessorsOf(standings: readonly CEETournamentSubstitutionStanding[]) {
  return new Map(
    standings.flatMap(({ originalId, memberId, label, tookOver }) =>
      tookOver ? [[originalId, { id: memberId, label }] as const] : []
    )
  );
}
