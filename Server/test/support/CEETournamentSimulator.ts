// ==================== 赛制图模拟器 ====================
// 用可复现的随机数把一张赛制图从头打到尾，每打一场、抽一签都交出当时的赛程。
import { drawCEETournamentRound } from "../../src/domain/tournament/CEETournamentHeats";
import type { CEETournamentFixture } from "../../src/domain/tournament/CEETournamentFixtures";
import {
  projectCEETournament,
  type CEETournamentSchedule,
} from "../../src/domain/tournament/CEETournamentSchedule";
import {
  CEE_TOURNAMENT_FORMATS,
  ceeTournamentCutsOf,
  type CEETournamentEntry,
  type CEETournamentFormat,
  type CEETournamentMatchResult,
  type CEETournamentNode,
  type CEETournamentStage,
} from "../../src/shared/CEETournament";

/** 可复现的随机整数：取 0 到 n-1。 */
export function seededRandom(seed: number): (exclusiveMax: number) => number {
  let state = seed >>> 0;
  return (exclusiveMax) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) % exclusiveMax;
  };
}

export const entrantNames = (count: number, prefix = "t"): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);
export const seedsOf = (entrantIds: string[]): CEETournamentEntry => ({
  kind: "seeds",
  count: entrantIds.length,
  entrantIds,
});
export const ranksOf = (stageId: string, ...ranks: number[]): CEETournamentEntry => ({
  kind: "ranks",
  stageId,
  ranks,
});
export function stageOf<K extends CEETournamentFormat["kind"]>(
  id: string,
  kind: K,
  entries: CEETournamentEntry[],
  format: Partial<Extract<CEETournamentFormat, { kind: K }>> = {},
  patch: Partial<CEETournamentStage> = {}
): CEETournamentStage {
  return {
    id,
    name: id.toUpperCase(),
    unit: "team",
    format: { ...CEE_TOURNAMENT_FORMATS[kind], ...format } as CEETournamentFormat,
    entries,
    pairing: "seeded",
    rules: {},
    ...patch,
  };
}

/** 赛果：排在前面的胜。`groups` 是从高到低的名次分批。 */
export function resultOf(
  node: Pick<CEETournamentNode, "slots" | "bestOf">,
  groups: string[][]
): CEETournamentMatchResult {
  const ids = node.slots.map((slot) => slot.entrantId!);
  const needed = Math.ceil(node.bestOf / 2);
  return {
    ranking: groups,
    reason: "played",
    completed: true,
    endedAt: 0,
    wins: ids.map((id) => (groups[0]!.includes(id) ? needed : 0)),
    games: [],
    note: null,
  };
}
export const winsBy = (node: CEETournamentNode, ...ids: string[]): CEETournamentMatchResult => {
  const rest = node.slots.map((slot) => slot.entrantId!).filter((id) => !ids.includes(id));
  return resultOf(
    node,
    [...ids, ...rest].map((id) => [id])
  );
};

export type Decide = (node: CEETournamentNode) => CEETournamentMatchResult;
/** 种子靠前的总是赢；编号末尾的数字即种子。 */
export const favourite: Decide = (node) =>
  winsBy(
    node,
    ...node.slots
      .map((slot) => slot.entrantId!)
      .sort((left, right) => Number(/\d+$/.exec(left)) - Number(/\d+$/.exec(right)))
  );
/** 随机名次；去留线以外的位置有时并列。 */
export const randomly =
  (random: (exclusiveMax: number) => number): Decide =>
  (node) => {
    const pool = node.slots.map((slot) => slot.entrantId!);
    const cuts = ceeTournamentCutsOf(node, node.slots.length);
    const groups: string[][] = [];
    let placed = 0;
    while (pool.length > 0) {
      const [picked] = pool.splice(random(pool.length), 1);
      const tie = placed > 0 && !cuts.includes(placed) && pool.length > 0 && random(5) === 0;
      if (tie) groups.at(-1)!.push(picked!);
      else groups.push([picked!]);
      placed += 1;
    }
    return resultOf(node, groups);
  };

export interface Simulation {
  schedule: CEETournamentSchedule;
  fixtures: CEETournamentFixture[];
  draws: Map<string, string[][]>;
}
/** 一场一场打完；`each` 在每一步之后拿到当时的赛程。 */
export function playTournament(
  stages: CEETournamentStage[],
  {
    decide = favourite,
    random = seededRandom(1),
    each,
  }: {
    decide?: Decide;
    random?: (exclusiveMax: number) => number;
    each?: (step: Simulation) => void;
  } = {}
): Simulation {
  const fixtures: CEETournamentFixture[] = [];
  const draws = new Map<string, string[][]>();
  for (;;) {
    const schedule = projectCEETournament(stages, fixtures, draws);
    each?.({ schedule, fixtures, draws });
    const drawing = schedule.stages
      .flatMap(({ stage, run }) => run.drawings.map((entry) => ({ stage, entry })))
      .find(({ entry }) => entry.groups === null);
    if (drawing) {
      draws.set(
        `${drawing.stage.id}-${drawing.entry.round}`,
        drawCEETournamentRound(drawing.entry, random)
      );
      continue;
    }
    const ready = schedule.stages.flatMap(({ run }) =>
      run.nodes.filter((node) => node.status === "ready")
    );
    if (ready.length === 0) return { schedule, fixtures, draws };
    const node = ready[random(ready.length)]!;
    fixtures.push({
      nodeId: node.id,
      matchId: `m${fixtures.length + 1}`,
      entrantIds: node.slots.map((slot) => slot.entrantId!),
      result: decide(node),
    });
  }
}
