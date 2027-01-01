import type { CEETournamentMatchEntry, CEETournamentStageView } from "@bakagame/shared";

/** 对局分成正在打的、接下来要打的与打完的；没打完的按开打的先后，打完的最近的在前，到时没分出胜负的也算在内。 */
export function spotlightMatches(matches: readonly CEETournamentMatchEntry[]) {
  const sorted = [...matches].sort((left, right) => left.startAt - right.startAt);
  return {
    live: sorted.filter(({ status }) => status === "live"),
    next: sorted.filter(({ status }) => status === "waiting"),
    past: sorted.filter(({ status }) => status === "done" || status === "expired").reverse(),
  };
}

/** 主页的公开预告按时间合排。预排只指向场次详情，不能拿预排编号当作可入场的对局。 */
export function upcomingMatches(
  waiting: readonly CEETournamentMatchEntry[],
  stages: readonly Pick<CEETournamentStageView, "nodes">[]
) {
  const arranged = waiting.map(({ startAt, id, nodeId }) => ({
    startAt,
    target: { matchId: id, nodeId },
  }));
  const planned = stages.flatMap(({ nodes }) =>
    nodes.flatMap(({ plan, id, matchId, status }) =>
      plan && matchId === null && (status === "pending" || status === "undrawn")
        ? [{ startAt: plan.startAt, target: { matchId: null, nodeId: id } }]
        : []
    )
  );
  return [...arranged, ...planned]
    .sort((left, right) => left.startAt - right.startAt)
    .map(({ target }) => target);
}
