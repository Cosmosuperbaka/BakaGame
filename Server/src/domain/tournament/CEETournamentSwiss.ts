// ==================== 赛制：瑞士轮 ====================
// 每轮只在战绩相同的参赛方之间对阵，前几名记一胜、后几名记一负，先到约定胜场晋级、先到约定败场淘汰。
// 按种子排时与 CS2 Major 一致：首轮上下半区对位；之后同战绩里种子最高的打还没碰过的最低种子，
// 第四轮起六方的池子按官方优先表。下一轮由前面全部赛果唯一确定，不另存；一轮没打完就不排下一轮。
import {
  cutCEETournamentHeat,
  splitCEETournamentHeats,
  type CEETournamentNode,
  type CEETournamentSwiss,
  type CEETournamentTableRow,
} from "../../shared/CEETournament";
import {
  blankCEETournamentWinLoss,
  orderCEETournamentBatches,
  settleCEETournamentNode,
  tallyCEETournamentNode,
  type CEETournamentBatch,
  type CEETournamentDrawing,
  type CEETournamentDraws,
  type CEETournamentFixtures,
  type CEETournamentRankRange,
  type CEETournamentStageRun,
  type CEETournamentWinLoss,
} from "./CEETournamentFixtures";
import { dealCEETournamentHeats, requireCEETournamentDraw } from "./CEETournamentHeats";

interface Entry extends CEETournamentWinLoss {
  readonly id: string;
  readonly seed: number;
  hadBye: boolean;
  readonly opponents: Entry[];
}

/** 对手分：打过的对手净胜场之和，衡量赛程有多难。 */
const strengthOf = (entry: Entry) =>
  entry.opponents.reduce((sum, opponent) => sum + opponent.wins - opponent.losses, 0);
/** 阶段中的种子：先看战绩，再看对手分，最后看初始种子。 */
const compareEntries = (left: Entry, right: Entry) =>
  right.wins - left.wins ||
  left.losses - right.losses ||
  strengthOf(right) - strengthOf(left) ||
  left.seed - right.seed;
const metCount = (left: Entry, right: Entry) =>
  left.opponents.filter((opponent) => opponent === right).length;
const recordOf = ({ wins, losses }: Entry) => `${wins}:${losses}`;

// ---------- 配对 ----------

/** Major 规则书第四轮起六方池子的配对优先表，取第一行没有重复交手的。 */
const PRIORITY = [
  "16 25 34",
  "16 24 35",
  "15 26 34",
  "15 24 36",
  "14 26 35",
  "14 25 36",
  "16 23 45",
  "15 23 46",
  "13 26 45",
  "13 25 46",
  "14 23 56",
  "13 24 56",
  "12 36 45",
  "12 35 46",
  "12 34 56",
].map((row) => row.split(" ").map((pair) => [Number(pair[0]) - 1, Number(pair[1]) - 1] as const));

/** 排名最高的对最低的；`met` 为真的组合跳过，配不出来返回 null。 */
function pairExtremes(
  pool: readonly Entry[],
  met: (left: Entry, right: Entry) => boolean
): Entry[][] | null {
  const [first, ...rest] = pool;
  if (!first) return [];
  for (let index = rest.length - 1; index >= 0; index -= 1) {
    const opponent = rest[index]!;
    if (met(first, opponent)) continue;
    const others = pairExtremes(
      rest.filter((entry) => entry !== opponent),
      met
    );
    if (others) return [[first, opponent], ...others];
  }
  return null;
}
function pairPool(pool: readonly Entry[], round: number): Entry[][] {
  if (round === 1) {
    const half = pool.length / 2;
    return pool.slice(0, half).map((entry, index) => [entry, pool[index + half]!]);
  }
  const met = (left: Entry, right: Entry) => metCount(left, right) > 0;
  const row =
    round >= 4 && pool.length === 6
      ? PRIORITY.find((pairs) => pairs.every(([left, right]) => !met(pool[left]!, pool[right]!)))
      : undefined;
  if (row) return row.map((pair) => pair.map((index) => pool[index]!));
  // 池子太小、彼此都打过时只能重赛。
  return pairExtremes(pool, met) ?? pairExtremes(pool, () => false)!;
}

interface Pool {
  readonly record: [number, number];
  readonly members: Entry[];
}
/** 按战绩分池；凑不成场的零头并进下一个池子，最后一个池子的零头并回上一个。 */
function poolsOf(active: readonly Entry[], size: number): Pool[] {
  const pools: Pool[] = [];
  let carried: Entry[] = [];
  for (const record of new Set(active.map(recordOf))) {
    const same = active.filter((entry) => recordOf(entry) === record);
    const members = [...carried, ...same];
    const spare = size === 2 ? members.length % 2 : Number(members.length === 1);
    carried = spare ? members.splice(-1) : [];
    if (members.length > 0) pools.push({ record: [same[0]!.wins, same[0]!.losses], members });
  }
  pools.at(-1)?.members.push(...carried);
  return pools;
}

