// ==================== 赛制：混战与抽签淘汰 ====================
// 每一轮把还在的人重新分场：混战按种子蛇形发，抽签的由签决定。下一轮要等这一轮打完才排得出，
// 但每轮几场、每场几方只由人数决定，没打到的轮次先摆出空位。
import {
  hasCEETournamentThirdPlace,
  keptOfCEETournamentHeat,
  planCEETournamentRounds,
  type CEETournamentElimination,
  type CEETournamentMatchResult,
  type CEETournamentNode,
} from "../../shared/CEETournament";
import {
  ceeTournamentPlacesOf,
  orderCEETournamentBatches,
  settleCEETournamentNode,
  type CEETournamentBatch,
  type CEETournamentDrawing,
  type CEETournamentDraws,
  type CEETournamentFixtures,
  type CEETournamentRankRange,
  type CEETournamentStageRun,
} from "./CEETournamentFixtures";
import {
  createCEETournamentMeetings,
  dealCEETournamentHeats,
  seatCEETournamentRound,
} from "./CEETournamentHeats";

export interface CEETournamentPoolStage {
  readonly prefix: string;
  readonly format: CEETournamentElimination;
  readonly drawn: boolean;
  /** 按种子排的参赛方；上游没打完为 null，只摆空位。 */
  readonly entrants: readonly string[] | null;
  readonly count: number;
  /** 是不是同一个上游阶段来的，首轮尽量分开。 */
  readonly kin: (left: string, right: string) => boolean;
}

const LANES = { upper: "u", lower: "l", final: "f", third: "t" } as const;
interface Round {
  readonly lane: keyof typeof LANES;
  readonly round: number;
  readonly heats: readonly number[];
  readonly keep: number;
}
/** 一轮打下来的结果。 */
interface Played {
  readonly complete: boolean;
  /** 留下的，按场内名次、再按原来的强弱排。 */
  readonly kept: readonly string[];
  /** 没留下的，按场内名次分批；没打完的场次先占位。 */
  readonly dropped: readonly CEETournamentBatch[];
  /** 已经打完的各方在自己那场的名次；轮空算第一。 */
  readonly places: ReadonlyMap<string, number>;
}
type Pool = readonly string[] | null;

const blank = (size: number): CEETournamentBatch => ({ size, entrants: [] });
const isPlaced = (batches: readonly CEETournamentBatch[]) =>
  batches.every((batch) => batch.entrants.length > 0);
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const outOf = ({ heats, keep }: Round) =>
  sum(heats.map((heat) => heat - keptOfCEETournamentHeat(heat, keep)));

/** 一场里各方的名次；轮空的直接算第一，没打完为空。 */
function placesOf(
  heat: readonly string[] | undefined,
  result: CEETournamentMatchResult | null
): ReadonlyMap<string, number> {
  if (result) return ceeTournamentPlacesOf(result);
  return new Map(heat?.length === 1 ? [[heat[0]!, 1]] : []);
}

