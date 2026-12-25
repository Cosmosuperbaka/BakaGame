// ==================== 赛制：一对一对阵图 ====================
// 按种子排的单败与双败：谁在哪一场碰到谁，一开始就能整张画出来。
// 纯推导：给出种子与已有赛果，算出每个场次的双方、去向与名次分批。场次按依赖次序排列。
import {
  hasCEETournamentThirdPlace,
  type CEETournamentBestOf,
  type CEETournamentElimination,
  type CEETournamentLane,
  type CEETournamentNode,
  type CEETournamentSlot,
} from "../../shared/CEETournament";
import {
  ceeTournamentPlacesOf,
  orderCEETournamentBatches,
  settleCEETournamentNode,
  type CEETournamentBatch,
  type CEETournamentFixtures,
  type CEETournamentRankRange,
  type CEETournamentStageRun,
} from "./CEETournamentFixtures";

/** 参赛方：编号；null 为空位（轮空）；undefined 为还没决出。 */
type Side = string | null | undefined;
type Source = NonNullable<CEETournamentSlot["source"]>;
type Rank = 1 | 2;
interface Plan {
  readonly id: string;
  readonly lane: CEETournamentLane;
  readonly round: number;
  readonly index: number;
  readonly sources: readonly [Source, Source];
  readonly bestOf: CEETournamentBestOf;
}
interface Outcome {
  readonly 1: Side;
  readonly 2: Side;
}
interface Stage {
  readonly prefix: string;
  readonly format: CEETournamentElimination;
  /** 本阶段的种子；上游没打完时已知人数、未知是谁，用 undefined 占位。 */
  readonly entrants: readonly (string | undefined)[];
}

const winnerOf = (node: string): Source => ({ node, rank: 1 });
const loserOf = (node: string): Source => ({ node, rank: 2 });

/** 标准种子位：一号对末号，强者尽量晚碰面。 */
function seedOrder(size: number): number[] {
  let order = [0];
  while (order.length < size) {
    const last = order.length * 2 - 1;
    order = order.flatMap((seed) => [seed, last - seed]);
  }
  return order;
}

/** 胜者组：第一轮按种子位，之后相邻两场的胜者相遇。 */
function upperRounds(
  prefix: string,
  size: number,
  rounds: number,
  bestOf: (round: number) => CEETournamentBestOf
): Plan[] {
  const order = seedOrder(size);
  return Array.from({ length: rounds }, (_, step) => {
    const round = step + 1;
    return Array.from({ length: size / 2 ** round }, (_, index): Plan => ({
      id: `${prefix}-u${round}-${index}`,
      lane: "upper",
      round,
      index,
      sources:
        round === 1
          ? [{ seed: order[2 * index]! }, { seed: order[2 * index + 1]! }]
          : [
              winnerOf(`${prefix}-u${round - 1}-${2 * index}`),
              winnerOf(`${prefix}-u${round - 1}-${2 * index + 1}`),
            ],
      bestOf: bestOf(round),
    }));
  }).flat();
}

function planSingle({ prefix, format, entrants }: Stage): Plan[] {
  const full = Math.ceil(Math.log2(entrants.length));
  const rounds = full - Math.log2(format.until);
  const plans = upperRounds(prefix, 2 ** full, rounds, (round) =>
    round === full ? format.finalBestOf : format.bestOf
  );
  if (hasCEETournamentThirdPlace(format, entrants.length))
    plans.push({
      id: `${prefix}-t1-0`,
      lane: "third",
      round: 1,
      index: 0,
      sources: [loserOf(`${prefix}-u${rounds - 1}-0`), loserOf(`${prefix}-u${rounds - 1}-1`)],
      bestOf: format.bestOf,
    });
  return plans;
}

/**
 * 败者组每两轮收一次：奇数轮由败者组内部对阵，偶数轮接住刚从胜者组掉下来的；
 * 接入时左右交叉，避免马上又碰到刚输给的对手。
 */
