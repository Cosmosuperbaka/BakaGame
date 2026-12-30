import type {
  CEETournamentGrant,
  CEETournamentInviteView,
  CEETournamentMemberView,
  CEETournamentPayload,
  CEETournamentRosterEntry,
  CEETournamentSelfView,
  CEETournamentStaffRole,
  CEETournamentTeam,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  CEE_TOURNAMENT_STAFF,
  QQ_NUMBER_PATTERN,
} from "@bakagame/shared/values";
import { TOURNAMENT_DUTY_TEXT } from "./Labels";

// ==================== 名单 ====================

const key = (name: string) => name.trim().toLowerCase();
const teamNamed = (teams: readonly CEETournamentTeam[], name: string) =>
  teams.find((team) => key(team.name) === key(name));

/** 粘贴进来的一行。 */
export interface RosterLine {
  /** 原文里的第几行，从 1 起。 */
  line: number;
  qqNumber: string;
  label: string;
  /** 写了队伍才有。 */
  teamName: string | null;
  /** 对得上现有队伍才有。 */
  teamId: string | null;
  /** 这一行还不能提交的原因。 */
  problem: string | null;
}

const split = (text: string, mark: RegExp) => text.split(mark).map((cell) => cell.trim());
/**
 * 拆成「QQ 号、参赛名、队伍」三格。表格里复制出来的按制表符分；手写的先取开头的 QQ 号，后面有逗号的
 * 按逗号分，QQ 号后面用的是顿号的按顿号分。只用空格隔开的，末尾若是现有队伍的名字就认作队伍，
 * 其余都算名字：名字里有空格很常见，猜成一支还没有的队伍，这个人就加不进来。
 */
function cells(text: string, teams: readonly CEETournamentTeam[]): string[] {
  if (text.includes("\t")) return split(text, /\t/);
  const [, qqNumber = "", mark = "", rest = ""] =
    /^([^\s,，、]*)\s*([,，、]?)\s*(.*)$/.exec(text) ?? [];
  if (/[,，]/.test(rest)) return [qqNumber, ...split(rest, /[,，]/)];
  if (mark === "、") return [qqNumber, ...split(rest, /、/)];
  const words = rest.split(/\s+/);
  for (let from = 1; from < words.length; from++)
    if (teamNamed(teams, words.slice(from).join(" ")))
      return [qqNumber, words.slice(0, from).join(" "), words.slice(from).join(" ")];
  return [qqNumber, words.join(" ")];
}

/** 表头那一行：第一格不是号码，写着 QQ。 */
const isHeading = (cell: string) => /qq/i.test(cell) && !/\d/.test(cell);

function lineProblem(
  { qqNumber, label, teamName, teamId }: Omit<RosterLine, "problem">,
  before: readonly RosterLine[]
): string | null {
  if (!QQ_NUMBER_PATTERN.test(qqNumber)) return "开头要写 QQ 号";
  if (!label) return "QQ 号后面要写参赛名";
  if (label.length > LIMITS.labelLength) return `参赛名最多 ${LIMITS.labelLength} 个字`;
  const same = before.find((other) => other.qqNumber === qqNumber);
  if (same) return `和第 ${same.line} 行是同一个 QQ 号`;
  const alike = before.find((other) => key(other.label) === key(label));
  if (alike) return `和第 ${alike.line} 行重名`;
  if (teamName && teamName.length > LIMITS.teamNameLength)
    return `队伍名最多 ${LIMITS.teamNameLength} 个字`;
  if (teamName && !teamId) return `还没有「${teamName}」这支队伍`;
  return null;
}

/** 一行一人地读粘贴进来的名单；空行与表头跳过，行号仍按原文算。 */
export function parseRoster(text: string, teams: readonly CEETournamentTeam[]): RosterLine[] {
  const lines: RosterLine[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    const [qqNumber = "", label = "", team = ""] = cells(raw.trim(), teams);
    if (!lines.length && isHeading(qqNumber)) continue;
    const known = team ? teamNamed(teams, team) : undefined;
    const line = {
      line: index + 1,
      qqNumber,
      label,
      teamName: known?.name ?? (team || null),
      teamId: known?.id ?? null,
    };
    lines.push({ ...line, problem: lineProblem(line, lines) });
  }
  return lines;
}

