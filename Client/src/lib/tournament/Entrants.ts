import type {
  CEETournamentMatchEntry,
  CEETournamentSelfView,
  CEETournamentView,
} from "@bakagame/shared";
import { collectSubstituteLabels } from "./Substitutions";

// ==================== 参赛方的名字 ====================
// 服务端的赛程只写编号：队伍、个人参赛的选手，或表演赛里临时组的一边。

export interface TournamentEntrant {
  id: string;
  name: string;
  /** 队伍与表演赛一边的成员名；个人参赛为空。 */
  members: string[];
}
export type TournamentEntrants = ReadonlyMap<string, TournamentEntrant>;

/** 全部队伍与选手；工作人员也能打表演赛，一并在内。表演赛各边的编号只在那一场里有意义，用 `matchEntrants` 取。 */
export function tournamentEntrants({
  teams,
  players,
  staff,
  substitutions,
  matches = [],
}: Pick<CEETournamentView, "teams" | "players" | "staff"> &
  Partial<Pick<CEETournamentView, "substitutions" | "matches">>): TournamentEntrants {
  const entrants = new Map<string, TournamentEntrant>();
  for (const { id, label } of staff) entrants.set(id, { id, name: label, members: [] });
  for (const { id, name } of teams)
    entrants.set(id, {
      id,
      name,
      members: players.filter(({ teamId }) => teamId === id).map(({ label }) => label),
    });
  for (const { id, label } of players) entrants.set(id, { id, name: label, members: [] });
  // 未报名的临时替补不在 players/staff 中，补录其名以免数据与赛果显示为「已离开」。
  for (const [id, label] of collectSubstituteLabels({ substitutions, matches, players })) {
    if (!entrants.has(id)) entrants.set(id, { id, name: label, members: [] });
  }
  return entrants;
}

/** 一场对局的各方，次序同 `entrantIds`；被移出名单的写明已离开。 */
export function matchEntrants(
  { entrantIds, exhibition }: Pick<CEETournamentMatchEntry, "entrantIds" | "exhibition">,
  entrants: TournamentEntrants
): TournamentEntrant[] {
  return entrantIds.map((id) => {
    const side = exhibition?.sides.find((entry) => entry.id === id);
    if (!side) return entrants.get(id) ?? { id, name: "已离开", members: [] };
    const members = side.memberIds.flatMap((memberId) => entrants.get(memberId)?.name ?? []);
    return { id, name: side.name, members };
  });
}

/** 本人与本人的队伍：对阵图与榜单里要标出来的那几方。 */
export function ownEntrantIds(self: CEETournamentSelfView | null): ReadonlySet<string> {
  const member = self?.member;
  if (member?.player !== "approved") return new Set();
  return new Set(member.teamId ? [member.id, member.teamId] : [member.id]);
}
