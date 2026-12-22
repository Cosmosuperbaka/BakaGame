/** Generic result-routing graph; the initial template is double elimination. */
export type SeriesLength = 1 | 3 | 5;
export type BracketSide = 0 | 1;
type Pair<T> = [T, T];
type Source = { seed: number } | { match: string; outcome: "winner" | "loser" };
type Group = "upper" | "lower" | "final";
export interface BracketNode {
  id: string;
  group: Group;
  round: number;
  index: number;
  sources: Pair<Source>;
  bestOf: SeriesLength;
  /** A true double-elimination final may require a reset after the lower winner wins. */
  condition?: { match: string; winner: BracketSide };
}
export interface BracketResult {
  winner: BracketSide;
  wins: Pair<number>;
  revision: number;
}
export interface BracketBinding {
  nodeId: string;
  matchId: string;
  teams: Pair<string>;
  result?: BracketResult;
}
export interface EliminationStage {
  kind: "elimination";
  template: "doubleElimination";
  seeds: string[];
  bestOf: SeriesLength;
  finalBestOf: SeriesLength;
  resetFinal: boolean;
  bindings: BracketBinding[];
}
type Entrant = string | null | undefined; // null = known bye, undefined = prerequisite pending
export interface BracketMatchView {
  id: string;
  group: Group;
  round: number;
  index: number;
  sources: Pair<Source>;
  bestOf: SeriesLength;
  status: "pending" | "ready" | "scheduled" | "complete" | "bye" | "skipped";
  teams: Pair<string | null>;
  matchId?: string;
  winner?: string;
  wins?: Pair<number>;
}
export interface BracketView {
  kind: "elimination";
  template: "doubleElimination";
  seeds: string[];
  bestOf: SeriesLength;
  finalBestOf: SeriesLength;
  resetFinal: boolean;
  matches: BracketMatchView[];
  champion?: string;
}
const side = (value: unknown): value is BracketSide => value === 0 || value === 1;
export const seriesLength = (value: unknown): value is SeriesLength =>
  value === 1 || value === 3 || value === 5;
