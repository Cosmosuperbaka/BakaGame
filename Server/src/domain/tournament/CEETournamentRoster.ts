// ==================== 赛事：名单、邀请与队伍 ====================
// 选手与工作人员是同一张名单：一个人可以既上场又执裁。同样是收记录、给新记录的纯函数。
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  type CEETournamentGrant,
  type CEETournamentPayload,
  type CEETournamentStage,
} from "../../shared/CEETournament";
import {
  ceeTournamentOwnerLabel,
  cleanCEETournamentName,
  replaceCEETournament,
} from "./CEETournamentDirectory";
import {
  ceeTournamentLockedStages,
  ceeTournamentSubstituteIds,
  isCEETournamentApplying,
  isCEETournamentMemberSeated,
  isCEETournamentPlayer,
  type CEETournamentMatchRecord,
  type CEETournamentMemberRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import { AppError } from "../Errors";

type Member = CEETournamentMemberRecord;

// ---------- 查询与检查 ----------

const memberOf = (record: CEETournamentRecord, accountId: string): Member | undefined =>
  record.members.find((member) => member.accountId === accountId);
function requireMember(record: CEETournamentRecord, memberId: string): Member {
  const member = record.members.find((entry) => entry.id === memberId);
  if (!member) throw new AppError("MEMBER_NOT_FOUND", "这个人已经不在名单里了");
  return member;
}
function requireTeam(record: CEETournamentRecord, teamId: string | null): void {
  if (teamId !== null && !record.teams.some((team) => team.id === teamId))
    throw new AppError("TEAM_NOT_FOUND", "这支队伍已经不在了");
}
const isListed = ({ player }: Member) => player === "pending" || player === "approved";
/** 能不能上场：通过的选手，或者能打表演赛的工作人员。 */
export const isCEETournamentCastable = (member: Member): boolean =>
  isCEETournamentPlayer(member) || member.staff.length > 0;
/** 选手之间不能重名，免得冒充别人，也免得对阵图上分不清。 */
function requirePlayerName(record: CEETournamentRecord, label: string, memberId?: string): void {
  const key = label.toLowerCase();
  const taken = record.members.some(
    (member) =>
      member.id !== memberId &&
      (isListed(member) || ceeTournamentSubstituteIds(record).has(member.id)) &&
      member.label.toLowerCase() === key
  );
  if (taken) throw new AppError("NAME_TAKEN", `已经有叫「${label}」的选手，请换一个名字`);
}

/** 还在某场没开打的对局的出场名单里：先调整那场，免得名单里有不该在的人。 */
function requireUnlisted(record: CEETournamentRecord, member: Member): void {
  const listed = record.matches.find(({ frozen, result, substitutions, draft: { contest } }) => {
    // 开打后看的是定下的名单；没开打就裁定了的不会再有人上场。
    if (frozen || result) return false;
    if (
      substitutions?.some(
        ({ originalId, memberId }) => originalId === member.id || memberId === member.id
      )
    )
      return true;
    const picked =
      contest.mode === "node" ? contest.memberIds : contest.sides.flatMap((side) => side.memberIds);
    return picked?.includes(member.id) ?? false;
  });
  if (listed)
    throw new AppError(
      "TOURNAMENT_MEMBER_SEATED",
      `「${member.label}」在「${listed.draft.title}」的出场名单里，请先调整那场对局`
    );
}
/** 上过场的人要一直留在名单上：那些对局靠他认人。换队不受影响，打过的场次记的是当时的队伍。 */
function requireUnseated(record: CEETournamentRecord, member: Member, action: string): void {
  if (isCEETournamentMemberSeated(record, member.id))
    throw new AppError(
      "TOURNAMENT_MEMBER_SEATED",
      `「${member.label}」的对局名单已锁定，不能${action}`
    );
}

/** 参赛方离开：还没排赛的阶段把他从种子里去掉；排过赛的阶段缺一方就对不上，不能走。 */
function unseed(
  record: CEETournamentRecord,
  entrantId: string,
  name: string
): CEETournamentStage[] {
  const locked = ceeTournamentLockedStages(record);
  return record.stages.map((stage) => {
    const seeded = stage.entries.some(
      (entry) => entry.kind === "seeds" && entry.entrantIds.includes(entrantId)
    );
    if (!seeded) return stage;
    if (locked.has(stage.id))
      throw new AppError("ENTRANT_IN_USE", `「${name}」已排进「${stage.name}」的赛程，不能移除`);
    return {
      ...stage,
      entries: stage.entries.map((entry) =>
        entry.kind === "seeds"
          ? { ...entry, entrantIds: entry.entrantIds.filter((seed) => seed !== entrantId) }
          : entry
      ),
    };
  });
}

/** 收回身份的人同时从还没结束的对局上撤下；指定的人都走了，就改回名单上的都可以。 */
function trimCrews(record: CEETournamentRecord): CEETournamentRecord {
  const keep = (ids: string[] | null, role: "referee" | "director") => {
    const kept = ids?.filter((memberId) =>
      record.members.some((member) => member.id === memberId && member.staff.includes(role))
    );
    return kept && kept.length > 0 ? kept : null;
  };
  const trim = (crew: CEETournamentMatchRecord["crew"]) => ({
    ...crew,
    refereeIds: keep(crew.refereeIds, "referee"),
    directorIds: keep(crew.directorIds, "director"),
  });
  return {
    ...record,
    matches: record.matches.map((match) =>
      match.result ? match : { ...match, crew: trim(match.crew) }
    ),
    ...(record.plans && {
      plans: record.plans.map((plan) => ({ ...plan, crew: trim(plan.crew) })),
    }),
  };
}

// ---------- 名单的增改删 ----------

/** 一个 QQ 号对应的人；已经注册的由应用层先查出账号，没注册过的为 null。 */
export interface CEETournamentIdentity {
  readonly qqNumber: string;
  readonly accountId: string | null;
}
/** 对上账号的只留账号，QQ 号不多存一份。 */
const identityOf = ({ accountId, qqNumber }: CEETournamentIdentity) => ({
  accountId,
  qqNumber: accountId === null ? qqNumber : null,
});
const isSamePerson = (member: Member, { accountId, qqNumber }: CEETournamentIdentity) =>
  member.qqNumber === qqNumber || (accountId !== null && member.accountId === accountId);

/** 名单满时先让出最早被拒绝的一份，免得被拒的报名一直占着位置。 */
function addMember(record: CEETournamentRecord, member: Member): CEETournamentRecord {
  if (record.members.length < LIMITS.members)
    return { ...record, members: [...record.members, member] };
  const rejected = record.members.find(
    ({ id, player, staff }) =>
      player === "rejected" && staff.length === 0 && !ceeTournamentSubstituteIds(record).has(id)
  );
  if (!rejected) throw new AppError("TOURNAMENT_FULL", "名单已满");
  return {
    ...record,
    members: [...record.members.filter((entry) => entry !== rejected), member],
  };
}

/** 把名单上的一个人改成新的样子：重名、换队、退出与收回身份的后果都在这里处理。 */
function updateMember(
  record: CEETournamentRecord,
  member: Member,
  patch: Partial<Omit<Member, "id">>
): CEETournamentRecord {
  const next = { ...member, ...patch };
  if (
    (isListed(next) || ceeTournamentSubstituteIds(record).has(member.id)) &&
    (next.label !== member.label || !isListed(member))
  )
    requirePlayerName(record, next.label, member.id);
  const leaving = isCEETournamentPlayer(member) && !isCEETournamentPlayer(next);
  const gone = leaving || (isCEETournamentCastable(member) && !isCEETournamentCastable(next));
  if (gone) requireUnseated(record, member, "移出名单");
  if (gone || next.teamId !== member.teamId) requireUnlisted(record, member);
  const members = record.members.map((entry) => (entry === member ? next : entry));
  const updated = {
    ...record,
    stages: leaving ? unseed(record, member.id, member.label) : record.stages,
    members,
  };
  return trimCrews(updated);
}

/** 从名单上去掉一个人；他用掉的邀请码一起作废，不能再用一次。 */
function dropMember(record: CEETournamentRecord, member: Member): CEETournamentRecord {
  if (ceeTournamentSubstituteIds(record).has(member.id)) {
    requireUnseated(record, member, "移出名单");
    requireUnlisted(record, member);
  }
  const left = updateMember(record, member, { staff: [], player: "none", teamId: null });
  return {
    ...left,
    members: left.members.filter((entry) => entry.id !== member.id),
    invites: left.invites.filter((invite) => invite.memberId !== member.id),
  };
}

const NEW_MEMBER = {
  accountId: null,
  qqNumber: null,
  staff: [],
  player: "none",
  teamId: null,
  teamWish: null,
} satisfies Omit<Member, "id" | "label">;

/** 临时指派也只认站内账号，已在名单上的沿用原名与身份，不替他报名、换队或授予工作人员身份。 */
export function registerCEETournamentSubstitute(
  record: CEETournamentRecord,
  account: { accountId: string; qqNumber: string | null; label: string },
  createId: () => string
): { record: CEETournamentRecord; memberId: string } {
  const { accountId, qqNumber } = account;
  const linked =
    qqNumber === null ? record : linkCEETournamentMember(record, { accountId, qqNumber });
  const existing = memberOf(linked, accountId);
  if (existing) {
    requirePlayerName(linked, existing.label, existing.id);
    return { record: linked, memberId: existing.id };
  }
  const label = cleanCEETournamentName(account.label, "替补名字", LIMITS.labelLength);
  requirePlayerName(linked, label);
  const memberId = createId();
  return {
    record: addMember(linked, { ...NEW_MEMBER, id: memberId, label, accountId, temporary: true }),
    memberId,
  };
}

/** 给一个人放上邀请码或名单里写明的位置：身份只加不减，没写队伍的保持原来的队伍。 */
function grantTo(
  record: CEETournamentRecord,
  existing: Member | undefined,
  identity: Pick<Member, "accountId" | "qqNumber" | "label">,
  { staff, player, teamId }: CEETournamentGrant,
  createId: () => string
): { record: CEETournamentRecord; memberId: string } {
  if (teamId !== null && !player) throw new AppError("INVALID_TEAM", "只有选手才需要分队");
  requireTeam(record, teamId);
  const base = existing ?? { ...NEW_MEMBER, id: createId(), label: identity.label };
  const current = existing ? record : addMember(record, base);
  return {
    record: updateMember(current, base, {
      ...identity,
      staff: [...new Set([...base.staff, ...staff])],
      ...(player && { player: "approved", teamId: teamId ?? base.teamId }),
    }),
    memberId: base.id,
  };
}

/** 接手赛事的账号。 */
export interface CEETournamentOwner {
  readonly accountId: string;
  readonly qqNumber: string;
  readonly name: string;
}
/** 换创建者：和自己建赛时一样带上裁判与导播身份；原来的那位留在名单上，身份不变。 */
export function transferCEETournament(
  record: CEETournamentRecord,
  owner: CEETournamentOwner,
  createId: () => string
): CEETournamentRecord {
  if (record.ownerAccountId === owner.accountId) return record;
  const existing = record.members.find((member) => isSamePerson(member, owner));
  const { record: next } = grantTo(
    record,
    existing,
    { ...identityOf(owner), label: existing?.label ?? ceeTournamentOwnerLabel(owner.name) },
    { staff: ["referee", "director"], player: false, teamId: null },
    createId
  );
  return { ...next, ownerAccountId: owner.accountId };
}

// ---------- 本人的操作 ----------

/** 公开报名；还没审核时可以重新提交来改名，内容相同的重复提交不产生变化。 */
export function applyToCEETournament(
  record: CEETournamentRecord,
  input: { accountId: string; label: string; teamWish: string | null },
  now: number,
  createId: () => string
): CEETournamentRecord {
  const label = cleanCEETournamentName(input.label, "参赛名", LIMITS.labelLength);
  const teamWish =
    input.teamWish === null
      ? null
      : cleanCEETournamentName(input.teamWish, "想去的队伍", LIMITS.teamNameLength);
  const existing = memberOf(record, input.accountId);
  if (existing?.player === "rejected")
    throw new AppError("TOURNAMENT_REJECTED", "这份报名没有通过，如需参赛请联系主办方");
  if (
    existing &&
    isListed(existing) &&
    existing.label === label &&
    (existing.player === "approved" || existing.teamWish === teamWish)
  )
    return record;
  if (existing?.player === "approved")
    throw new AppError("TOURNAMENT_ALREADY_JOINED", "报名已经通过，要修改请联系主办方");
  const { registration } = record.info;
  if (!isCEETournamentApplying(record, now))
    throw new AppError("TOURNAMENT_APPLY_CLOSED", "现在不收报名");
  if (registration.mode === "invite")
    throw new AppError("TOURNAMENT_INVITE_REQUIRED", "这个赛事要凭邀请码加入");
  const base = existing ?? {
    ...NEW_MEMBER,
    id: createId(),
    accountId: input.accountId,
    label,
  };
  return updateMember(existing ? record : addMember(record, base), base, {
    label,
    teamWish,
    player: registration.approval ? "pending" : "approved",
  });
}

/** 还能用的一个邀请码；不对、撤销了或已经用掉的说清是哪一种。 */
export function requireCEETournamentInvite(
  record: CEETournamentRecord,
  code: string,
  now: number
): CEETournamentRecord["invites"][number] {
  const invite = record.invites.find((entry) => entry.code === code);
  if (!invite) throw new AppError("INVITE_NOT_FOUND", "邀请码不对，或者已经撤销");
  if (invite.memberId !== null) throw new AppError("INVITE_USED", "这个邀请码已经用过了");
  if (invite.grant.player && !isCEETournamentApplying(record, now))
    throw new AppError("TOURNAMENT_APPLY_CLOSED", "现在不收报名");
  return invite;
}

/** 凭一次性邀请码进名单，不用再审。 */
export function joinCEETournament(
  record: CEETournamentRecord,
  input: { accountId: string; code: string; label: string },
  now: number,
  createId: () => string
): CEETournamentRecord {
  const label = cleanCEETournamentName(input.label, "参赛名", LIMITS.labelLength);
  const invite = requireCEETournamentInvite(record, input.code, now);
  const { grant } = invite;
  const existing = memberOf(record, input.accountId);
  const gains =
    !existing ||
    grant.staff.some((role) => !existing.staff.includes(role)) ||
    (grant.player && !isCEETournamentPlayer(existing)) ||
    (grant.teamId !== null && grant.teamId !== existing.teamId);
  // 没有新增任何位置的码留给别人用，不要白白用掉。
  if (!gains) throw new AppError("TOURNAMENT_ALREADY_JOINED", "你已经在名单里了，不需要这个邀请码");
  const identity = { accountId: input.accountId, qqNumber: null, label };
  const granted = grantTo(record, existing, identity, grant, createId);
  return {
    ...granted.record,
    invites: granted.record.invites.map((entry) =>
      entry === invite ? { ...entry, memberId: granted.memberId } : entry
    ),
  };
}

/** 退出：同时是工作人员的只撤掉选手身份。 */
export function withdrawFromCEETournament(
  record: CEETournamentRecord,
  accountId: string
): CEETournamentRecord {
  const member = memberOf(record, accountId);
  if (!member || !isListed(member))
    throw new AppError("TOURNAMENT_NOT_APPLIED", "没有可以撤回的报名");
  return member.staff.length > 0 || accountId === record.ownerAccountId
    ? updateMember(record, member, { player: "none", teamId: null, teamWish: null })
    : dropMember(record, member);
}

/** 预填名单里还没登录过的人，登录后按 QQ 号对上账号，之后只留账号。 */
export function linkCEETournamentMember(
  record: CEETournamentRecord,
  account: { accountId: string; qqNumber: string }
): CEETournamentRecord {
  const waiting = record.members.find((member) => member.qqNumber === account.qqNumber);
  if (!waiting || memberOf(record, account.accountId)) return record;
  return updateMember(record, waiting, identityOf(account));
}

// ---------- 主办方的操作 ----------

/** 预填名单的一行。 */
export interface CEETournamentRosterRow extends CEETournamentIdentity {
  readonly label: string;
  readonly grant: CEETournamentGrant;
}
export const fillCEETournamentRoster = (
  record: CEETournamentRecord,
  rows: readonly CEETournamentRosterRow[],
  createId: () => string
): CEETournamentRecord =>
  rows.reduce((current, row) => {
    const existing = current.members.find((member) => isSamePerson(member, row));
    const identity = {
      ...identityOf(row),
      label: cleanCEETournamentName(row.label, "名字", LIMITS.labelLength),
    };
    return grantTo(current, existing, identity, row.grant, createId).record;
  }, record);

/** 审核、改名、分队、安排身份与改绑账号。 */
export function changeCEETournamentMember(
  record: CEETournamentRecord,
  change: Pick<
    CEETournamentPayload<"cee.tournament.member">,
    "memberId" | "label" | "staff" | "player" | "teamId"
  >,
  rebind: CEETournamentIdentity | null
): CEETournamentRecord {
  const member = requireMember(record, change.memberId);
  const { staff, player, teamId } = change;
  if (teamId !== null && player !== "approved")
    throw new AppError("INVALID_TEAM", "只有通过的选手才需要分队");
  requireTeam(record, teamId);
  if (rebind) {
    if (member.accountId === record.ownerAccountId)
      throw new AppError("FORBIDDEN", "不能把创建者换成别人");
    requireUnseated(record, member, "换成别人");
    if (
      record.matches.some((match) =>
        match.substitutions?.some(
          ({ originalId, memberId }) => originalId === member.id || memberId === member.id
        )
      )
    )
      throw new AppError("TOURNAMENT_MEMBER_SEATED", "请先撤销涉及这名选手的替补安排");
    if (record.members.some((entry) => entry !== member && isSamePerson(entry, rebind)))
      throw new AppError("MEMBER_EXISTS", "这个 QQ 号已经在名单里了");
  }
  const label = cleanCEETournamentName(change.label, "名字", LIMITS.labelLength);
  return updateMember(record, member, {
    ...(rebind && identityOf(rebind)),
    label,
    staff,
    player,
    teamId,
  });
}

export function removeCEETournamentMember(
  record: CEETournamentRecord,
  memberId: string
): CEETournamentRecord {
  const member = requireMember(record, memberId);
  if (member.accountId === record.ownerAccountId)
    throw new AppError("FORBIDDEN", "不能把创建者移出名单");
  return dropMember(record, member);
}

export function createCEETournamentInvites(
  record: CEETournamentRecord,
  grant: CEETournamentGrant,
  codes: readonly string[]
): CEETournamentRecord {
  if (!grant.player && grant.staff.length === 0)
    throw new AppError("INVALID_INVITE", "邀请码至少要给一个身份");
  if (grant.teamId !== null && !grant.player)
    throw new AppError("INVALID_TEAM", "只有选手才需要分队");
  if (grant.player && record.info.registration.mode === "closed")
    throw new AppError("TOURNAMENT_APPLY_CLOSED", "现在设的是不收报名，选手请直接填进名单");
  requireTeam(record, grant.teamId);
  const unused = record.invites.filter((invite) => invite.memberId === null).length;
  if (unused + codes.length > LIMITS.invites)
    throw new AppError("TOURNAMENT_FULL", `没用掉的邀请码最多留 ${LIMITS.invites} 个`);
  return {
    ...record,
    invites: [...record.invites, ...codes.map((code) => ({ code, grant, memberId: null }))],
  };
}
/** 撤销还没用掉的；已经用掉的跟着人走，不在这里删。 */
export const revokeCEETournamentInvites = (
  record: CEETournamentRecord,
  codes: readonly string[]
): CEETournamentRecord => ({
  ...record,
  invites: record.invites.filter(
    (invite) => invite.memberId !== null || !codes.includes(invite.code)
  ),
});

/** 队伍表：带编号的是改名，没带的是新增，漏掉的是删除。 */
export function changeCEETournamentTeams(
  record: CEETournamentRecord,
  revision: number,
  rows: CEETournamentPayload<"cee.tournament.teams">["teams"],
  createId: () => string
): CEETournamentRecord {
  const kept = new Set(rows.flatMap((row) => row.id ?? []));
  const known = record.teams.filter((team) => kept.has(team.id));
  if (known.length !== rows.filter((row) => row.id !== null).length)
    throw new AppError("TEAM_NOT_FOUND", "队伍列表已经变化，请核对后重新保存");
  const seen = new Set<string>();
  const teams = rows.map((row) => {
    const name = cleanCEETournamentName(row.name, "队名", LIMITS.teamNameLength);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new AppError("NAME_TAKEN", `有两支队伍都叫「${name}」`);
    seen.add(key);
    return { id: row.id ?? createId(), name };
  });
  const removed = record.teams.filter((team) => !kept.has(team.id));
  const stages = removed.reduce(
    (current, team) => unseed({ ...record, stages: current }, team.id, team.name),
    record.stages
  );
  const stay = (teamId: string | null) => (teamId !== null && kept.has(teamId) ? teamId : null);
  return replaceCEETournament(record, revision, {
    teams,
    stages,
    members: record.members.map((member) => ({ ...member, teamId: stay(member.teamId) })),
    invites: record.invites.map((invite) => ({
      ...invite,
      grant: { ...invite.grant, teamId: stay(invite.grant.teamId) },
    })),
  });
}
