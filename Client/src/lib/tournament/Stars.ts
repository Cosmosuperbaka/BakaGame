import type {
  CEETournamentPlayerTotal,
  CEETournamentStar,
  CEETournamentStarRules,
  CEETournamentStarTitle,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_STAR_LIMITS as LIMITS } from "@bakagame/shared/values";

// ==================== MVP 与 EVP ====================

export const STAR_TITLES: readonly CEETournamentStarTitle[] = ["MVP", "EVP"];
export const STAR_TEXT: Record<CEETournamentStarTitle, string> = {
  MVP: "最有价值选手",
  EVP: "优秀选手",
};

type Roster = Pick<CEETournamentView, "players" | "teams"> &
  Partial<Pick<CEETournamentView, "substitutions" | "matches">>;
interface StarPerson {
  id: string;
  name: string;
  /** 所在的队伍；个人参赛为 null。 */
  team: string | null;
}
function peopleOf({
  players,
  teams,
  substitutions,
  matches = [],
}: Roster): Map<string, StarPerson> {
  const teamOf = new Map(teams.map(({ id, name }) => [id, name]));
  const playerTeam = new Map(players.map(({ id, teamId }) => [id, teamId]));
  const map = new Map<string, StarPerson>(
    players.map(({ id, label, teamId }) => [
      id,
      { id, name: label, team: (teamId !== null && teamOf.get(teamId)) || null },
    ])
  );
  const addSub = (memberId: string, label: string, originalId: string) => {
    if (map.has(memberId)) return;
    const team = teamOf.get(playerTeam.get(originalId) ?? "") ?? "替补";
    map.set(memberId, { id: memberId, name: label, team });
  };
  for (const sub of substitutions ?? []) addSub(sub.memberId, sub.label, sub.originalId);
  for (const match of matches) {
    for (const sub of match.substitutions ?? []) addSub(sub.memberId, sub.label, sub.originalId);
  }
  return map;
}

/** 评上的一位；往届记录里没有数据，`total` 为 null。 */
export interface StarRow extends StarPerson {
  title: CEETournamentStarTitle;
  total: CEETournamentStar["total"];
}
type Awarded = Roster & Pick<CEETournamentView, "stars" | "chronicle">;
/** 公布了的 MVP 与 EVP，MVP 在前。 */
export function starRows(view: Awarded): StarRow[] {
  const given = view.chronicle?.stars.map((star) => ({ ...star, total: null })) ?? view.stars;
  const people = peopleOf(view);
  return STAR_TITLES.flatMap((title) =>
    given.flatMap((star) => {
      const person = star.title === title ? people.get(star.memberId) : undefined;
      return person ? [{ ...person, title, total: star.total }] : [];
    })
  );
}
/** 名字旁边要不要挂牌：谁评上了哪一个。 */
export const starTitles = (view: Awarded): ReadonlyMap<string, CEETournamentStarTitle> =>
  new Map(starRows(view).map(({ id, title }) => [id, title]));

// ---------- 颁发 ----------

/** 颁奖时挑人的一行：打过的按 Rating 从高到低，没打过的排在后面。 */
export interface StarCandidate extends StarPerson {
  rating: number | null;
}
export function starCandidates(
  view: Roster,
  totals: readonly CEETournamentPlayerTotal[]
): StarCandidate[] {
  const people = peopleOf(view);
  const played = totals.flatMap(({ memberId, rating }) => {
    const person = people.get(memberId);
    return person ? [{ ...person, rating }] : [];
  });
  const known = new Set(played.map(({ id }) => id));
  const rest = [...people.values()].filter(({ id }) => !known.has(id));
  return [...played, ...rest.map((person) => ({ ...person, rating: null }))];
}

/** 把一个奖项手动颁给这几位。一个人只拿一个：得了 MVP 的从 EVP 里拿掉。 */
export function giveStars(
  rules: CEETournamentStarRules,
  title: CEETournamentStarTitle,
  memberIds: string[]
): CEETournamentStarRules {
  const next: CEETournamentStarRules = { ...rules, [title]: { by: "host", memberIds } };
  const { MVP, EVP } = next;
  if (MVP.by !== "host" || EVP.by !== "host") return next;
  const others = EVP.memberIds.filter((id) => !MVP.memberIds.includes(id));
  return { MVP, EVP: { by: "host", memberIds: others } };
}

/** 手动颁发时点了一下某人：MVP 只有一位，换成他；EVP 可以好几位，满了就不再加。 */
export function toggleStar(
  rules: CEETournamentStarRules,
  title: CEETournamentStarTitle,
  memberId: string
): CEETournamentStarRules {
  const rule = rules[title];
  if (rule.by !== "host") return rules;
  const kept = rule.memberIds.filter((id) => id !== memberId);
  const given = kept.length < rule.memberIds.length;
  const memberIds = given ? kept : title === "MVP" ? [memberId] : [...kept, memberId];
  return memberIds.length > LIMITS[title] ? rules : giveStars(rules, title, memberIds);
}

/** 说好手动颁发、却还没挑人的奖项。 */
export const missingStars = (rules: CEETournamentStarRules): CEETournamentStarTitle[] =>
  STAR_TITLES.filter((title) => {
    const rule = rules[title];
    return rule.by === "host" && !rule.memberIds.length;
  });
