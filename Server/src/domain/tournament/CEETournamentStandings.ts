// ==================== 赛制：成绩排名 ====================
// 把整张赛制图收成总名次：没有下游接走的名次才是最终名次，走得越远的排得越前，
// 同一层里同等地位的阶段（A 组与 B 组）同名次并列。名次还没定的给出可能的区间。
import type { CEETournamentBoard, CEETournamentStanding } from "../../shared/CEETournament";
import {
  blankCEETournamentWinLoss,
  tallyCEETournamentNode,
  type CEETournamentFixtures,
  type CEETournamentRankRange,
  type CEETournamentWinLoss,
} from "./CEETournamentFixtures";
import type { CEETournamentStageState } from "./CEETournamentSchedule";

/** 阶段的名次去向：键是「阶段 名次」，值是接走它的阶段。 */
type Links = ReadonlyMap<string, string>;
const linkKey = (stageId: string, rank: number) => `${stageId} ${rank}`;

/** 同一个名次被几个阶段接走时只算第一个；其余的不算同一条赛程，各自另排一张榜。 */
function linksOf(states: readonly CEETournamentStageState[]): Links {
  const links = new Map<string, string>();
  for (const { stage } of states)
    for (const entry of stage.entries)
      if (entry.kind === "ranks")
        for (const rank of entry.ranks) {
          const key = linkKey(entry.stageId, rank);
          if (!links.has(key)) links.set(key, stage.id);
        }
  return links;
}

/** 互相连着的阶段归为一条赛程。 */
function tracksOf(states: readonly CEETournamentStageState[], links: Links) {
  const parent = new Map(states.map(({ stage }) => [stage.id, stage.id]));
  const rootOf = (stageId: string): string => {
    const up = parent.get(stageId)!;
    return up === stageId ? stageId : rootOf(up);
  };
  for (const [key, downstream] of links) {
    const upstream = key.split(" ")[0]!;
    if (parent.has(upstream)) parent.set(rootOf(downstream), rootOf(upstream));
  }
  const tracks = new Map<string, CEETournamentStageState[]>();
  for (const state of states) {
    const root = rootOf(state.stage.id);
    tracks.set(root, [...(tracks.get(root) ?? []), state]);
  }
  return [...tracks.values()];
}

/**
 * 同一层里的先后：接走上游较好名次的在前（决赛排在季军赛前面）；
 * 从分组来的各组地位相同，直接排种子的也相同。
 */
function gradeOf({ stage }: CEETournamentStageState, splits: ReadonlySet<string>): number {
  const ranks = stage.entries.flatMap((entry) =>
    entry.kind === "ranks" && !splits.has(entry.stageId) ? entry.ranks : []
  );
  return ranks.length > 0 ? Math.min(...ranks) : 0;
}

const union = (ranges: readonly CEETournamentRankRange[]): CEETournamentRankRange => [
  Math.min(...ranges.map(([from]) => from)),
  Math.max(...ranges.map(([, to]) => to)),
];
const ranksIn = ([from, to]: CEETournamentRankRange) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** 各阶段每个名次对应总榜的第几名。 */
function createPositions(track: readonly CEETournamentStageState[], links: Links) {
  const splits = new Set(
    track.flatMap(({ stage }) => (stage.format.kind === "split" ? [stage.id] : []))
  );
  const batchesOf = ({ run }: CEETournamentStageState) => {
    let taken = 0;
    return run.batches.map((batch) => {
      taken += batch.size;
      return { ...batch, range: [taken - batch.size + 1, taken] as CEETournamentRankRange };
    });
  };
  const items = track.flatMap((state) =>
    batchesOf(state).flatMap(({ range, loose = false }) =>
      ranksIn(range)
        .filter((rank) => !links.has(linkKey(state.stage.id, rank)))
        .map((rank) => ({
          key: linkKey(state.stage.id, rank),
          tier: [-state.layer, gradeOf(state, splits)] as const,
          /** 同一档里按它排先后，相同即并列；怎么并列还没定的先各占一位。 */
          rank: loose ? rank : range[0],
          /** 最后可能并到哪一段里。 */
          span: range,
          loose,
        }))
    )
  );
  const tiers = new Map<string, typeof items>();
  for (const item of items) {
    const tier = item.tier.join();
    tiers.set(tier, [...(tiers.get(tier) ?? []), item]);
  }
  const positions = new Map<string, { range: CEETournamentRankRange; firm: boolean }>();
  let taken = 0;
  const sorted = [...tiers.values()].sort(
    ([left], [right]) => left!.tier[0] - right!.tier[0] || left!.tier[1] - right!.tier[1]
  );
  for (const tier of sorted) {
    for (const { key, rank, loose } of tier) {
      const above = tier.filter((other) => other.rank < rank).length;
      const within = tier.filter((other) => (other.loose ? other.span[0] : other.rank) <= rank);
      positions.set(key, {
        range: [taken + above + 1, taken + within.length],
        // 同等地位的阶段里还有并不并列没定下的，这一档几方并列就还会变。
        firm: !loose && !within.some((other) => other.loose && rank <= other.span[1]),
      });
    }
    taken += tier.length;
  }
  const sizes = new Map(track.map(({ stage, seats }) => [stage.id, seats.length]));
  const reached = new Map<string, CEETournamentRankRange>();
  /** 名次有下游接走的，要看在下游里最好最差能到哪。 */
  const spanOf = (stageId: string, rank: number): CEETournamentRankRange => {
    const final = positions.get(linkKey(stageId, rank));
    return final ? final.range : reachOf(links.get(linkKey(stageId, rank))!);
  };
  const reachOf = (stageId: string): CEETournamentRankRange => {
    const cached = reached.get(stageId);
    if (cached) return cached;
    const reach = union(ranksIn([1, sizes.get(stageId)!]).map((rank) => spanOf(stageId, rank)));
    reached.set(stageId, reach);
    return reach;
  };
  /** 参赛方在一个阶段里的位置，换算成总榜的区间。 */
  return (state: CEETournamentStageState, entrantId: string) => {
    const { stage, run } = state;
    const placed = batchesOf(state).find((batch) => batch.entrants.includes(entrantId));
    let ranks = ranksIn(placed?.range ?? run.ranges.get(entrantId) ?? [1, state.seats.length]);
    // 并列的一批里有名次要送往下游时，先后就要排死。
    const strict = run.order.indexOf(entrantId) + 1;
    if (strict > 0 && ranks.some((rank) => links.has(linkKey(stage.id, rank)))) ranks = [strict];
    const [from, to] = union(ranks.map((rank) => spanOf(stage.id, rank)));
    const settled =
      placed !== undefined && ranks.every((rank) => positions.get(linkKey(stage.id, rank))?.firm);
    return { from, to, settled };
  };
}

