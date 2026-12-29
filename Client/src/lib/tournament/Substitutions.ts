import type {
  CEETournamentMatchEntry,
  CEETournamentMatchView,
  CEETournamentMemberView,
  CEETournamentSelfView,
  CEETournamentSubstitution,
  CEETournamentTeam,
  CEETournamentView,
} from "@bakagame/shared";
import { QQ_NUMBER_PATTERN } from "@bakagame/shared/values";
import type { TournamentEntrants } from "./Entrants";

// ==================== 单场替补与整届接替归属 ====================

export interface SubstituteSeat {
  originalId: string;
  originalLabel: string;
  entrantId: string;
  replacement: { memberId: string; label: string } | null;
  /** 仅在对局页准备阶段存在。 */
  online?: boolean;
}

export interface SubstituteSide {
  entrantId: string;
  entrantName: string;
  seats: SubstituteSeat[];
}

export interface SubstituteCandidate {
  id: string;
  label: string;
  /** 所属队伍或身份说明，帮助管理员区分同名或已报名选手。 */
  note: string | null;
}

/** 按后端 `ceeTournamentLineupOf` 同口径推导开打前各席的原选手与当前替补。 */
export function matchSubstituteSides(
  view: Pick<CEETournamentView, "players" | "teams" | "staff">,
  match: CEETournamentMatchEntry,
  entrants: TournamentEntrants
): SubstituteSide[] {
  const subs = new Map((match.substitutions ?? []).map((entry) => [entry.originalId, entry]));
  const rosterById = new Map<string, string>();
  for (const person of [...view.staff, ...view.players]) rosterById.set(person.id, person.label);

  const memberIdsFilter =
    match.draft?.contest.mode === "node" && match.draft.contest.memberIds
      ? new Set(match.draft.contest.memberIds)
      : null;

  return match.entrantIds.map((entrantId) => {
    const exhibitionSide = match.exhibition?.sides.find((side) => side.id === entrantId);
    const entrantName = exhibitionSide?.name ?? entrants.get(entrantId)?.name ?? "已离开";
    let originals: Array<{ id: string; label: string }>;
    if (exhibitionSide) {
      originals = exhibitionSide.memberIds.map((id) => ({
        id,
        label: rosterById.get(id) ?? entrants.get(id)?.name ?? "已离开",
      }));
    } else if (view.teams.some((team) => team.id === entrantId)) {
      originals = view.players
        .filter((player) => player.teamId === entrantId)
        .filter((player) => !memberIdsFilter || memberIdsFilter.has(player.id))
        .map(({ id, label }) => ({ id, label }));
    } else {
      originals = [
        {
          id: entrantId,
          label: rosterById.get(entrantId) ?? entrants.get(entrantId)?.name ?? "已离开",
        },
      ];
    }

    return {
      entrantId,
      entrantName,
      seats: originals.map(({ id, label }) => {
        const sub = subs.get(id);
        return {
          originalId: id,
          originalLabel: sub?.originalLabel ?? label,
          entrantId,
          replacement: sub ? { memberId: sub.memberId, label: sub.label } : null,
        };
      }),
    };
  });
}

/** 从对局页实时视图构造各席原选手与替补状态（含在线状态）。 */
export function liveSubstituteSides(
  match: Pick<CEETournamentMatchView, "entrants" | "seats">
): SubstituteSide[] {
  return match.entrants.map(({ id, name }) => ({
    entrantId: id,
    entrantName: name,
    seats: match.seats
      .filter((seat) => seat.entrantId === id)
      .map((seat) => ({
        originalId: seat.original?.id ?? seat.id,
        originalLabel: seat.original?.label ?? seat.label,
        entrantId: id,
        replacement: seat.original ? { memberId: seat.id, label: seat.label } : null,
        online: seat.online,
      })),
  }));
}

/** 名单中可指派给某个席位的替补候选人：须已绑定站内账号，且不能是本场原选手或其他席位已派替补。 */
export function substituteCandidates(
  members: readonly CEETournamentMemberView[],
  teams: readonly CEETournamentTeam[],
  sides: readonly SubstituteSide[],
  editingOriginalId: string
): SubstituteCandidate[] {
  const occupied = new Set<string>();
  for (const side of sides) {
    for (const seat of side.seats) {
      occupied.add(seat.originalId);
      if (seat.originalId !== editingOriginalId && seat.replacement) {
        occupied.add(seat.replacement.memberId);
      }
    }
  }
  const teamNames = new Map(teams.map(({ id, name }) => [id, name]));
  return members
    .filter((member) => member.awaiting === null && !occupied.has(member.id))
    .map((member) => {
      const team = member.teamId ? (teamNames.get(member.teamId) ?? null) : null;
      const role =
        member.player === "approved" ? team : member.staff.length > 0 ? "工作人员" : null;
      return {
        id: member.id,
        label: member.label,
        note: role,
      };
    });
}