/** 逐轮摆场次、读赛果；交手记录与等着抽的签都收在里面。 */
function createTable(
  { prefix, format, drawn, kin }: CEETournamentPoolStage,
  fixtures: CEETournamentFixtures,
  draws: CEETournamentDraws
) {
  const nodes: CEETournamentNode[] = [];
  const drawings: CEETournamentDrawing[] = [];
  const meetings = createCEETournamentMeetings();

  /** 各场坐谁；人还不知道、还没抽、或主办方还没排的为 null。 */
  const seat = (plan: Round, pool: Pool): readonly (readonly string[])[] | null => {
    if (!pool) return null;
    // 只剩一场时谁都在场，不用抽。
    if (plan.heats.length === 1) return [pool];
    const first = nodes.length === 0;
    const clash = (left: string, right: string) =>
      meetings.count(left, right) + Number(first && kin(left, right));
    if (!drawn) return dealCEETournamentHeats(pool, plan.heats, clash);
    const pools = [{ members: pool, heats: plan.heats }];
    const turn = { round: `${LANES[plan.lane]}${plan.round}`, pools, tiered: false, clash };
    return seatCEETournamentRound(prefix, turn, draws, drawings);
  };

  /** 三方以上的只打一局；混战里凑不满、只有两方的照约好的局数打，决赛也不例外。 */
  const bestOfHeat = (heat: number, lane: Round["lane"]) => {
    if (heat > 2) return 1;
    return lane === "final" && format.size === 2 ? format.finalBestOf : format.bestOf;
  };

  const play = (plan: Round, pool: Pool): Played => {
    const seated = seat(plan, pool);
    const places = new Map<string, number>();
    const kept: string[] = [];
    const dropped = new Map<number, { size: number; entrants: string[] }>();
    const drop = (place: number, entrants: string[]) => {
      const batch = dropped.get(place) ?? { size: 0, entrants: [] };
      dropped.set(place, {
        size: batch.size + 1,
        entrants: [...batch.entrants, ...entrants],
      });
    };
    plan.heats.forEach((size, index) => {
      const heat = seated?.[index];
      const keep = keptOfCEETournamentHeat(size, plan.keep);
      const node = settleCEETournamentNode(
        {
          id: `${prefix}-${LANES[plan.lane]}${plan.round}-${index}`,
          lane: plan.lane,
          round: plan.round,
          index,
          slots: Array.from({ length: size }, (_, slot) => ({
            entrantId: heat?.[slot],
            source: null,
          })),
          up: size === 1 ? 0 : keep,
          down: size === 1 ? 0 : size - keep,
          bestOf: bestOfHeat(size, plan.lane),
          record: null,
        },
        fixtures,
        pool !== null && seated === null
      );
      nodes.push(node);
      const result = fixtures.get(node.id)?.result ?? null;
      for (const [entrantId, place] of placesOf(heat, result)) {
        places.set(entrantId, place);
        if (place <= keep) kept.push(entrantId);
        else drop(place, [entrantId]);
      }
      if (result) meetings.add(heat!);
      else for (let place = keep + 1; place <= size; place += 1) drop(place, []);
    });
    const byStrength = (left: string, right: string) =>
      places.get(left)! - places.get(right)! || pool!.indexOf(left) - pool!.indexOf(right);
    const complete = pool !== null && places.size === pool.length;
    const batches = [...dropped]
      .sort(([left], [right]) => left - right)
      .map(([, batch]) => ({ ...batch, entrants: batch.entrants.sort(byStrength) }));
    return {
      complete,
      kept: kept.sort(byStrength),
      // 混战里同场可能并列，整轮打完才知道每一批几方。
      dropped:
        complete || format.size === 2
          ? batches
          : [{ size: sum(batches.map((batch) => batch.size)), entrants: [], loose: true }],
      places,
    };
  };

  return {
    nodes,
    drawings,
    play,
    /** 只有一场、打完就排出全部名次的：决赛与季军赛。 */
    rank: (plan: Round, pool: Pool): CEETournamentBatch[] => {
      const { complete, places } = play(plan, pool);
      const size = plan.heats[0]!;
      if (!complete) return size === 2 ? [blank(1), blank(1)] : [{ ...blank(size), loose: true }];
      return [...new Set(places.values())].map((place) => {
        const entrants = [...places].filter((entry) => entry[1] === place).map(([id]) => id);
        return { size: entrants.length, entrants };
      });
    },
    /** 不用打的一场，只留个位置。 */
    skip: (plan: Round) => {
      play(plan, null);
      nodes.push({ ...nodes.pop()!, status: "skipped" });
    },
  };
}

/** 每一轮的淘汰者排在第几到第几名，以及从某一轮起一路输下去最差落到第几名。 */
function createFloor(format: CEETournamentElimination, count: number, plans: readonly Round[]) {
  const double = format.kind === "double";
  const final = plans.find((plan) => plan.lane === "final");
  let left = count;
  const before = plans.map((plan) => {
    const current = left;
    // 双败里从胜者组掉下来的还没有淘汰。
    if (plan.lane === "lower" || !double) left -= outOf(plan);
    return current;
  });
  const floorOf = (from: number, lane: Round["lane"]): number => {
    const next = plans.findIndex((plan, index) => index >= from && plan.lane === lane);
    if (next === -1) return final ? final.heats[0]! : format.until;
    return double && lane === "upper" ? floorOf(next + 1, "lower") : before[next]!;
  };
  const outAt = (index: number): CEETournamentRankRange => [
    before[index]! - outOf(plans[index]!) + 1,
    before[index]!,
  ];
  return { floorOf, outAt };
}

type Table = ReturnType<typeof createTable>;
/** 决赛之前的各轮打完之后。 */
interface Rounds {
  /** 各组还在的人，按强弱排；人还没定下来为 null。单败只有胜者组。 */
  readonly upper: Pool;
  readonly lower: Pool;
  /** 每一轮淘汰的几批，先淘汰的在后。 */
  readonly fallen: CEETournamentBatch[][];
  readonly ranges: Map<string, CEETournamentRankRange>;
}

