// ==================== MVP 与 EVP ====================
// 记录里只有怎么评，评出来的是谁由数据与名次推导：改判之后跟着变。算法在共享契约里，管理页的预览用同一套。
import {
  pickCEETournamentStars,
  totalCEETournamentStats,
  type CEETournamentMatchStats,
  type CEETournamentStar,
  type CEETournamentStarRules,
} from "../../shared/CEETournament";
import { AppError } from "../Errors";
import { replaceCEETournament } from "./CEETournamentDirectory";
import {
  ceeTournamentPhaseOf,
  ceeTournamentScheduleOf,
  ceeTournamentParticipantIds,
  type CEETournamentRecord,
} from "./CEETournamentRecord";

/** 两个奖项各怎么评，没定过的由系统按数据评。提前挑好的人后来不是选手了，就不再算他。 */
export function ceeTournamentStarRulesOf(record: CEETournamentRecord): CEETournamentStarRules {
  const { MVP, EVP } = record.stars ?? { MVP: { by: "data" }, EVP: { by: "data" } };
  const players = ceeTournamentParticipantIds(record);
  const present = <R extends CEETournamentStarRules["MVP" | "EVP"]>(rule: R): R =>
    rule.by === "host"
      ? { ...rule, memberIds: rule.memberIds.filter((memberId) => players.has(memberId)) }
      : rule;
  return { MVP: present(MVP), EVP: present(EVP) };
}

export function changeCEETournamentStars(
  record: CEETournamentRecord,
  revision: number,
  stars: CEETournamentStarRules
): CEETournamentRecord {
  const { MVP, EVP } = stars;
  const mvp = MVP.by === "host" ? MVP.memberIds : [];
  const evp = EVP.by === "host" ? EVP.memberIds : [];
  const players = ceeTournamentParticipantIds(record);
  if (![...mvp, ...evp].every((memberId) => players.has(memberId)))
    throw new AppError("INVALID_STARS", "只能颁给这个赛事的选手");
  if (mvp.some((memberId) => evp.includes(memberId)))
    throw new AppError("INVALID_STARS", "同一个人不能既是 MVP 又是 EVP");
  return replaceCEETournament(record, revision, { stars });
}

/**
 * 评出来的 MVP 与 EVP，赛事结束才公布。时间到了但名次没全部决出的，说不清谁是冠亚军，
 * 按数据评的就不评，只公布主办方颁的。
 */
export function settleCEETournamentStars(
  record: CEETournamentRecord,
  matches: readonly CEETournamentMatchStats[],
  now: number
): CEETournamentStar[] {
  if (record.chronicle || ceeTournamentPhaseOf(record, now) !== "finished") return [];
  const { finished, boards } = ceeTournamentScheduleOf(record);
  const { MVP, EVP } = ceeTournamentStarRulesOf(record);
  // 先撤下还不能评的奖，再按人去重，免得预览的 MVP 占掉主办方颁的 EVP。
  const rules: CEETournamentStarRules = {
    MVP: !finished && MVP.by === "data" ? { by: "none" } : MVP,
    EVP: !finished && EVP.by === "data" ? { by: "none" } : EVP,
  };
  const totals = new Map(
    totalCEETournamentStats(matches).map(({ memberId, ...total }) => [memberId, total])
  );
  return pickCEETournamentStars(rules, matches, boards).map((star) => ({
    ...star,
    total: totals.get(star.memberId) ?? null,
  }));
}