/** 输入到一半先不挑剔；有非法字符或长度超出时提示。 */
export function isWrongSubQq(qqNumber: string, label: string): boolean {
  const typed = qqNumber.trim();
  const typing = !label.trim() && /^\d{0,11}$/.test(typed);
  return typed !== "" && !typing && !QQ_NUMBER_PATTERN.test(typed);
}

/** 提交替补 QQ 前校验；合法返回 null。 */
export function subQqProblem(qqNumber: string): string | null {
  const typed = qqNumber.trim();
  if (!typed) return "请填写替补的 QQ 号";
  return QQ_NUMBER_PATTERN.test(typed) ? null : "QQ 号是 5 到 11 位数字";
}

/** 格式化「实际出场 代 原选手」。 */
export const formatSubstitutionPair = ({
  label,
  originalLabel,
}: Pick<CEETournamentSubstitution, "label" | "originalLabel">): string =>
  `${label} 代 ${originalLabel}`;

/** 格式化比分板或列头中的单个席位成员名。 */
export function formatSeatMember(
  member: { label: string; original?: { label: string } },
  sideName: string
): string {
  if (!member.original) return member.label;
  return member.original.label === sideName
    ? `替补 ${member.label}`
    : `${member.label}（代 ${member.original.label}）`;
}

/** 按参赛方汇总替补标签（用于紧凑赛程卡）：单人写名字，多人写人数。 */
export function substitutionTagByEntrant(
  substitutions: readonly CEETournamentSubstitution[] | undefined
): Map<string, string> {
  const grouped = new Map<string, CEETournamentSubstitution[]>();
  for (const sub of substitutions ?? []) {
    const list = grouped.get(sub.entrantId) ?? [];
    list.push(sub);
    grouped.set(sub.entrantId, list);
  }
  const result = new Map<string, string>();
  for (const [entrantId, list] of grouped) {
    result.set(entrantId, list.length === 1 ? list[0]!.label : `${list.length} 人替补`);
  }
  return result;
}

/** 收集视图里出现的全部临时替补姓名（不在 players/staff 里的未报名账号）。 */
export function collectSubstituteLabels(
  view: Pick<CEETournamentView, "substitutions" | "matches" | "players">
): Map<string, string> {
  const labels = new Map<string, string>();
  for (const sub of view.substitutions ?? []) {
    if (!labels.has(sub.memberId)) labels.set(sub.memberId, sub.label);
  }
  for (const match of view.matches) {
    for (const sub of match.substitutions ?? []) {
      if (!labels.has(sub.memberId)) labels.set(sub.memberId, sub.label);
    }
  }
  for (const player of view.players) {
    if (player.successor && !labels.has(player.successor.id)) {
      labels.set(player.successor.id, player.successor.label);
    }
  }
  return labels;
}

/**
 * 整届结束后按服务端 `players[].successor` 生成最终名次/领奖台展示用参赛方表。
 * 历史对局、数据与赛程编号仍使用原始 `entrants`，绝不在客户端重算局数过半。
 */
export function finalEntrants(
  view: Pick<CEETournamentView, "players" | "teams">,
  entrants: TournamentEntrants
): TournamentEntrants {
  const hasSuccessor = view.players.some((player) => player.successor);
  if (!hasSuccessor) return entrants;
  const next = new Map(entrants);
  for (const team of view.teams) {
    const members = view.players
      .filter((player) => player.teamId === team.id)
      .map((player) => player.successor?.label ?? player.label);
    next.set(team.id, { id: team.id, name: team.name, members });
  }
  for (const player of view.players) {
    if (player.successor) {
      next.set(player.id, {
        id: player.id,
        name: player.successor.label,
        members: [],
      });
    }
  }
  return next;
}

/** 最终名次上的「我方」高亮：如果本人接替了某原选手席位，也要在最终榜上高亮。 */
export function finalOwnIds(
  view: Pick<CEETournamentView, "players">,
  self: Pick<CEETournamentSelfView, "member"> | null,
  own: ReadonlySet<string>
): ReadonlySet<string> {
  const memberId = self?.member?.id;
  if (!memberId) return own;
  const added = view.players.filter((player) => player.successor?.id === memberId);
  if (!added.length) return own;
  const next = new Set(own);
  for (const player of added) {
    next.add(player.id);
    if (player.teamId) next.add(player.teamId);
  }
  return next;
}
