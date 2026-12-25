import type { CEETournamentMatchEntry, CEETournamentStageView } from "@bakagame/shared";

// ==================== 主办方自己排对阵 ====================
// 一轮里每场坐谁。人和场次都由赛制定死了，能动的只是谁坐哪儿，所以换人一律是两方对调。

/** 各场（或各组）依次坐着谁。 */
export type Seating = readonly (readonly string[])[];
export type SeatSpot = readonly [group: number, slot: number];

/** 这一场的位置能换成谁：同一个池里的人。瑞士轮按战绩分池，其余整轮就是一个池。 */
export function seatable(groups: Seating, pools: readonly number[], group: number): string[] {
  let from = 0;
  for (const count of pools) {
    if (group < from + count) return groups.slice(from, from + count).flat();
    from += count;
  }
  return [];
}

/** 让 `id` 坐到这个位置，原来坐在这里的去它空出来的位置。 */
export function seatAt(groups: Seating, [group, slot]: SeatSpot, id: string): string[][] {
  const seated = groups[group]![slot]!;
  return groups.map((ids) =>
    ids.map((other) => (other === id ? seated : other === seated ? id : other))
  );
}

/** 这一轮已经有对局开打或有了结果：主办方不能再重排。 */
export const roundBegun = (
  { id }: Pick<CEETournamentStageView, "id">,
  round: string,
  matches: readonly Pick<CEETournamentMatchEntry, "nodeId" | "begun" | "result">[]
): boolean =>
  matches.some(
    ({ nodeId, begun, result }) =>
      nodeId?.startsWith(`${id}-${round}-`) && (begun || result !== null)
  );