/** 名单里写了、赛事里还没有的队伍，各写一次。 */
export function missingTeams(lines: readonly RosterLine[]): string[] {
  const names = new Map<string, string>();
  for (const { teamName, teamId } of lines)
    if (
      teamName &&
      !teamId &&
      teamName.length <= LIMITS.teamNameLength &&
      !names.has(key(teamName))
    )
      names.set(key(teamName), teamName);
  return [...names.values()];
}

/** 一个一个填时正在填的那个人。 */
export type RosterPerson = Pick<RosterLine, "qqNumber" | "label">;
/** 填到一半的号码先不挑剔；写了别的字、写得太长，或已经接着填名字了才说。 */
export const isWrongQqNumber = ({ qqNumber, label }: RosterPerson): boolean => {
  const typed = qqNumber.trim();
  const typing = !label.trim() && /^\d{0,11}$/.test(typed);
  return typed !== "" && !typing && !QQ_NUMBER_PATTERN.test(typed);
};
/** 还差什么才能加这个人；能加了为 null。 */
export function personProblem({ qqNumber, label }: RosterPerson): string | null {
  if (!QQ_NUMBER_PATTERN.test(qqNumber.trim())) return "先填他的 QQ 号";
  return label.trim() ? null : "再填参赛名";
}

/** 要交上去的样子：没写队伍的用整批设定的那一支，不是选手的不分队。 */
export const rosterEntries = (
  lines: readonly Pick<RosterLine, "qqNumber" | "label" | "teamId">[],
  grant: CEETournamentGrant
): CEETournamentRosterEntry[] =>
  lines.map(({ qqNumber, label, teamId }) => ({
    qqNumber,
    label,
    grant: { ...grant, teamId: grant.player ? (teamId ?? grant.teamId) : null },
  }));

/** 名单上怎么写一个人的身份：管着赛事的几样逐个列，是不是选手另说。创建者什么都能管，不再写管理员。 */
export const memberIdentity = ({
  creator,
  staff,
  player,
}: Pick<CEETournamentMemberView, "creator" | "staff" | "player">): {
  duties: string[];
  playing: string | null;
} => ({
  duties: [
    ...(creator ? ["创建者"] : []),
    ...staff
      .filter((role) => !creator || role !== "admin")
      .map((role) => TOURNAMENT_DUTY_TEXT[role]),
  ],
  playing: player === "approved" ? TOURNAMENT_DUTY_TEXT.player : null,
});

// ---------- 找人 ----------

export const ROSTER_FILTER_TEXT = {
  all: "所有人",
  player: "选手",
  teamless: "没分队的选手",
  admin: "管理员",
  referee: "裁判",
  director: "导播",
  awaiting: "还没登录过的",
  rejected: "报名没通过的",
} as const;
type RosterRole = keyof typeof ROSTER_FILTER_TEXT;
/** 按身份筛，或只看某一支队伍。 */
export type RosterFilter = RosterRole | `team:${string}`;

const isStaff = (role: CEETournamentStaffRole) => (member: CEETournamentMemberView) =>
  member.staff.includes(role);
const MATCHES: Record<RosterRole, (member: CEETournamentMemberView) => boolean> = {
  all: () => true,
  player: ({ player }) => player === "approved",
  teamless: ({ player, teamId }) => player === "approved" && teamId === null,
  admin: (member) => member.creator || member.staff.includes("admin"),
  referee: isStaff("referee"),
  director: isStaff("director"),
  awaiting: ({ awaiting }) => awaiting !== null,
  rejected: ({ player }) => player === "rejected",
};
const matcher = (filter: RosterFilter) =>
  filter in MATCHES
    ? MATCHES[filter as RosterRole]
    : ({ teamId }: CEETournamentMemberView) => teamId === filter.slice("team:".length);

/** 名单上要列出的人：创建者打头，工作人员其次，选手按队伍排在一起，没通过的垫底；待审核的另有一块，不在内。 */
export function rosterRows(
  members: readonly CEETournamentMemberView[],
  teams: readonly CEETournamentTeam[],
  { query, filter }: { query: string; filter: RosterFilter }
): CEETournamentMemberView[] {
  const order = new Map(teams.map(({ id }, index) => [id, index]));
  const rank = ({ creator, player, teamId }: CEETournamentMemberView) => {
    if (creator) return -2;
    if (player === "rejected") return teams.length + 1;
    if (player !== "approved") return -1;
    return (teamId === null ? undefined : order.get(teamId)) ?? teams.length;
  };
  return members
    .filter(({ player }) => player !== "pending")
    .filter(matcher(filter))
    .filter(({ label }) => key(label).includes(key(query)))
    .sort((left, right) => rank(left) - rank(right));
}