// ---------- 名次 ----------

/** 打完后的名次：逐名排出先后，或让同战绩的并列。 */
const rankFinished = (ranked: readonly Entry[], exact: boolean): CEETournamentBatch[] => {
  const keyOf = exact ? (entry: Entry) => entry.id : recordOf;
  return [...new Set(ranked.map(keyOf))].map((key) => {
    const entrants = ranked.filter((entry) => keyOf(entry) === key).map((entry) => entry.id);
    return { size: entrants.length, entrants };
  });
};

/**
 * 还没打完时：没淘汰的谁先谁后都会变。一对一里越晚淘汰的胜场越多，前几轮淘汰的不会再挪动；
 * 这一轮刚淘汰的，要等同战绩的都打完才知道几方并列。混战里居中的不增胜负，淘汰的先后没有
 * 这个保证，一律未定。
 */
function rankUnfinished(
  ranked: readonly Entry[],
  { size, losses }: CEETournamentSwiss,
  exact: boolean
): Pick<CEETournamentStageRun, "batches" | "ranges"> {
  const out = size === 2 ? ranked.filter((entry) => entry.losses >= losses) : [];
  const open = ranked.filter((entry) => !out.includes(entry));
  const ranges = new Map<string, CEETournamentRankRange>(
    open.map((entry) => [entry.id, [1, open.length]])
  );
  const settled: CEETournamentBatch[] = [];
  let taken = open.length;
  let loose = open.length;
  for (const wins of new Set(out.map((entry) => entry.wins))) {
    const group = out.filter((entry) => entry.wins === wins);
    /** 再输一场就和这一批并列的。 */
    const joining = open.filter((entry) => entry.wins === wins && entry.losses === losses - 1);
    for (const { id } of joining) ranges.set(id, [1, taken + group.length]);
    for (const { id } of group) ranges.set(id, [taken + 1 - joining.length, taken + group.length]);
    taken += group.length;
    if (joining.length > 0) loose += group.length;
    else if (exact && group.length > 1)
      settled.push(...group.map(() => ({ size: 1, entrants: [] })));
    else settled.push({ size: group.length, entrants: group.map((entry) => entry.id) });
  }
  const unsettled: CEETournamentBatch[] = exact
    ? Array.from({ length: loose }, () => ({ size: 1, entrants: [] }))
    : [{ size: loose, entrants: [], loose: true }];
  return { batches: [...unsettled, ...settled], ranges };
}

/**
 * 每一方最后落在第几到第几名。打满胜场的，只有负场不比他多、还在打的能追上来；打满负场的，
 * 赢过更多场的都在他前面。剩下还在打的，只排得除已经定在他前后的。
 */
function spanOf(entry: Entry, entries: readonly Entry[], { wins, losses }: CEETournamentSwiss) {
  const { length } = entries;
  const advanced = entries.filter((other) => other.wins >= wins);
  const out = entries.filter((other) => other.losses >= losses);
  const open = entries.filter((other) => !advanced.includes(other) && !out.includes(other));
  const count = (list: readonly Entry[], test: (other: Entry) => boolean) =>
    list.filter(test).length;
  const ahead = count(advanced, (other) => other.losses < entry.losses);
  const behind = count(out, (other) => other.wins < entry.wins);
  if (advanced.includes(entry))
    return [
      1 + ahead,
      count([...advanced, ...open], (other) => other.losses <= entry.losses),
    ] as const;
  if (!out.includes(entry)) return [1 + ahead, length - behind] as const;
  const above = count([...open, ...out], (other) => other.wins > entry.wins);
  return [1 + advanced.length + above, length - behind] as const;
}

// ---------- 推进 ----------

export interface CEETournamentSwissStage {
  readonly prefix: string;
  readonly format: CEETournamentSwiss;
  readonly drawn: boolean;
  readonly entrants: readonly string[];
  /** 要不要逐名排出先后：名次还要往下游送人的要，否则同战绩并列就够了。 */
  readonly exact: boolean;
  readonly kin: (left: string, right: string) => boolean;
}

