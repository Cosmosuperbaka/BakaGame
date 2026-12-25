import type { CEETournamentMatchEntry } from "@bakagame/shared";

/** 对局分成正在打的、接下来要打的与打完的；没打完的按开打的先后，打完的最近的在前，到时没分出胜负的也算在内。 */
export function spotlightMatches(matches: readonly CEETournamentMatchEntry[]) {
  const sorted = [...matches].sort((left, right) => left.startAt - right.startAt);
  return {
    live: sorted.filter(({ status }) => status === "live"),
    next: sorted.filter(({ status }) => status === "waiting"),
    past: sorted.filter(({ status }) => status === "done" || status === "expired").reverse(),
  };
}