/** 报名时想去的队伍已经有了，通过时直接分进去。 */
export const wishedTeam = (
  { teamWish }: Pick<CEETournamentMemberView, "teamWish">,
  teams: readonly CEETournamentTeam[]
): CEETournamentTeam | null => (teamWish ? (teamNamed(teams, teamWish) ?? null) : null);

/** 审核和编辑都会写回整行，只比较这名成员的资料，不受其他人的推送影响。 */
export const sameRosterMember = (before: CEETournamentMemberView, now: CEETournamentMemberView) =>
  before.id === now.id &&
  before.label === now.label &&
  before.creator === now.creator &&
  before.player === now.player &&
  before.teamId === now.teamId &&
  before.teamWish === now.teamWish &&
  before.awaiting === now.awaiting &&
  before.seated === now.seated &&
  before.staff.length === now.staff.length &&
  before.staff.every((role) => now.staff.includes(role));

/** 把名单上的一个人改成什么样；没写的照旧。待审核的一经改动就算通过，不再是选手的不留在队里。 */
export function memberChange(
  { id, label, staff, player, teamId }: CEETournamentMemberView,
  patch: Partial<Omit<CEETournamentPayload<"cee.tournament.member">, "tournamentId" | "memberId">>
): Omit<CEETournamentPayload<"cee.tournament.member">, "tournamentId"> {
  const status = patch.player ?? (player === "pending" ? "approved" : player);
  return {
    memberId: id,
    qqNumber: patch.qqNumber ?? null,
    label: patch.label ?? label,
    staff: patch.staff ?? staff,
    player: status,
    teamId: status === "approved" ? (patch.teamId === undefined ? teamId : patch.teamId) : null,
  };
}

// ---------- 队伍 ----------

/** 编辑中的一支队伍；新加的还没有编号，靠 `key` 认。 */
export interface TeamDraft {
  key: string;
  id: string | null;
  name: string;
}
export const teamDrafts = (teams: readonly CEETournamentTeam[]): TeamDraft[] =>
  teams.map(({ id, name }) => ({ key: id, id, name }));

/** 还不能存的队伍各是什么问题。 */
export function teamProblems(teams: readonly TeamDraft[]): Map<string, string> {
  const problems = new Map<string, string>();
  const seen = new Set<string>();
  for (const team of teams) {
    const name = key(team.name);
    if (!name) problems.set(team.key, "还没起名字");
    else if (seen.has(name)) problems.set(team.key, "和另一支队伍重名");
    seen.add(name);
  }
  return problems;
}

// ---------- 邀请码 ----------

/** 同样身份、同一支队伍的邀请码归在一起，次序按先生成的来。 */
export function inviteBatches(
  invites: readonly CEETournamentInviteView[]
): { grant: CEETournamentGrant; codes: string[] }[] {
  const batches = new Map<string, { grant: CEETournamentGrant; codes: string[] }>();
  for (const { code, grant, memberId } of invites) {
    if (memberId !== null) continue;
    const id = JSON.stringify([grant.player, grant.teamId, [...grant.staff].sort()]);
    const batch = batches.get(id) ?? { grant, codes: [] };
    batch.codes.push(code);
    batches.set(id, batch);
  }
  return [...batches.values()];
}

/** 名单上的这一行就是自己，管着赛事靠的也是这一行：撤掉就再也进不来，所以只能由别人来撤。 */
export const isOwnAdminRow = (
  self: CEETournamentSelfView | null,
  { id, staff }: Pick<CEETournamentMemberView, "id" | "staff">
): boolean => self !== null && !self.own && self.member?.id === id && staff.includes("admin");

/** 管理员这一格点不动时写什么，点得动的为空：创建者本来就什么都能改，自己的要由别人来撤。 */
export const lockedAdminText = (
  self: CEETournamentSelfView | null,
  member: Pick<CEETournamentMemberView, "id" | "staff" | "creator">
): string | null => {
  if (member.creator) return "创建者";
  return isOwnAdminRow(self, member) ? "管理员" : null;
};

/** 点一下某个身份：有就去掉，没有就加上，次序照身份的固定次序。 */
export const toggleStaff = (
  staff: readonly CEETournamentStaffRole[],
  role: CEETournamentStaffRole
): CEETournamentStaffRole[] =>
  CEE_TOURNAMENT_STAFF.filter((entry) => staff.includes(entry) !== (entry === role));