export function runCEETournamentSwiss(
  stage: CEETournamentSwissStage,
  fixtures: CEETournamentFixtures,
  draws: CEETournamentDraws
): CEETournamentStageRun {
  const { prefix, format } = stage;
  const paired = format.size === 2;
  const entries = stage.entrants.map((id, seed): Entry => ({
    ...blankCEETournamentWinLoss(),
    id,
    seed,
    hadBye: false,
    opponents: [],
  }));
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const isOut = (entry: Entry) => entry.losses >= format.losses;
  const isSettled = (entry: Entry) => entry.wins >= format.wins || isOut(entry);
  const heatsOf = ({ members }: Pool) => splitCEETournamentHeats(members.length, format.size);
  const nodes: CEETournamentNode[] = [];
  const drawings: CEETournamentDrawing[] = [];

  /** 这一轮各池的分场；要抽签而还没抽的为 null。 */
  const seat = (pools: readonly Pool[], round: number): readonly (readonly string[])[] | null => {
    const clash = (left: string, right: string) =>
      metCount(byId.get(left)!, byId.get(right)!) + Number(round === 1 && stage.kin(left, right));
    const idsOf = (members: readonly Entry[]) => members.map((entry) => entry.id);
    if (!stage.drawn)
      return pools.flatMap((pool) =>
        paired
          ? pairPool(pool.members, round).map(idsOf)
          : dealCEETournamentHeats(idsOf(pool.members), heatsOf(pool), clash)
      );
    const drawing = pools.map((pool) => ({ members: idsOf(pool.members), heats: heatsOf(pool) }));
    // 每个战绩都只凑得出一场时谁都在场，不用抽。
    if (drawing.every(({ heats }) => heats.length === 1))
      return drawing.map((pool) => pool.members);
    const key = `${prefix}-r${round}`;
    const drawn = draws.get(key);
    if (drawn) return requireCEETournamentDraw(key, drawn, drawing);
    drawings.push({ round: `r${round}`, pools: drawing, tiered: false, clash });
    return null;
  };

  /** 一对一人数为奇数时，排名最低、还没轮空过的一方直接记一胜。 */
  const giveBye = (active: readonly Entry[], round: number, index: number): Entry | null => {
    if (paired ? active.length % 2 === 0 : active.length > 1) return null;
    const entry = [...active].reverse().find((candidate) => !candidate.hadBye) ?? active.at(-1)!;
    nodes.push(
      settleCEETournamentNode(
        {
          id: `${prefix}-r${round}-${index}`,
          lane: "swiss",
          round,
          index,
          slots: [{ entrantId: entry.id, source: null }],
          up: 0,
          down: 0,
          bestOf: 1,
          record: [entry.wins, entry.losses],
        },
        fixtures
      )
    );
    return entry;
  };

  /** 排出一轮并计入已有赛果；整轮打完返回真。 */
  const play = (active: readonly Entry[], round: number): boolean => {
    const bye = giveBye(active, round, Math.floor(active.length / format.size));
    const pools = poolsOf(
      active.filter((entry) => entry !== bye),
      format.size
    );
    const seated = seat(pools, round);
    const results = pools
      .flatMap((pool) => heatsOf(pool).map((size) => ({ record: pool.record, size })))
      .map(({ record, size }, index) => {
        const heat = seated?.[index];
        const decides = heat?.some((id) => {
          const { wins, losses } = byId.get(id)!;
          return wins === format.wins - 1 || losses === format.losses - 1;
        });
        const node = settleCEETournamentNode(
          {
            id: `${prefix}-r${round}-${index}`,
            lane: "swiss",
            round,
            index,
            slots: Array.from({ length: size }, (_, slot) => ({
              entrantId: heat?.[slot],
              source: null,
            })),
            ...cutCEETournamentHeat(size, format),
            bestOf: !paired ? 1 : decides ? format.deciderBestOf : format.bestOf,
            record,
          },
          fixtures,
          seated === null
        );
        nodes.push(node);
        return { node, heat, result: fixtures.get(node.id)?.result ?? null };
      });
    // 整轮排完再记分：同一轮的胜负不能影响这一轮的配对。
    if (bye) {
      bye.wins += 1;
      bye.hadBye = true;
    }
    for (const { node, heat, result } of results) {
      if (!result) continue;
      tallyCEETournamentNode(node, result, (id) => byId.get(id)!);
      for (const id of heat!)
        byId
          .get(id)!
          .opponents.push(
            ...heat!.filter((other) => other !== id).map((other) => byId.get(other)!)
          );
    }
    return results.every((entry) => entry.result !== null);
  };

  const rounds = format.wins + format.losses - 1;
  let finished = false;
  for (let round = 1; round <= rounds && !finished; round += 1) {
    const active = entries.filter((entry) => !isSettled(entry)).sort(compareEntries);
    if (!play(active, round)) break;
    finished = round === rounds || entries.every(isSettled);
  }

  const ranked = [...entries].sort(compareEntries);
  const { batches, ranges } = finished
    ? {
        batches: rankFinished(ranked, stage.exact),
        ranges: new Map<string, CEETournamentRankRange>(),
      }
    : rankUnfinished(ranked, format, stage.exact);
  return {
    nodes,
    table: ranked.map((entry, index): CEETournamentTableRow => ({
      entrantId: entry.id,
      played: entry.played,
      wins: entry.wins,
      losses: entry.losses,
      points: 0,
      gameWins: entry.gameWins,
      gameLosses: entry.gameLosses,
      strength: strengthOf(entry),
      ranks: finished && stage.exact ? [index + 1, index + 1] : [...spanOf(entry, entries, format)],
      outcome: entry.wins >= format.wins ? "advanced" : isOut(entry) ? "eliminated" : null,
    })),
    batches,
    order: orderCEETournamentBatches(batches),
    ranges,
    drawings,
  };
}
