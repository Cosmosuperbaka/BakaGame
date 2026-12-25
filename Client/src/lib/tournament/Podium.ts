import type {
  CEETournamentBoard,
  CEETournamentChronicle,
  CEETournamentFinisher,
} from "@bakagame/shared";
import type { TournamentEntrants } from "./Entrants";
import { recordText } from "./Labels";

// ==================== 领奖台 ====================
// 赛事页、成绩排名与大厅的展示卡共用：前三名各站一级，并列的站在同一级。

export interface PodiumSide {
  id: string;
  name: string;
  /** 队伍的队员；个人参赛为空。 */
  members: readonly string[];
  /** 本人或本人的队伍。 */
  own: boolean;
}
interface Place {
  rank: number;
  side: PodiumSide;
  /** 写在台阶上、名次下面的一句：几胜几负，或决赛的得分。 */
  note: string | null;
}
export interface PodiumStep {
  rank: number;
  sides: PodiumSide[];
  /** 并列的几方说法不一样时空着，免得分不清是谁的。 */
  note: string | null;
}

/** 冠军还没决出时没有领奖台。 */
function stepsOf(places: readonly Place[]): PodiumStep[] {
  const steps = new Map<number, PodiumStep>();
  for (const { rank, side, note } of places) {
    if (rank > 3) continue;
    const step = steps.get(rank);
    if (!step) {
      steps.set(rank, { rank, sides: [side], note });
      continue;
    }
    step.sides.push(side);
    if (step.note !== note) step.note = null;
  }
  return steps.has(1) ? [...steps.values()] : [];
}

export const pointsText = (points: number | null): string | null =>
  points === null ? null : `${points} 分`;

export const boardPodium = (
  { rows }: Pick<CEETournamentBoard, "rows">,
  entrants: TournamentEntrants,
  own: ReadonlySet<string>
): PodiumStep[] =>
  stepsOf(
    rows.flatMap(({ entrantId: id, from, settled, wins, losses }) => {
      if (!settled) return [];
      const { name = "已离开", members = [] } = entrants.get(id) ?? {};
      return {
        rank: from,
        side: { id, name, members, own: own.has(id) },
        note: recordText([wins, losses]),
      };
    })
  );

/** 往届记录里的一方叫什么、由谁出场。 */
export function chronicleSide(
  { entrantId, lineup }: { entrantId: string; lineup: readonly string[] | null },
  entrants: TournamentEntrants
): PodiumSide {
  const { name, members } = entrants.get(entrantId)!;
  return {
    id: entrantId,
    name,
    members: lineup?.map((id) => entrants.get(id)!.name) ?? members,
    own: false,
  };
}
export const chroniclePodium = (
  { places }: Pick<CEETournamentChronicle, "places">,
  entrants: TournamentEntrants
): PodiumStep[] =>
  stepsOf(
    places.map((place) => ({
      rank: place.rank,
      side: chronicleSide(place, entrants),
      note: pointsText(place.points),
    }))
  );

/** 大厅条目里的一条赛程。 */
export const finisherPodium = (finishers: readonly CEETournamentFinisher[]): PodiumStep[] =>
  stepsOf(
    finishers.map(({ rank, name, members, points }) => ({
      rank,
      side: { id: name, name, members, own: false },
      note: pointsText(points),
    }))
  );
