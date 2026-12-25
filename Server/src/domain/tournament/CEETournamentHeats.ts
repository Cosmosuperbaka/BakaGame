// ==================== 赛制：分场与抽签 ====================
// 混战每轮把人分到几场、分组把人分到几组，都是同一件事：按种子蛇形发，或者抽签。
import {
  CEETournamentScheduleConflict,
  type CEETournamentDrawing,
  type CEETournamentDraws,
} from "./CEETournamentFixtures";

type Clash = CEETournamentDrawing["clash"];

/** 各场坐满的次序：第 t 轮只发给人数多于 t 的那几场。 */
const tiersOf = (heats: readonly number[]): number[][] =>
  Array.from({ length: Math.max(0, ...heats) }, (_, tier) =>
    heats.flatMap((size, index) => (size > tier ? [index] : []))
  );

/** 分场的工作台：里面一律用签池里的序号，两两的碰面次数先算成表，换位时只看差值。 */
function createSeating(pool: readonly string[], clash: Clash, seated: number[][]) {
  const table = pool.map((left) => pool.map((right) => (left === right ? 0 : clash(left, right))));
  /** 把这一场的某一位换成 next 之后，他与同场其余各方碰过几次。 */
  const costAt = (heat: readonly number[], slot: number, next: number) =>
    heat.reduce((sum, other, index) => (index === slot ? sum : sum + table[next]![other]!), 0);
  return {
    /** 对调两个签位能少碰几次面；只有变少才真的换。返回少了几次。 */
    swap: (
      left: readonly [number, number],
      right: readonly [number, number],
      even = false
    ): number => {
      const [leftHeat, rightHeat] = [seated[left[0]]!, seated[right[0]]!];
      if (leftHeat === rightHeat) return 0;
      const [leftOne, rightOne] = [leftHeat[left[1]]!, rightHeat[right[1]]!];
      const gain =
        costAt(leftHeat, left[1], leftOne) +
        costAt(rightHeat, right[1], rightOne) -
        costAt(leftHeat, left[1], rightOne) -
        costAt(rightHeat, right[1], leftOne);
      if (gain < 0 || (gain === 0 && !even)) return 0;
      leftHeat[left[1]] = rightOne;
      rightHeat[right[1]] = leftOne;
      return gain;
    },
    cost: () =>
      seated.reduce(
        (sum, heat) =>
          sum + heat.reduce((total, one, slot) => total + costAt(heat, slot, one), 0) / 2,
        0
      ),
    names: () => seated.map((heat) => heat.map((index) => pool[index]!)),
  };
}

/**
 * 蛇形分场：一轮正着发、一轮反着发，各场实力接近；再在同一轮发出去的人之间换位，
 * 让已经碰过面的尽量分开。结果只由种子次序与交手记录决定。
 */
export function dealCEETournamentHeats(
  pool: readonly string[],
  heats: readonly number[],
  clash: Clash
): string[][] {
  const seated: number[][] = heats.map(() => []);
  const tiers = tiersOf(heats);
  // 轮空的场次先发，高种子才轮得到。
  tiers[0]?.sort((left, right) => Number(heats[right] === 1) - Number(heats[left] === 1));
  let next = 0;
  tiers.forEach((indexes, tier) => {
    for (const index of tier % 2 === 0 ? indexes : [...indexes].reverse())
      seated[index]!.push(next++);
  });
  const seating = createSeating(pool, clash, seated);
  const improve = () =>
    tiers.reduce(
      (total, indexes, tier) =>
        total +
        indexes.reduce(
          (sum, left, position) =>
            sum +
            indexes
              .slice(position + 1)
              .reduce((gain, right) => gain + seating.swap([left, tier], [right, tier]), 0),
          0
        ),
      0
    );
  // 每一遍都要让总次数变少才接着来，必然停得下来。
  while (improve() > 0);
  return seating.names();
}

