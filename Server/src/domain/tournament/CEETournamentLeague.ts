// ==================== 赛制：循环积分 ====================
// 一对一两两交手若干遍，混战打若干轮、每轮人人各打一场；按名次得分，累计积分定名次。
// 每一轮碰到谁与赛果无关，按种子排的一开始就能全部列出来。
import {
  splitCEETournamentHeats,
  type CEETournamentFormat,
  type CEETournamentNode,
  type CEETournamentTableRow,
} from "../../shared/CEETournament";
import {
  blankCEETournamentWinLoss,
  ceeTournamentPlacesOf,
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
import {
  createCEETournamentMeetings,
  dealCEETournamentHeats,
  requireCEETournamentDraw,
} from "./CEETournamentHeats";

export interface CEETournamentLeagueStage {
  readonly prefix: string;
  readonly format: Extract<CEETournamentFormat, { kind: "league" }>;
  readonly drawn: boolean;
  /** 按种子排的参赛方；上游没打完为 null，只摆空位。 */
  readonly entrants: readonly string[] | null;
  readonly count: number;
  readonly kin: (left: string, right: string) => boolean;
}
/** 一轮的各场：几方、坐谁；人还不知道、或还没抽签为 null。 */
type Round = ReadonlyArray<{ size: number; members: readonly string[] | null }>;

// ---------- 排轮次 ----------

/** 轮转法：固定第一方，其余逐轮转一位；奇数方补一个空位，碰到空位的那轮轮空。 */
function pairSlots(count: number): Array<Array<[number, number]>> {
  const slots = Array.from({ length: count + (count % 2) }, (_, index) => index);
  return Array.from({ length: slots.length - 1 }, () => {
    const pairs = slots
      .slice(0, slots.length / 2)
      .map((slot, index): [number, number] => [slot, slots[slots.length - 1 - index]!])
      .filter(([left, right]) => left < count && right < count);
    slots.splice(1, 0, slots.pop()!);
    return pairs;
  });
}

/** 一对一总要和每个人都交手，抽签抽的是签位：谁先碰谁由签位决定。 */
function pairRounds(
  { prefix, format, count, entrants, drawn }: CEETournamentLeagueStage,
  draws: CEETournamentDraws,
  drawings: CEETournamentDrawing[]
): Round[] {
  let order = entrants;
  if (drawn && entrants) {
    const pools = [{ members: entrants, heats: [count] }];
    const groups = draws.get(`${prefix}-g1`);
    if (!groups) drawings.push({ round: "g1", pools, tiered: false, clash: () => 0 });
    order = groups ? requireCEETournamentDraw(`${prefix}-g1`, groups, pools)[0]! : null;
  }
  return Array.from({ length: format.legs }, (_, leg) =>
    pairSlots(count).map((pairs) =>
      // 再次交手时左右对调。
      pairs.map(([left, right]) => ({
        size: 2,
        members:
          order && (leg % 2 === 0 ? [order[left]!, order[right]!] : [order[right]!, order[left]!]),
      }))
    )
  ).flat();
}

/** 混战每轮重新分场，尽量不重复碰面。抽签的要按轮次先后抽，后一轮要避开前面碰过的。 */
function heatRounds(
  { prefix, format, count, entrants, drawn, kin }: CEETournamentLeagueStage,
  draws: CEETournamentDraws,
  drawings: CEETournamentDrawing[]
): Round[] {
  const heats = splitCEETournamentHeats(count, format.size);
  const meetings = createCEETournamentMeetings();
  const seat = (index: number): readonly (readonly string[])[] | null => {
    if (!entrants || drawings.length > 0) return null;
    if (heats.length === 1) return [entrants];
    const clash = (left: string, right: string) =>
      meetings.count(left, right) + Number(index === 0 && kin(left, right));
    if (!drawn) return dealCEETournamentHeats(entrants, heats, clash);
    const round = `g${index + 1}`;
    const pools = [{ members: entrants, heats }];
    const groups = draws.get(`${prefix}-${round}`);
    if (groups) return requireCEETournamentDraw(`${prefix}-${round}`, groups, pools);
    drawings.push({ round, pools, tiered: false, clash });
    return null;
  };
  return Array.from({ length: format.legs }, (_, index) => {
    const seated = seat(index);
    seated?.forEach(meetings.add);
    return heats.map((size, heat) => ({ size, members: seated?.[heat] ?? null }));
  });
}

// ---------- 积分榜 ----------

interface Row extends CEETournamentWinLoss {
  readonly entrantId: string;
  points: number;
  /** 各名次各拿过几次。 */
  readonly finishes: number[];
}

/**
 * 先看积分，再看拿第一的次数。一对一接着看并列者之间的交手、小局净胜与小局胜场，
 * 混战接着看拿第二、第三……的次数，没坐满、只有两方的那一场不另算；都一样时按种子。
 * 传入的行已按种子排好。
 */
function rankRows(
  rows: readonly Row[],
  nodes: readonly CEETournamentNode[],
  fixtures: CEETournamentFixtures,
  paired: boolean
) {
  const keyOf = (row: Row) => `${row.points}:${row.wins}:${row.losses}`;
  const direct = new Map(rows.map((row) => [row.entrantId, 0]));
  const groupOf = new Map(rows.map((row) => [row.entrantId, keyOf(row)]));
  for (const node of nodes) {
    const winner = fixtures.get(node.id)?.result?.ranking[0]?.[0];
    if (!paired || winner === undefined) continue;
    const [left, right] = node.slots.map((slot) => groupOf.get(slot.entrantId!));
    if (left === right) direct.set(winner, direct.get(winner)! + 1);
  }
  const duel = (left: Row, right: Row) =>
    direct.get(right.entrantId)! - direct.get(left.entrantId)! ||
    right.gameWins - right.gameLosses - (left.gameWins - left.gameLosses) ||
    right.gameWins - left.gameWins;
  const countback = (left: Row, right: Row) => {
    const place = left.finishes.findIndex((count, index) => count !== right.finishes[index]);
    return place === -1 ? 0 : right.finishes[place]! - left.finishes[place]!;
  };
  return [...rows].sort(
    (left, right) =>
      right.points - left.points ||
      right.wins - left.wins ||
      left.losses - right.losses ||
      (paired ? duel : countback)(left, right)
  );
}

/** 剩下的全拿第一或全垫底，最好与最差各排第几；同分算不准先后，按最宽的算。 */
function rangesOf(rows: readonly Row[], total: number, points: readonly number[]) {
  const spans = rows.map((row) => ({
    id: row.entrantId,
    low: row.points + (total - row.played) * points.at(-1)!,
    high: row.points + (total - row.played) * points[0]!,
  }));
  return new Map(
    spans.map(({ id, low, high }): [string, CEETournamentRankRange] => [
      id,
      [
        1 + spans.filter((other) => other.low > high).length,
        spans.length - spans.filter((other) => other.high < low).length,
      ],
    ])
  );
}

export function runCEETournamentLeague(
  stage: CEETournamentLeagueStage,
  fixtures: CEETournamentFixtures,
  draws: CEETournamentDraws
): CEETournamentStageRun {
  const { prefix, format, count, entrants } = stage;
  const paired = format.size === 2;
  const drawings: CEETournamentDrawing[] = [];
  const rounds = (paired ? pairRounds : heatRounds)(stage, draws, drawings);
  const nodes = rounds.flatMap((heats, roundIndex) =>
    heats.map(({ size, members }, index) =>
      settleCEETournamentNode(
        {
          id: `${prefix}-g${roundIndex + 1}-${index}`,
          lane: "league",
          round: roundIndex + 1,
          index,
          slots: Array.from({ length: size }, (_, slot) => ({
            entrantId: members?.[slot],
            source: null,
          })),
          up: paired ? 1 : 0,
          down: paired ? 1 : 0,
          bestOf: paired ? format.bestOf : 1,
          record: null,
        },
        fixtures,
        entrants !== null
      )
    )
  );
  const rows = (entrants ?? []).map((entrantId): Row => ({
    ...blankCEETournamentWinLoss(),
    entrantId,
    points: 0,
    finishes: Array.from({ length: format.size }, () => 0),
  }));
  const byId = new Map(rows.map((row) => [row.entrantId, row]));
  for (const node of nodes) {
    const result = fixtures.get(node.id)?.result;
    if (!result) continue;
    tallyCEETournamentNode(node, result, (id) => byId.get(id)!);
    // 并列的都拿较高名次的分。
    for (const [entrantId, place] of ceeTournamentPlacesOf(result)) {
      const row = byId.get(entrantId)!;
      row.points += format.points[place - 1]!;
      row.finishes[place - 1]! += 1;
    }
  }
  const ranked = rankRows(rows, nodes, fixtures, paired);
  const finished = entrants !== null && nodes.every((node) => node.status === "done");
  const total = paired ? (count - 1) * format.legs : format.legs;
  const ranges = rangesOf(rows, total, format.points);
  const placed = new Map(
    finished
      ? ranked.map((row, index) => [index + 1, row.entrantId])
      : [...ranges].flatMap(([id, [from, to]]) => (from === to ? [[from, id] as const] : []))
  );
  const batches = Array.from({ length: count }, (_, index): CEETournamentBatch => {
    const entrantId = placed.get(index + 1);
    return { size: 1, entrants: entrantId === undefined ? [] : [entrantId] };
  });
  return {
    nodes,
    table: ranked.map(({ finishes: _, ...row }, index): CEETournamentTableRow => ({
      ...row,
      strength: 0,
      ranks: finished ? [index + 1, index + 1] : [...ranges.get(row.entrantId)!],
      outcome: null,
    })),
    batches,
    order: orderCEETournamentBatches(batches),
    ranges,
    drawings,
  };
}