/** 各方在整条赛程里的胜负。 */
function recordsOf(track: readonly CEETournamentStageState[], fixtures: CEETournamentFixtures) {
  const records = new Map<string, CEETournamentWinLoss>();
  const recordOf = (entrantId: string) => {
    const found = records.get(entrantId) ?? blankCEETournamentWinLoss();
    records.set(entrantId, found);
    return found;
  };
  for (const node of track.flatMap(({ run }) => run.nodes)) {
    const result = fixtures.get(node.id)?.result;
    if (result) tallyCEETournamentNode(node, result, recordOf);
  }
  return recordOf;
}

/** 好几条赛程各叫什么：按队伍与个人分得开就这样叫，分不开的写它最后一个阶段的名字。 */
function titleOf(
  track: readonly CEETournamentStageState[],
  tracks: readonly (readonly CEETournamentStageState[])[]
): string | null {
  if (tracks.length === 1) return null;
  const { unit } = track[0]!.stage;
  if (tracks.filter(([first]) => first!.stage.unit === unit).length === 1)
    return unit === "team" ? "团队赛" : "个人赛";
  const last = Math.max(...track.map(({ layer }) => layer));
  return track
    .filter(({ layer }) => layer === last)
    .map(({ stage }) => stage.name)
    .join("、");
}

export function rankCEETournament(
  states: readonly CEETournamentStageState[],
  fixtures: CEETournamentFixtures
): CEETournamentBoard[] {
  const links = linksOf(states);
  return tracksOf(states, links).map((track, _, tracks) => {
    const positionOf = createPositions(track, links);
    const recordOf = recordsOf(track, fixtures);
    /** 每一方走到的最后一个阶段。 */
    const reached = new Map<string, CEETournamentStageState>();
    for (const state of track)
      for (const { entrantId } of state.seats)
        if (entrantId !== null && (reached.get(entrantId)?.layer ?? -1) < state.layer)
          reached.set(entrantId, state);
    const rows = [...reached].map(([entrantId, state]) => {
      const { wins, losses, gameWins, gameLosses } = recordOf(entrantId);
      const { run, seats } = state;
      const listed = run.table.findIndex((row) => row.entrantId === entrantId);
      const standing: CEETournamentStanding = {
        entrantId,
        ...positionOf(state, entrantId),
        stageId: state.stage.id,
        wins,
        losses,
        gameWins,
        gameLosses,
      };
      const seat = seats.findIndex((entry) => entry.entrantId === entrantId);
      return { standing, listed, seat };
    });
    // 同一段名次里，有积分榜的照榜上的次序，淘汰赛看战绩，最后看种子。
    rows.sort(
      (left, right) =>
        left.standing.from - right.standing.from ||
        left.standing.to - right.standing.to ||
        (left.standing.stageId === right.standing.stageId ? left.listed - right.listed : 0) ||
        left.standing.losses - right.standing.losses ||
        right.standing.wins - left.standing.wins ||
        left.seat - right.seat
    );
    return {
      title: titleOf(track, tracks),
      stageIds: track.map(({ stage }) => stage.id),
      unit: track[0]!.stage.unit,
      rows: rows.map((row) => row.standing),
    };
  });
}
