// ==================== 赛事：谁能看、谁能做什么 ====================
// 身份全部由名单、每场的安排与账号推出，不另存；页面上给不给按钮与命令放不放行用同一份判断。
import {
  CEE_TOURNAMENT_STAFF,
  type CEETournamentDuty,
  type CEETournamentStaffMember,
} from "../../shared/CEETournament";
import { ceeTournamentLineupOf } from "../../domain/tournament/CEETournamentArrangement";
import { ceeTournamentSubstituteIds } from "../../domain/tournament/CEETournamentRecord";
import type { CEETournamentGambler } from "../../domain/tournament/CEETournamentPredictions";
import type {
  CEETournamentMatchRecord,
  CEETournamentMemberRecord,
  CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";

/** 账号在本站的身份，与具体赛事无关。 */
export interface CEETournamentAccount {
  /** BakaGame 管理员：对任何赛事都有全部权限。 */
  readonly admin: boolean;
  /** 有共建者徽章，可以办赛。 */
  readonly builder: boolean;
  readonly qqNumber: string | null;
  /** 昵称。 */
  readonly name: string;
}
/** 赛事要向账号系统查的两件事。 */
export interface CEETournamentAccounts {
  /** 账号不存在或被封禁为 null。 */
  identify(accountId: string): Promise<CEETournamentAccount | null>;
  /** 这些 QQ 号各是哪个账号；还没注册的不在结果里。 */
  findByQqNumbers(qqNumbers: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

/** 来看赛事的人；没登录时账号为 null。 */
export interface CEETournamentVisitor {
  readonly accountId: string | null;
  readonly admin: boolean;
}
const ANYONE: CEETournamentVisitor = { accountId: null, admin: false };

export const ceeTournamentMemberOf = (
  record: CEETournamentRecord,
  { accountId }: Pick<CEETournamentVisitor, "accountId">
): CEETournamentMemberRecord | undefined =>
  accountId === null ? undefined : record.members.find((entry) => entry.accountId === accountId);

// ---------- 赛事 ----------

export function ceeTournamentDutiesOf(
  record: CEETournamentRecord,
  visitor: Pick<CEETournamentVisitor, "accountId">
): CEETournamentDuty[] {
  const member = ceeTournamentMemberOf(record, visitor);
  const duties: CEETournamentDuty[] = CEE_TOURNAMENT_STAFF.filter((role) =>
    member?.staff.includes(role)
  );
  if (record.ownerAccountId === visitor.accountId) duties.unshift("owner");
  if (member?.player === "approved") duties.push("player");
  if (member && ceeTournamentSubstituteIds(record).has(member.id)) duties.push("substitute");
  if (member?.player === "pending") duties.push("applicant");
  return duties;
}
/** 能不能看赛况：名单上的人总能看，等审核的与外人要看赛事公不公开。 */
export const canViewCEETournament = (
  visibility: CEETournamentRecord["info"]["visibility"],
  duties: readonly CEETournamentDuty[]
): boolean => visibility !== "members" || duties.some((duty) => duty !== "applicant");

export interface CEETournamentAccess {
  readonly duties: CEETournamentDuty[];
  /** 创建者、管理员与站点管理员。 */
  readonly manage: boolean;
  /** 创建者，只有他能在赛事页里删除赛事。 */
  readonly own: boolean;
  /** 能看赛况；不能的只看得到主页。 */
  readonly open: boolean;
}
export function accessCEETournament(
  record: CEETournamentRecord,
  visitor: CEETournamentVisitor = ANYONE
): CEETournamentAccess {
  const duties = ceeTournamentDutiesOf(record, visitor);
  const own = duties.includes("owner");
  return {
    duties,
    own,
    manage: own || visitor.admin || duties.includes("admin"),
    open: visitor.admin || canViewCEETournament(record.info.visibility, duties),
  };
}

export const ceeTournamentGamblerOf = (
  record: CEETournamentRecord,
  visitor: CEETournamentVisitor
): CEETournamentGambler => ({
  memberId: ceeTournamentMemberOf(record, visitor)?.id ?? null,
  manage: accessCEETournament(record, visitor).manage,
});

/** 赛事工作人员跨房执裁、管房，不看某一场的指派。单有导播身份不算裁判。 */
export const canRunCEETournamentPractices = ({ manage, duties }: CEETournamentAccess): boolean =>
  manage || duties.includes("referee");

/** 选手和已安排的替补可以自行开房，不能因此管理其他人的房间。 */
export const canCreateCEETournamentPractice = (
  record: CEETournamentRecord,
  access: CEETournamentAccess
): boolean =>
  !record.chronicle &&
  (canRunCEETournamentPractices(access) ||
    access.duties.includes("player") ||
    access.duties.includes("substitute"));

// ---------- 一场对局 ----------

/** 名单上的工作人员，连同各自的身份。 */
export const ceeTournamentStaffOf = ({
  members,
}: Pick<CEETournamentRecord, "members">): CEETournamentStaffMember[] =>
  members
    .filter(({ staff }) => staff.length > 0)
    .map(({ id, label, staff }) => ({ id, label, roles: staff }));

/** 有资格执裁或导播这一场的成员；坐在场上的人不能同时管自己这一场。 */
export function ceeTournamentCrewOf(
  record: CEETournamentRecord,
  match: CEETournamentMatchRecord,
  role: "referee" | "director"
): CEETournamentMemberRecord[] {
  const { refereeIds, directorIds } = match.crew;
  const chosen = role === "referee" ? refereeIds : directorIds;
  const seated = new Set(ceeTournamentLineupOf(record, match).map((seat) => seat.memberId));
  return record.members.filter(
    ({ id, staff }) =>
      staff.includes(role) && !seated.has(id) && (chosen === null || chosen.includes(id))
  );
}

const entrances = new WeakMap<CEETournamentRecord, ReadonlyMap<string, string[]>>();
/** 每个成员能以选手、裁判或导播的身份进哪几场；记录从不原地修改，同一份只算一次。 */
export function ceeTournamentEntrancesOf(
  record: CEETournamentRecord
): ReadonlyMap<string, string[]> {
  const known = entrances.get(record);
  if (known) return known;
  const byMember = new Map<string, string[]>(record.members.map(({ id }) => [id, []]));
  for (const match of record.matches)
    for (const memberId of new Set([
      ...ceeTournamentLineupOf(record, match).map((seat) => seat.memberId),
      ...ceeTournamentCrewOf(record, match, "referee").map(({ id }) => id),
      ...ceeTournamentCrewOf(record, match, "director").map(({ id }) => id),
    ]))
      byMember.get(memberId)?.push(match.id);
  entrances.set(record, byMember);
  return byMember;
}

/** 一个人在一场对局里的身份。 */
export interface CEETournamentMatchRole {
  readonly memberId: string | null;
  readonly duties: CEETournamentDuty[];
  /** 他坐的席位。坐在场上的人只算选手，别的身份在这一场里都不生效。 */
  readonly seatId: string | null;
  readonly manage: boolean;
  readonly referee: boolean;
  readonly director: boolean;
}
export function ceeTournamentMatchRoleOf(
  record: CEETournamentRecord,
  match: CEETournamentMatchRecord,
  visitor: CEETournamentVisitor
): CEETournamentMatchRole {
  const memberId = ceeTournamentMemberOf(record, visitor)?.id ?? null;
  const isIn = (members: readonly { id: string }[]) => members.some(({ id }) => id === memberId);
  if (ceeTournamentLineupOf(record, match).some((seat) => seat.memberId === memberId))
    return {
      memberId,
      duties: ["player"],
      seatId: memberId,
      manage: false,
      referee: false,
      director: false,
    };
  const { duties, manage } = accessCEETournament(record, visitor);
  const referee = isIn(ceeTournamentCrewOf(record, match, "referee"));
  const director = isIn(ceeTournamentCrewOf(record, match, "director"));
  return {
    memberId,
    seatId: null,
    manage,
    referee,
    director,
    // 没被指定到这一场的裁判与导播，在这里只是观众。
    duties: duties.filter(
      (duty) =>
        duty === "owner" ||
        duty === "admin" ||
        (duty === "referee" && referee) ||
        (duty === "director" && director)
    ),
  };
}