const id = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,100}$/u.test(value);
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const unique = (items: readonly string[]) => new Set(items).size === items.length;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const source = (match: string, outcome: "winner" | "loser" = "winner"): Source => ({
  match,
  outcome,
});
function seedOrder(size: number): number[] {
  let order = [1, 2];
  for (let n = 4; n <= size; n *= 2) order = order.flatMap((s) => [s, n + 1 - s]);
  return order;
}
function validConfig(value: unknown): value is EliminationStage {
  if (!object(value)) return false;
  const { seeds, bestOf, finalBestOf, resetFinal, bindings } = value;
  return (
    value.kind === "elimination" &&
    value.template === "doubleElimination" &&
    Array.isArray(seeds) &&
    seeds.length >= 2 &&
    seeds.length <= 32 &&
    seeds.every(id) &&
    unique(seeds) &&
    seriesLength(bestOf) &&
    seriesLength(finalBestOf) &&
    typeof resetFinal === "boolean" &&
    Array.isArray(bindings) &&
    bindings.length <= 63
  );
}
/** Create graph in dependency order. Upper and lower rounds are separate visual lanes. */
export function doubleEliminationGraph(stage: EliminationStage): BracketNode[] {
  const size = 2 ** Math.ceil(Math.log2(stage.seeds.length));
  const rounds = Math.log2(size);
  const order = seedOrder(size);
  const nodes: BracketNode[] = [];
  const upper = (r: number, i: number) => "U" + r + "-" + i;
  const lower = (r: number, i: number) => "L" + r + "-" + i;
  const add = (
    group: Group,
    round: number,
    index: number,
    sources: Pair<Source>,
    bestOf = stage.bestOf
  ) => {
    const id =
      group === "upper"
        ? upper(round, index)
        : group === "lower"
          ? lower(round, index)
          : "F" + round;
    nodes.push({ id, group, round, index, sources, bestOf });
  };
  for (let r = 1; r <= rounds; r++) {
    const count = size / 2 ** r;
    for (let i = 0; i < count; i++) {
      add(
        "upper",
        r,
        i,
        r === 1
          ? [{ seed: order[2 * i]! - 1 }, { seed: order[2 * i + 1]! - 1 }]
          : [source(upper(r - 1, 2 * i)), source(upper(r - 1, 2 * i + 1))]
      );
    }
  }
  // Each lower minor round consolidates surviving lower teams. The following major
  // round crosses them with newly dropped upper teams, avoiding immediate rematches.
  for (let r = 1; r < rounds; r++) {
    const count = size / 2 ** (r + 1);
    const minor = 2 * r - 1,
      major = 2 * r;
    for (let i = 0; i < count; i++) {
      add(
        "lower",
        minor,
        i,
        r === 1
          ? [source(upper(1, 2 * i), "loser"), source(upper(1, 2 * i + 1), "loser")]
          : [source(lower(minor - 1, 2 * i)), source(lower(minor - 1, 2 * i + 1))]
      );
      add("lower", major, i, [
        source(lower(minor, i)),
        source(upper(r + 1, count > 1 ? i ^ 1 : i), "loser"),
      ]);
    }
  }
  add(
    "final",
    1,
    0,
    [
      source(upper(rounds, 0)),
      rounds === 1 ? source(upper(1, 0), "loser") : source(lower(2 * rounds - 2, 0)),
    ],
    stage.finalBestOf
  );
  if (stage.resetFinal) {
    add("final", 2, 0, [source("F1", "loser"), source("F1")], stage.finalBestOf);
    nodes.at(-1)!.condition = { match: "F1", winner: 1 };
  }
  return nodes;
}
type Outcome = { winner: Entrant; loser: Entrant; side?: BracketSide };
const knownPair = (teams: Pair<Entrant>): teams is Pair<string | null> =>
  teams[0] !== undefined && teams[1] !== undefined;