function lowerRounds({ prefix, format }: Stage, size: number, rounds: number): Plan[] {
  const plans: Plan[] = [];
  const lower = (round: number, index: number) => `${prefix}-l${round}-${index}`;
  for (let step = 1; step < rounds; step += 1) {
    const count = size / 2 ** (step + 1);
    for (let index = 0; index < count; index += 1) {
      const upper = `${prefix}-u${step + 1}-${count > 1 ? index ^ 1 : index}`;
      const base = { lane: "lower" as const, index, bestOf: format.bestOf };
      plans.push({
        ...base,
        id: lower(2 * step - 1, index),
        round: 2 * step - 1,
        sources:
          step === 1
            ? [loserOf(`${prefix}-u1-${2 * index}`), loserOf(`${prefix}-u1-${2 * index + 1}`)]
            : [
                winnerOf(lower(2 * step - 2, 2 * index)),
                winnerOf(lower(2 * step - 2, 2 * index + 1)),
              ],
      });
      plans.push({
        ...base,
        id: lower(2 * step, index),
        round: 2 * step,
        sources: [winnerOf(lower(2 * step - 1, index)), loserOf(upper)],
      });
    }
  }
  return plans;
}

function planDouble(stage: Stage): Plan[] {
  const { prefix, format, entrants } = stage;
  const full = Math.ceil(Math.log2(entrants.length));
  const rounds = format.until === 1 ? full : full - Math.log2(format.until) + 1;
  // 胜者组第 r 轮先于败者组第 2r-2 轮，后者又先于胜者组第 r+1 轮。
  const dependency = (plan: Plan) => (plan.lane === "upper" ? 2 * plan.round - 2.5 : plan.round);
  const plans = [
    ...upperRounds(prefix, 2 ** full, rounds, () => format.bestOf),
    ...lowerRounds(stage, 2 ** full, rounds),
  ].sort((left, right) => dependency(left) - dependency(right));
  if (format.until > 1) return plans;
  const champion = winnerOf(`${prefix}-u${full}-0`);
  const challenger =
    full === 1 ? loserOf(`${prefix}-u1-0`) : winnerOf(`${prefix}-l${2 * full - 2}-0`);
  const final = { lane: "final" as const, index: 0, bestOf: format.finalBestOf };
  plans.push({ ...final, id: `${prefix}-f1-0`, round: 1, sources: [champion, challenger] });
  // 重置决赛由胜者组冠军对首场胜者：首场就是他赢的话两边是同一方，不用再打。
  if (format.kind === "double" && format.resetFinal)
    plans.push({
      ...final,
      id: `${prefix}-f2-0`,
      round: 2,
      sources: [champion, winnerOf(`${prefix}-f1-0`)],
    });
  return plans;
}

// ---------- 推进 ----------

const isKnown = (side: Side): side is string => typeof side === "string";

/** 逐场定下双方与胜负。一侧是空位时另一侧直接晋级；两侧都空的场次不存在，不列出来。 */
function advance(
  plans: readonly Plan[],
  entrants: Stage["entrants"],
  fixtures: CEETournamentFixtures
) {
  const outcomes = new Map<string, Outcome>();
  const nodes: CEETournamentNode[] = [];
  for (const { sources, ...plan } of plans) {
    const sides = sources.map((source): Side => {
      if ("node" in source) return outcomes.get(source.node)![source.rank as Rank];
      return source.seed < entrants.length ? entrants[source.seed] : null;
    });
    const present = sides.filter((side) => side !== null);
    if (present.length < 2)
      outcomes.set(plan.id, { 1: present.length ? present[0] : null, 2: null });
    if (present.length === 0) continue;
    const same = sides.every(isKnown) && sides[0] === sides[1];
    const node = settleCEETournamentNode(
      {
        ...plan,
        slots: sides.flatMap((side, index) =>
          side === null ? [] : [{ entrantId: same ? undefined : side, source: sources[index]! }]
        ),
        up: 1,
        down: 1,
        record: null,
      },
      fixtures
    );
    nodes.push(same ? { ...node, status: "skipped" } : node);
    if (present.length < 2) continue;
    const result = fixtures.get(plan.id)?.result;
    const places = result && ceeTournamentPlacesOf(result);
    outcomes.set(plan.id, {
      1: places ? present.find((side) => places.get(side!) === 1) : undefined,
      2: places ? present.find((side) => places.get(side!) === 2) : undefined,
    });
  }
  return { nodes, outcomes };
}

// ---------- 名次 ----------

