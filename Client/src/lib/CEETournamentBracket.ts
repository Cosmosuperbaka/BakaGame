import { validTournamentId } from "@/config/CEETournamentEntry";
export type SeriesLength = 1 | 3 | 5;
export type BracketGroup = "upper" | "lower" | "final";
export type BracketStatus = "pending" | "ready" | "scheduled" | "complete" | "bye" | "skipped";
export type BracketSource = { seed: number } | { match: string; outcome: "winner" | "loser" };
export interface BracketMatch {
  id: string;
  group: BracketGroup;
  round: number;
  index: number;
  sources: [BracketSource, BracketSource];
  bestOf: SeriesLength;
  status: BracketStatus;
  teams: [string | null, string | null];
  matchId?: string;
  winner?: string;
  wins?: [number, number];
}
export interface BracketStage {
  kind: "elimination";
  template: "doubleElimination";
  seeds: string[];
  bestOf: SeriesLength;
  finalBestOf: SeriesLength;
  resetFinal: boolean;
  matches: BracketMatch[];
  champion?: string;
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const length = (v: unknown): v is SeriesLength => v === 1 || v === 3 || v === 5;
const groups = ["upper", "lower", "final"] as const;
const statuses = ["pending", "ready", "scheduled", "complete", "bye", "skipped"] as const;
function source(v: unknown): BracketSource | null {
  if (!object(v)) return null;
  if (count(v.seed) && v.seed < 32) return { seed: v.seed };
  if (validTournamentId(v.match) && (v.outcome === "winner" || v.outcome === "loser"))
    return { match: v.match, outcome: v.outcome };
  return null;
}
function row(v: unknown, seeds: string[], rooms: string[]): BracketMatch | null {
  if (
    !object(v) ||
    !validTournamentId(v.id) ||
    !groups.some((group) => group === v.group) ||
    !statuses.some((status) => status === v.status) ||
    !count(v.round) ||
    !v.round ||
    !count(v.index) ||
    !length(v.bestOf) ||
    !Array.isArray(v.teams) ||
    v.teams.length !== 2 ||
    !v.teams.every((t) => t === null || (typeof t === "string" && seeds.includes(t))) ||
    !Array.isArray(v.sources) ||
    v.sources.length !== 2
  )
    return null;
  const left = source(v.sources[0]),
    right = source(v.sources[1]);
  if (
    !left ||
    !right ||
    (v.matchId !== undefined && (!validTournamentId(v.matchId) || !rooms.includes(v.matchId))) ||
    (v.winner !== undefined && (typeof v.winner !== "string" || !v.teams.includes(v.winner)))
  )
    return null;
  const wins = v.wins;
  if (wins !== undefined && (!Array.isArray(wins) || wins.length !== 2 || !wins.every(count)))
    return null;
  return {
    id: v.id,
    group: v.group as BracketGroup,
    round: v.round,
    index: v.index,
    bestOf: v.bestOf,
    status: v.status as BracketStatus,
    sources: [left, right],
    teams: [v.teams[0] as string | null, v.teams[1] as string | null],
    ...(v.matchId ? { matchId: v.matchId as string } : {}),
    ...(v.winner ? { winner: v.winner as string } : {}),
    ...(wins ? { wins: [wins[0], wins[1]] as [number, number] } : {}),
  };
}
export function decodeBracketStage(
  v: unknown,
  teams: string[],
  rooms: string[]
): BracketStage | null {
  if (
    !object(v) ||
    v.kind !== "elimination" ||
    v.template !== "doubleElimination" ||
    !Array.isArray(v.seeds) ||
    v.seeds.length < 2 ||
    v.seeds.length > 32 ||
    !v.seeds.every((s) => typeof s === "string" && teams.includes(s)) ||
    new Set(v.seeds).size !== v.seeds.length ||
    !length(v.bestOf) ||
    !length(v.finalBestOf) ||
    typeof v.resetFinal !== "boolean" ||
    !Array.isArray(v.matches) ||
    v.matches.length > 63 ||
    (v.champion !== undefined && !v.seeds.includes(v.champion))
  )
    return null;
  const seeds = v.seeds as string[];
  const matches = v.matches.map((m) => row(m, seeds, rooms));
  if (matches.some((m) => m === null)) return null;
  const all = matches.filter((m): m is BracketMatch => m !== null);
  if (new Set(all.map((m) => m.id)).size !== all.length) return null;
  return {
    kind: "elimination",
    template: "doubleElimination",
    seeds,
    bestOf: v.bestOf,
    finalBestOf: v.finalBestOf,
    resetFinal: v.resetFinal,
    matches: all,
    ...(typeof v.champion === "string" ? { champion: v.champion } : {}),
  };
}