function validResult(result: unknown, bestOf: SeriesLength): result is BracketResult {
  if (
    !object(result) ||
    !side(result.winner) ||
    !integer(result.revision) ||
    !Array.isArray(result.wins) ||
    result.wins.length !== 2 ||
    !result.wins.every(integer)
  )
    return false;
  const target = (bestOf + 1) / 2;
  return result.wins[result.winner] === target && result.wins[1 - result.winner]! < target;
}
function bindingMap(bindings: BracketBinding[]): Map<string, BracketBinding> | null {
  const map = new Map<string, BracketBinding>(),
    roomIds = new Set<string>();
  for (const b of bindings) {
    if (
      !object(b) ||
      !id(b.nodeId) ||
      !id(b.matchId) ||
      !Array.isArray(b.teams) ||
      b.teams.length !== 2 ||
      !b.teams.every(id) ||
      b.teams[0] === b.teams[1] ||
      map.has(b.nodeId) ||
      roomIds.has(b.matchId)
    )
      return null;
    map.set(b.nodeId, b);
    roomIds.add(b.matchId);
  }
  return map;
}
function resolve(source: Source, stage: EliminationStage, outcomes: Map<string, Outcome>): Entrant {
  return "seed" in source
    ? (stage.seeds[source.seed] ?? null)
    : outcomes.get(source.match)?.[source.outcome];
}
function projectNode(
  node: BracketNode,
  stage: EliminationStage,
  outcomes: Map<string, Outcome>,
  binding: BracketBinding | undefined
): { row: BracketMatchView; outcome: Outcome } | null {
  const teams: Pair<Entrant> = [
    resolve(node.sources[0], stage, outcomes),
    resolve(node.sources[1], stage, outcomes),
  ];
  const row: BracketMatchView = {
    id: node.id,
    group: node.group,
    round: node.round,
    index: node.index,
    sources: node.sources,
    bestOf: node.bestOf,
    status: "pending",
    teams: [teams[0] ?? null, teams[1] ?? null],
  };
  const pending: Outcome = { winner: undefined, loser: undefined };
  if (node.condition) {
    const previous = outcomes.get(node.condition.match);
    if (previous?.side === undefined) return binding ? null : { row, outcome: pending };
    if (previous.side !== node.condition.winner)
      return binding ? null : { row: { ...row, status: "skipped" }, outcome: pending };
  }
  if (!knownPair(teams)) return binding ? null : { row, outcome: pending };
  const [a, b] = teams;
  if (!a || !b)
    return binding
      ? null
      : {
          row: { ...row, status: "bye", ...(a || b ? { winner: a ?? b! } : {}) },
          outcome: { winner: a ?? b, loser: null },
        };
  return projectContest(row, [a, b], binding);
}
function projectContest(
  row: BracketMatchView,
  teams: Pair<string>,
  binding: BracketBinding | undefined
): { row: BracketMatchView; outcome: Outcome } | null {
  const [a, b] = teams;
  const pending: Outcome = { winner: undefined, loser: undefined };
  if (a === b) return null;
  if (!binding) return { row: { ...row, status: "ready" }, outcome: pending };
  if (binding.teams[0] !== a || binding.teams[1] !== b) return null;
  if (!binding.result)
    return { row: { ...row, status: "scheduled", matchId: binding.matchId }, outcome: pending };
  if (!validResult(binding.result, row.bestOf)) return null;
  const { winner, wins } = binding.result;
  const winning = teams[winner],
    losing = teams[winner === 0 ? 1 : 0];
  return {
    row: { ...row, status: "complete", matchId: binding.matchId, winner: winning, wins },
    outcome: { winner: winning, loser: losing, side: winner },
  };
}
export function projectEliminationStage(value: unknown): BracketView | null {
  if (!validConfig(value)) return null;
  const stage = value,
    bindings = bindingMap(stage.bindings);
  if (!bindings) return null;
  const outcomes = new Map<string, Outcome>(),
    matches: BracketMatchView[] = [];
  for (const node of doubleEliminationGraph(stage)) {
    const projection = projectNode(node, stage, outcomes, bindings.get(node.id));
    if (!projection) return null;
    outcomes.set(node.id, projection.outcome);
    matches.push(projection.row);
    bindings.delete(node.id);
  }
  if (bindings.size) return null;
  const first = outcomes.get("F1"),
    reset = outcomes.get("F2");
  const champion = stage.resetFinal && first?.side === 1 ? reset?.winner : first?.winner;
  return {
    kind: stage.kind,
    template: stage.template,
    seeds: [...stage.seeds],
    bestOf: stage.bestOf,
    finalBestOf: stage.finalBestOf,
    resetFinal: stage.resetFinal,
    matches,
    ...(champion ? { champion } : {}),
  };
}
export function bindEliminationRoom(
  stage: EliminationStage,
  nodeId: string,
  matchId: string
): EliminationStage | null {
  const node = projectEliminationStage(stage)?.matches.find((n) => n.id === nodeId);
  if (node?.status !== "ready" || !node.teams[0] || !node.teams[1] || !id(matchId)) return null;
  const next: EliminationStage = {
    ...stage,
    bindings: [...stage.bindings, { nodeId, matchId, teams: [node.teams[0], node.teams[1]] }],
  };
  return projectEliminationStage(next) ? next : null;
}
/** Results can only come from a trusted, committed match reader, never the browser. */
export function settleEliminationRoom(
  stage: EliminationStage,
  matchId: string,
  result: BracketResult
): EliminationStage | null {
  const binding = stage.bindings.find((b) => b.matchId === matchId);
  if (!binding || binding.result) return null;
  const next: EliminationStage = {
    ...stage,
    bindings: stage.bindings.map((b) => (b === binding ? { ...b, result } : b)),
  };
  return projectEliminationStage(next) ? next : null;
}
