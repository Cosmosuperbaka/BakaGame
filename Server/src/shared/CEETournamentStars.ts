// ==================== 赛事奖项：MVP 与 EVP ====================
// 服务端评奖与管理页上的预览用同一套算法。不依赖 schema，可以进浏览器首屏包。
import type { CEETournamentStarRules } from "./CEETournamentRules";
import {
  CEE_TOURNAMENT_RATING_GOOD,
  ceeTournamentQuestionFloor,
  totalCEETournamentStats,
  type CEETournamentMatchStats,
  type CEETournamentPlayerTotal,
} from "./CEETournamentStats";
import type { CEETournamentBoard } from "./CEETournamentViews";

/** 评奖用得到的名次：各条赛程的总榜上，每一方最好能到第几名。 */
interface Placing {
  readonly rows: readonly Pick<CEETournamentBoard["rows"][number], "entrantId" | "from">[];
}

/** 最有价值选手与优秀选手，次序即界面上的次序。 */
export type CEETournamentStarTitle = "MVP" | "EVP";
export interface CEETournamentStarPick {
  title: CEETournamentStarTitle;
  memberId: string;
  /** 系统按数据评的，还是主办方颁的。 */
  by: "data" | "host";
}
/** 按数据评 EVP 最多几位。 */
export const CEE_TOURNAMENT_EVP_PICKED = 5;

/** MVP 从冠亚军里评，EVP 从名次在前一半的里评。同时打几条赛程的，有一条够得着就算。 */
function reachesOf(boards: readonly Placing[]) {
  const finalists = new Set<string>();
  const upper = new Set<string>();
  for (const { rows } of boards)
    for (const { entrantId, from } of rows) {
      if (from <= 2) finalists.add(entrantId);
      if (from <= Math.max(2, Math.ceil(rows.length / 2))) upper.add(entrantId);
    }
  return { finalists, upper };
}

/**
 * 照主办方定的办法评出各奖项，MVP 在前，EVP 按 Rating 从高到低。
 * 按数据评的只看题数到了选手榜门槛的人；EVP 另要 Rating 到「打得好」那道线，不够好的宁可少评。
 * 名次没全部决出时 `boards` 里的 `from` 是还可能拿到的最好名次，算出来的只能当预览。
 */
export function pickCEETournamentStars(
  { MVP, EVP }: CEETournamentStarRules,
  matches: readonly Pick<CEETournamentMatchStats, "lines">[],
  boards: readonly Placing[]
): CEETournamentStarPick[] {
  const totals = totalCEETournamentStats(matches);
  const floor = ceeTournamentQuestionFloor(totals);
  const fit = totals.filter(({ stats }) => stats.questions >= floor);
  const sides = new Map<string, Set<string>>();
  for (const { memberId, entrantId } of matches.flatMap(({ lines }) => lines))
    sides.set(memberId, (sides.get(memberId) ?? new Set()).add(entrantId));
  const { finalists, upper } = reachesOf(boards);
  const among =
    (reached: ReadonlySet<string>) =>
    ({ memberId }: CEETournamentPlayerTotal) =>
      [...sides.get(memberId)!].some((entrantId) => reached.has(entrantId));

  const given = (rule: CEETournamentStarRules[CEETournamentStarTitle]) =>
    rule.by === "host" ? rule.memberIds : [];
  const best = fit.find(among(finalists)) ?? fit[0];
  const mvp = MVP.by === "data" ? (best ? [best.memberId] : []) : given(MVP);
  const evp =
    EVP.by === "data"
      ? fit
          .filter(among(upper))
          .filter(
            ({ memberId, rating }) =>
              rating >= CEE_TOURNAMENT_RATING_GOOD && !mvp.includes(memberId)
          )
          .slice(0, CEE_TOURNAMENT_EVP_PICKED)
          .map(({ memberId }) => memberId)
      : given(EVP).filter((memberId) => !mvp.includes(memberId));
  const by = ({ by }: { by: string }) => (by === "data" ? "data" : "host");
  return [
    ...mvp.map((memberId) => ({ title: "MVP" as const, memberId, by: by(MVP) }) as const),
    ...evp.map((memberId) => ({ title: "EVP" as const, memberId, by: by(EVP) }) as const),
  ];
}
