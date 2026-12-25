// ==================== 赛制：场次与赛果 ====================
// 各种赛制共用的一层：把已安排的对局对到场次上，读出名次与胜负。
import type {
  CEETournamentMatchResult,
  CEETournamentNode,
  CEETournamentSlot,
  CEETournamentTableRow,
} from "../../shared/CEETournament";

/** 已安排在场次上的对局；赛程只从这里读赛果。 */
export interface CEETournamentFixture {
  readonly nodeId: string;
  readonly matchId: string;
  readonly entrantIds: readonly string[];
  readonly result: CEETournamentMatchResult | null;
}
export type CEETournamentFixtures = ReadonlyMap<string, CEETournamentFixture>;
/** 已经全部揭晓的抽签与手动排好的对阵：键是「阶段-轮次」，值是各场（或各组）的参赛方。 */
export type CEETournamentDraws = Pick<ReadonlyMap<string, readonly (readonly string[])[]>, "get">;

/**
 * 已安排的对局或抽好的签与赛程对不上：前面的赛果、种子或赛制被改过。
 * 由上层决定是拒绝命令，还是判为数据损坏。
 */
export class CEETournamentScheduleConflict extends Error {
  constructor(readonly at: { matchId: string } | { draw: string }) {
    super(`赛程对不上：${JSON.stringify(at)}`);
  }
}

/** 名次从高到低的一批并列：`size` 是最终几方，`entrants` 是现在已经确定落在这里的，按强弱排。 */
export interface CEETournamentBatch {
  readonly size: number;
  readonly entrants: readonly string[];
  /** 这一批最后怎么并列还没定：瑞士轮按战绩并列的，要打完才知道。 */
  readonly loose?: true;
}
export type CEETournamentRankRange = readonly [from: number, to: number];
/** 要抽签或手动排的一轮：各池的人分别坐进各自的几场里。人齐了才有。 */
export interface CEETournamentDrawing {
  readonly round: string;
  /** 已经定下的分场；还等着抽或排的为 null。 */
  readonly groups: readonly (readonly string[])[] | null;
  readonly pools: ReadonlyArray<{ members: readonly string[]; heats: readonly number[] }>;
  /** 分组抽签：按种子分档，同一档的分到不同的组。 */
  readonly tiered: boolean;
  /** 两方最好别碰上的程度：交过几次手，首轮则看是不是同一个上游阶段来的。 */
  readonly clash: (left: string, right: string) => number;
}

/** 一个阶段推导出来的全部内容。 */
export interface CEETournamentStageRun {
  readonly nodes: CEETournamentNode[];
  readonly table: CEETournamentTableRow[];
  /** 名次分批，人数加起来就是本阶段几方。 */
  readonly batches: readonly CEETournamentBatch[];
  /** 严格的先后，下游按它取人；还没定下的为 undefined。 */
  readonly order: readonly (string | undefined)[];
  /** 名次还没定的各方可能落在第几到第几名；没列出的可能是任何一名。 */
  readonly ranges: ReadonlyMap<string, CEETournamentRankRange>;
  /** 人已经齐了的轮次，定没定下都在内。 */
  readonly drawings: readonly CEETournamentDrawing[];
}

// ---------- 场次 ----------

type NodeDraft = Omit<CEETournamentNode, "slots" | "status" | "matchId"> & {
  readonly slots: ReadonlyArray<{
    entrantId: string | undefined;
    source: CEETournamentSlot["source"];
  }>;
};

/** 按已安排的对局定下场次此刻的状态。只有一方即轮空；人没齐时不该有对局。 */
export function settleCEETournamentNode(
  draft: NodeDraft,
  fixtures: CEETournamentFixtures,
  undrawn = false
): CEETournamentNode {
  const fixture = fixtures.get(draft.id);
  const node = {
    ...draft,
    slots: draft.slots.map(({ entrantId, source }) => ({ entrantId: entrantId ?? null, source })),
    matchId: fixture?.matchId ?? null,
  };
  const known = node.slots.every((slot) => slot.entrantId !== null);
  if (node.slots.length === 1 || !known) {
    if (fixture) throw new CEETournamentScheduleConflict({ matchId: fixture.matchId });
    return { ...node, status: node.slots.length === 1 ? "bye" : undrawn ? "undrawn" : "pending" };
  }
  if (!fixture) return { ...node, status: "ready" };
  if (node.slots.map((slot) => slot.entrantId).join() !== fixture.entrantIds.join())
    throw new CEETournamentScheduleConflict({ matchId: fixture.matchId });
  return { ...node, status: fixture.result ? "done" : "scheduled" };
}

/** 从高到低分批的名次换成每一方的名次，从 1 起；并列的取这一批里最靠前的名次。 */
export function ceeTournamentPlacesOf({
  ranking,
}: Pick<CEETournamentMatchResult, "ranking">): Map<string, number> {
  const places = new Map<string, number>();
  for (const group of ranking) {
    const place = places.size + 1;
    for (const entrantId of group) places.set(entrantId, place);
  }
  return places;
}

/** 并列的几方压住了哪条名次线；各条线上都分出先后的为 undefined。 */
export function tiedCEETournamentCut(
  ranking: readonly (readonly string[])[],
  cuts: readonly number[]
): number | undefined {
  let taken = 0;
  for (const batch of ranking) {
    const above = taken;
    taken += batch.length;
    const tied = cuts.find((line) => line > above && line < taken);
    if (tied !== undefined) return tied;
  }
  return undefined;
}

// ---------- 战绩 ----------

export type CEETournamentWinLoss = Pick<
  CEETournamentTableRow,
  "played" | "wins" | "losses" | "gameWins" | "gameLosses"
>;
export const blankCEETournamentWinLoss = (): CEETournamentWinLoss => ({
  played: 0,
  wins: 0,
  losses: 0,
  gameWins: 0,
  gameLosses: 0,
});

/** 把一场的赛果记到各方名下。循环积分的混战不分胜负，只数拿了几次第一。 */
export function tallyCEETournamentNode(
  node: CEETournamentNode,
  result: CEETournamentMatchResult,
  tallyOf: (entrantId: string) => CEETournamentWinLoss
): void {
  const count = node.slots.length;
  const places = ceeTournamentPlacesOf(result);
  const total = result.wins.reduce((sum, wins) => sum + wins, 0);
  node.slots.forEach(({ entrantId }, index) => {
    const tally = tallyOf(entrantId!);
    const place = places.get(entrantId!)!;
    tally.played += 1;
    if (place <= Math.max(1, node.up)) tally.wins += 1;
    else if (place > count - node.down) tally.losses += 1;
    // 小局只在一对一里有意义：对方赢下的就是自己输掉的。
    if (count !== 2) return;
    const won = result.wins[index] ?? 0;
    tally.gameWins += won;
    tally.gameLosses += total - won;
  });
}

/** 把名次分批换成严格的先后：同一批里照原来的次序，人没到齐的一批先空着。 */
export const orderCEETournamentBatches = (
  batches: readonly CEETournamentBatch[]
): (string | undefined)[] =>
  batches.flatMap(({ size, entrants }): (string | undefined)[] =>
    entrants.length === size ? [...entrants] : Array.from({ length: size }, () => undefined)
  );