/** 随机换位多少次还避不开就认了：剩下的重复交手是人数凑不开，不是运气不好。 */
const DRAW_STEPS = 4000;

/**
 * 抽签：先彻底打乱，再随机换位避开打过的对手，换到没有重复或换够次数为止。
 * `random(n)` 取 0 到 n-1 的均匀随机数，线上用加密随机源。
 */
export function drawCEETournamentRound(
  { pools, tiered, clash }: CEETournamentDrawing,
  random: (exclusiveMax: number) => number
): string[][] {
  const shuffled = (length: number, offset: number): number[] => {
    const values = Array.from({ length }, (_, index) => offset + index);
    for (let index = length - 1; index > 0; index -= 1) {
      const other = random(index + 1);
      [values[index], values[other]] = [values[other]!, values[index]!];
    }
    return values;
  };
  return pools.flatMap(({ members, heats }) => {
    const seated: number[][] = heats.map(() => []);
    /** 可以互换的签位：分组时只在同一档里换，其余随便换。 */
    const lanes: Array<Array<readonly [heat: number, slot: number]>> = [];
    let taken = 0;
    for (const indexes of tiered
      ? tiersOf(heats)
      : [heats.flatMap((size, index) => Array.from({ length: size }, () => index))]) {
      const order = shuffled(indexes.length, taken);
      taken += indexes.length;
      lanes.push(indexes.map((heat, position) => [heat, seated[heat]!.push(order[position]!) - 1]));
    }
    const seating = createSeating(members, clash, seated);
    let cost = seating.cost();
    for (let step = 0; cost > 0 && step < DRAW_STEPS; step += 1) {
      const lane = lanes[random(lanes.length)]!;
      cost -= seating.swap(lane[random(lane.length)]!, lane[random(lane.length)]!, true);
    }
    return seating.names();
  });
}

// ---------- 抽好的签与交手记录 ----------

/** 分场是不是恰好就是这一轮的人与场次，各池的人都在自己的那几场里。 */
export function isCEETournamentSeating(
  groups: readonly (readonly string[])[],
  pools: CEETournamentDrawing["pools"]
): boolean {
  let taken = 0;
  const fits = pools.every(({ members, heats }) => {
    const own = groups.slice(taken, taken + heats.length);
    taken += heats.length;
    return (
      own.map((group) => group.length).join() === heats.join() &&
      own.flat().sort().join() === [...members].sort().join()
    );
  });
  return fits && taken === groups.length;
}

/** 这一轮定下的分场，同时把这一轮记进 `drawings`；还没抽、或主办方还没排的为 null。 */
export function seatCEETournamentRound(
  prefix: string,
  drawing: Omit<CEETournamentDrawing, "groups">,
  draws: CEETournamentDraws,
  drawings: CEETournamentDrawing[]
): CEETournamentDrawing["groups"] {
  const key = `${prefix}-${drawing.round}`;
  const groups = draws.get(key) ?? null;
  // 对不上说明定下之后前面的赛果、种子或赛制又变了。
  if (groups && !isCEETournamentSeating(groups, drawing.pools))
    throw new CEETournamentScheduleConflict({ draw: key });
  drawings.push({ ...drawing, groups });
  return groups;
}

export interface CEETournamentMeetings {
  /** 两方在同一场里碰过几次。 */
  readonly count: (left: string, right: string) => number;
  readonly add: (heat: readonly string[]) => void;
}
export function createCEETournamentMeetings(): CEETournamentMeetings {
  const counts = new Map<string, number>();
  const keyOf = (left: string, right: string) => [left, right].sort().join(" ");
  const count = (left: string, right: string) => counts.get(keyOf(left, right)) ?? 0;
  return {
    count,
    add: (heat) => {
      heat.forEach((left, index) => {
        for (const right of heat.slice(index + 1))
          counts.set(keyOf(left, right), count(left, right) + 1);
      });
    },
  };
}