/** 名次相同的一批由哪些场的胜者或负者组成。 */
interface Pick {
  readonly from: readonly Plan[];
  readonly rank: Rank;
}
const winners = (from: readonly Plan[]): Pick => ({ from, rank: 1 });
const losers = (from: readonly Plan[]): Pick => ({ from, rank: 2 });

/** 从高到低分批：打到剩几方为止的先是留下来的；其余越晚输掉的名次越高，同一轮输掉的并列。 */
function picksOf(
  format: CEETournamentElimination,
  plans: readonly Plan[],
  nodes: readonly CEETournamentNode[]
) {
  const rounds = (lane: CEETournamentLane) =>
    [...new Set(plans.filter((plan) => plan.lane === lane).map((plan) => plan.round))]
      .sort((left, right) => right - left)
      .map((round) => plans.filter((plan) => plan.lane === lane && plan.round === round));
  const upper = rounds("upper");
  if (format.kind === "single") {
    if (format.until > 1) return [winners(upper[0]!), ...upper.map(losers)];
    const [third] = rounds("third");
    const next = third ? [winners(third), losers(third)] : upper.slice(1, 2).map(losers);
    return [winners(upper[0]!), losers(upper[0]!), ...next, ...upper.slice(2).map(losers)];
  }
  const lower = rounds("lower");
  if (format.until > 1) return [winners(upper[0]!), winners(lower[0]!), ...lower.map(losers)];
  const skipped = nodes.some((node) => node.status === "skipped");
  const final = rounds("final")[skipped ? 1 : 0]!;
  return [winners(final), losers(final), ...lower.map(losers)];
}

/** 还在比的各方：从要打的下一场起，一路赢下去是最好的名次，一路输下去是最差的。 */
function rangesOf(
  plans: readonly Plan[],
  nodes: readonly CEETournamentNode[],
  picks: readonly Pick[],
  batches: readonly CEETournamentBatch[]
): Map<string, CEETournamentRankRange> {
  let taken = 0;
  const spans = batches.map(({ size }): CEETournamentRankRange => {
    taken += size;
    return [taken - size + 1, taken];
  });
  const status = new Map(nodes.map((node) => [node.id, node.status]));
  const landing = (nodeId: string, rank: Rank): number => {
    const exit = status.get(nodeId) === "bye" ? 1 : rank;
    const batch = picks.findIndex(
      (pick) => pick.rank === exit && pick.from.some((plan) => plan.id === nodeId)
    );
    if (batch !== -1) return batch;
    const next = plans.find(({ sources }) =>
      sources.some((source) => "node" in source && source.node === nodeId && source.rank === exit)
    );
    // 没有下一场的只剩决赛首场的负者：要么就是亚军，要么还有重置决赛，都在前两名。
    return next ? landing(next.id, rank) : 1;
  };
  const ranges = new Map<string, CEETournamentRankRange>();
  // 场次按依赖次序排，同一方出现在几场里时以最后那一场为准。
  for (const node of nodes)
    if (node.status !== "done" && node.status !== "bye" && node.status !== "skipped")
      for (const { entrantId } of node.slots)
        if (entrantId !== null)
          ranges.set(entrantId, [spans[landing(node.id, 1)]![0], spans[landing(node.id, 2)]![1]]);
  return ranges;
}

export function runCEETournamentBracket(
  stage: Stage,
  fixtures: CEETournamentFixtures
): CEETournamentStageRun {
  const { format, entrants } = stage;
  const plans = format.kind === "single" ? planSingle(stage) : planDouble(stage);
  const { nodes, outcomes } = advance(plans, entrants, fixtures);
  const picks = picksOf(format, plans, nodes);
  const batches = picks.map(({ from, rank }): CEETournamentBatch => {
    const found = from.map((plan) => outcomes.get(plan.id)![rank]);
    return {
      size: found.filter((side) => side !== null).length,
      entrants: found
        .filter(isKnown)
        .sort((left, right) => entrants.indexOf(left) - entrants.indexOf(right)),
    };
  });
  return {
    nodes,
    table: [],
    batches: batches.filter((batch) => batch.size > 0),
    order: orderCEETournamentBatches(batches),
    ranges: rangesOf(plans, nodes, picks, batches),
    drawings: [],
  };
}
