import type { CEETournamentNode, CEETournamentStageView } from "@bakagame/shared";
import { heatNote, roundTitle } from "./Labels";

// ==================== 按轮铺开的赛程 ====================
// 瑞士轮、循环赛、混战与抽签的淘汰赛：下一轮谁对谁要等这一轮打完才知道，画不成树，所以一轮一列。

/** 轮空的不画成对局，写在这一格的末尾。 */
const splitByes = (nodes: readonly CEETournamentNode[]) => ({
  nodes: nodes.filter(({ status }) => status !== "bye" && status !== "skipped"),
  byes: nodes.flatMap(({ status, slots }) =>
    status === "bye" ? slots.flatMap(({ entrantId }) => entrantId ?? []) : []
  ),
});

// ---------- 瑞士轮 ----------

export interface SwissPool {
  /** 开打前的胜负数。 */
  record: [number, number];
  nodes: CEETournamentNode[];
  byes: string[];
  /** 还没排出来时预计几场；算不准为 null。 */
  planned: number | null;
}
export interface SwissExit {
  record: [number, number];
  outcome: "advanced" | "eliminated";
  entrantIds: string[];
}
/** 一列：这一轮的各个战绩格，上下夹着上一轮打完就晋级与淘汰的。 */
export interface SwissColumn {
  round: number;
  pools: SwissPool[];
  advanced: SwissExit | null;
  eliminated: SwissExit | null;
}

const recordKey = ([wins, losses]: [number, number]) => `${wins}:${losses}`;

export function swissColumns(stage: CEETournamentStageView): SwissColumn[] {
  if (stage.format.kind !== "swiss") return [];
  const { wins, losses } = stage.format;
  const exitOf = (
    record: [number, number],
    outcome: SwissExit["outcome"],
    round: number
  ): SwissExit | null =>
    // 最快打满的那一轮之后才会有人走；胜负加起来是打过的轮数（混战里名次居中的那轮两边都不加）。
    record[0] + record[1] === round && record[0] >= 0 && record[1] >= 0
      ? {
          record,
          outcome,
          entrantIds: stage.table
            .filter((row) => row.wins === record[0] && row.losses === record[1])
            .filter((row) => row.outcome === outcome)
            .map((row) => row.entrantId),
        }
      : null;
  return Array.from({ length: wins + losses }, (_, index) => {
    const round = index + 1;
    const pools = new Map<string, SwissPool>();
    for (const { round: at, record, matches } of stage.buckets)
      if (at === round)
        pools.set(recordKey(record), { record, nodes: [], byes: [], planned: matches });
    const drawn = stage.nodes.filter((node) => node.round === round);
    for (const node of drawn) {
      const key = recordKey(node.record!);
      if (!pools.has(key))
        pools.set(key, { record: node.record!, nodes: [], byes: [], planned: 0 });
    }
    return {
      round,
      // 这一轮排出来之后，预计有、实际没有的格子（人数除不尽时并走了）不再留着。
      pools: [...pools.values()]
        .map((pool) => ({
          ...pool,
          ...splitByes(drawn.filter((node) => recordKey(node.record!) === recordKey(pool.record))),
        }))
        .filter(({ nodes, byes }) => !drawn.length || nodes.length || byes.length),
      advanced: exitOf([wins, index - wins], "advanced", index),
      eliminated: exitOf([index - losses, losses], "eliminated", index),
    };
  });
}

// ---------- 混战与抽签的淘汰赛 ----------

export interface RoundColumn {
  key: string;
  title: string;
  /** 几局定胜负，或前几名晋级。 */
  note: string;
  nodes: CEETournamentNode[];
  byes: string[];
}
export interface RoundRegion {
  /** 双败才分胜者组与败者组。 */
  title: string | null;
  columns: RoundColumn[];
}

/** 一轮一列；双败的败者组另起一行，决赛与季军赛接在胜者组后面。 */
export function eliminationRegions(
  stage: Pick<CEETournamentStageView, "format" | "nodes">
): RoundRegion[] {
  const double = stage.format.kind === "double";
  const columnsOf = (lanes: readonly CEETournamentNode["lane"][], prefix: string) =>
    lanes.flatMap((lane) => {
      const members = stage.nodes.filter((node) => node.lane === lane);
      return [...new Set(members.map(({ round }) => round))].map((round): RoundColumn => {
        const title = roundTitle({ lane, round }, stage);
        const nodes = members.filter((node) => node.round === round);
        return {
          key: `${lane}${round}`,
          title: title.startsWith(prefix) ? title.slice(prefix.length) : title,
          note: heatNote(nodes.find(({ slots }) => slots.length > 1)),
          ...splitByes(nodes),
        };
      });
    });
  return [
    { title: double ? "胜者组" : null, columns: columnsOf(["upper", "final", "third"], "胜者组") },
    { title: "败者组", columns: columnsOf(["lower"], "败者组") },
  ].filter(({ columns }) => columns.length > 0);
}

// ---------- 循环赛 ----------

export interface LeagueRound {
  round: number;
  nodes: CEETournamentNode[];
  byes: string[];
}
export const leagueRounds = ({ nodes }: Pick<CEETournamentStageView, "nodes">): LeagueRound[] =>
  [...new Set(nodes.map(({ round }) => round))]
    .sort((left, right) => left - right)
    .map((round) => ({ round, ...splitByes(nodes.filter((node) => node.round === round)) }));

/** 打开时停在哪一轮：还没打完的第一轮；全打完了从头看。 */
export const currentRound = (rounds: readonly LeagueRound[]): number | undefined =>
  rounds.find(({ nodes }) => nodes.some(({ status }) => status !== "done"))?.round;