/** 决赛之前逐轮打：留下的进下一轮，双败里从胜者组掉下来的并进败者组。 */
function playRounds(
  { format, count, entrants }: CEETournamentPoolStage,
  plans: readonly Round[],
  table: Table
): Rounds {
  const { floorOf, outAt } = createFloor(format, count, plans);
  const ranges: Rounds["ranges"] = new Map();
  const fallen: CEETournamentBatch[][] = [];
  const pools: Record<"upper" | "lower", Pool> = { upper: entrants, lower: entrants && [] };
  plans.forEach((plan, index) => {
    if (plan.lane !== "upper" && plan.lane !== "lower") return;
    const { lane } = plan;
    const pool = pools[lane];
    const { complete, kept, dropped, places } = table.play(plan, pool);
    const falls = format.kind === "double" && lane === "upper";
    const rangeOf = (entrantId: string): CEETournamentRankRange => {
      if (!places.has(entrantId)) return [1, floorOf(index, lane)];
      if (kept.includes(entrantId)) return [1, floorOf(index + 1, lane)];
      return falls ? [1, floorOf(index + 1, "lower")] : outAt(index);
    };
    for (const entrantId of pool ?? []) ranges.set(entrantId, rangeOf(entrantId));
    pools[lane] = complete ? kept : null;
    if (!falls) fallen.unshift([...dropped]);
    // 刚从胜者组掉下来的排在败者组原来的人前面。
    else
      pools.lower =
        complete && pools.lower
          ? [...dropped.flatMap((batch) => batch.entrants), ...pools.lower]
          : null;
  });
  return { ...pools, fallen, ranges };
}

/** 一对一单败的季军赛：两名半决赛败者再打一场，不打就并列第三。 */
function playThirdPlace(
  { format, count }: Pick<CEETournamentPoolStage, "format" | "count">,
  losers: readonly CEETournamentBatch[] | undefined,
  table: Table
): CEETournamentBatch[] | null {
  if (!hasCEETournamentThirdPlace(format, count)) return null;
  const { entrants } = losers![0]!;
  return table.rank(
    { lane: "third", round: 1, heats: [2], keep: 1 },
    entrants.length === 2 ? entrants : null
  );
}

/** 决赛排出的几批；打到剩几方就收的没有决赛，留下的按组分批。 */
function playFinal(
  format: CEETournamentElimination,
  final: Round | undefined,
  { upper, lower }: Rounds,
  table: Table
): CEETournamentBatch[] {
  const pool = upper && lower && [...upper, ...lower];
  if (!final) {
    // 双败留下的分胜者组与败者组两批，各几方要打完才看得出。
    if (!upper || !lower)
      return [{ ...blank(format.until), ...(format.kind === "double" && { loose: true }) }];
    return [upper, lower]
      .filter((group) => group.length > 0)
      .map((group) => ({ size: group.length, entrants: group }));
  }
  const top = table.rank(final, pool);
  const resets =
    format.kind === "double" && format.size === 2 && format.until === 1 && format.resetFinal;
  if (!resets) return top;
  // 败者组冠军赢下首场后还要再打一场；胜者组冠军首场就赢了的话不用打。
  const again: Round = { ...final, round: 2 };
  if (isPlaced(top) && top[0]!.entrants[0] !== pool![0]) return table.rank(again, pool);
  if (isPlaced(top)) table.skip(again);
  else table.rank(again, null);
  return top;
}

export function runCEETournamentPools(
  stage: CEETournamentPoolStage,
  fixtures: CEETournamentFixtures,
  draws: CEETournamentDraws
): CEETournamentStageRun {
  const { format, count } = stage;
  const plans: readonly Round[] = planCEETournamentRounds(format, count)!;
  const table = createTable(stage, fixtures, draws);
  const rounds = playRounds(stage, plans, table);
  const [losers, ...earlier] = rounds.fallen;
  const third = playThirdPlace(stage, losers, table) ?? losers ?? [];
  const top = playFinal(
    format,
    plans.find((plan) => plan.lane === "final"),
    rounds,
    table
  );
  const batches = [...top, ...third, ...earlier.flat()];
  return {
    nodes: table.nodes,
    table: [],
    batches,
    order: orderCEETournamentBatches(batches),
    ranges: rounds.ranges,
    drawings: table.drawings,
  };
}
