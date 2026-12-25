import type {
  CEETournamentNode,
  CEETournamentSlot,
  CEETournamentStageView,
} from "@bakagame/shared";
import { heatNote, roundTitle } from "./Labels";

// ==================== 淘汰树的排布 ====================
// 只用在谁对谁一开始就定下来的淘汰赛：对阵能整张画出来。单位是「格」，一格放一张对局卡。
// 从最后一轮往前递归：没有前一场的依次占一格，后一轮落在它前面两场的正中，因此同一列从不重叠。

/** 画进树里的一场：在哪一区第几轮，各方从哪一场的第几名来。 */
export interface BracketNode {
  id: string;
  lane: CEETournamentNode["lane"];
  /** 从 1 起。 */
  round: number;
  slots: ReadonlyArray<Pick<CEETournamentSlot, "source">>;
}
export interface BracketCell<Node extends BracketNode> {
  node: Node;
  column: number;
  /** 中心所在的格，从 0.5 起。 */
  row: number;
}
/** 胜者往后走的一条连线；掉进败者组的不画，写在卡片上。 */
export interface BracketLink<Node extends BracketNode> {
  from: BracketCell<Node>;
  to: BracketCell<Node>;
}
interface BracketRegion {
  /** 双败才分胜者组与败者组。 */
  title: string | null;
  top: number;
  /** 这一区各列的轮次名，与这一轮打几局。 */
  rounds: Array<{ column: number; title: string; note: string }>;
}
export interface BracketLayout<Node extends BracketNode> {
  /** 按列、再按行排好。 */
  cells: BracketCell<Node>[];
  links: BracketLink<Node>[];
  regions: BracketRegion[];
  columns: number;
  rows: number;
}
/** 一轮叫什么、列头右边写什么；分区名已经写在上面，轮次名里不再重复。 */
type Heading<Node> = (node: Node) => { title: string; note: string };

/** 两区之间留给「败者组」标题与轮次名的空档。 */
const REGION_GAP = 0.9;
/** 季军赛离决赛多远：不压到决赛卡片，也不另占一列。 */
const THIRD_OFFSET = 1.3;

/** 从哪几场的第几名来。 */
const sourcesOf = (node: BracketNode) =>
  node.slots.flatMap(({ source }) => (source && "node" in source ? [source] : []));

export function layoutBracket<Node extends BracketNode>(
  nodes: readonly Node[],
  headingOf: Heading<Node>
): BracketLayout<Node> {
  const cells = new Map<string, BracketCell<Node>>();
  const regions: BracketRegion[] = [];
  let cursor = 0;

  /** 同一组里的前两场：掉下来的败者来自别的组，不算。 */
  const feedersOf = (node: Node) =>
    sourcesOf(node).flatMap((source) =>
      source.rank === 1
        ? nodes.filter((other) => other.id === source.node && other.lane === node.lane)
        : []
    );
  const place = (node: Node): number => {
    const rows = feedersOf(node).map(place);
    const row = rows.length
      ? rows.reduce((sum, value) => sum + value, 0) / rows.length
      : cursor + 0.5;
    if (!rows.length) cursor += 1;
    cells.set(node.id, { node, column: node.round - 1, row });
    return row;
  };
  const placeLane = (lane: "upper" | "lower", title: string | null) => {
    const members = nodes.filter((node) => node.lane === lane);
    if (!members.length) return;
    const top = cursor;
    // 没有同组后续的就是一棵子树的根：打到八强为止的阶段会有八棵。
    const feeding = new Set(members.flatMap(feedersOf).map((node) => node.id));
    // 前几轮全是轮空时左边会空出整列，把余下的轮次往左靠齐。
    const first = Math.min(...members.map((node) => node.round));
    for (const node of members) if (!feeding.has(node.id)) place(node);
    for (const node of members) cells.get(node.id)!.column = node.round - first;
    const rounds = [...new Map(members.map((node) => [node.round, node])).values()]
      .sort((left, right) => left.round - right.round)
      .map((node) => ({ column: node.round - first, ...headingOf(node) }));
    regions.push({ title, top, rounds });
  };

  const double = nodes.some(({ lane }) => lane === "lower");
  placeLane("upper", double ? "胜者组" : null);
  if (double) {
    cursor += REGION_GAP;
    placeLane("lower", "败者组");
  }

  const lastColumn = Math.max(-1, ...[...cells.values()].map((cell) => cell.column));
  // 总决赛夹在两区之间；重置决赛再往右一列、同一高度。只剩总决赛时自成一区。
  const finals = nodes.filter(({ lane }) => lane === "final");
  if (finals.length && !regions.length) {
    regions.push({ title: null, top: 0, rounds: [] });
    cursor = 1;
  }
  const firstFinal = Math.min(...finals.map(({ round }) => round));
  let finalRow = 0.5;
  for (const node of finals) {
    const rows = sourcesOf(node).flatMap((source) => cells.get(source.node)?.row ?? []);
    if (node.round === firstFinal && rows.length)
      finalRow = rows.reduce((sum, row) => sum + row, 0) / rows.length;
    const column = lastColumn + 1 + node.round - firstFinal;
    cells.set(node.id, { node, column, row: finalRow });
    regions[0]?.rounds.push({ column, ...headingOf(node) });
  }
  const third = nodes.find(({ lane }) => lane === "third");
  if (third) {
    const final = [...cells.values()].find((cell) => cell.column === lastColumn)!;
    const row = final.row + THIRD_OFFSET;
    cells.set(third.id, { node: third, column: lastColumn, row });
    cursor = Math.max(cursor, row + 0.5);
  }

  const placed = [...cells.values()].sort(
    (left, right) => left.column - right.column || left.row - right.row
  );
  return {
    cells: placed,
    links: placed.flatMap((to) =>
      sourcesOf(to.node).flatMap((source) => {
        const from = source.rank === 1 ? cells.get(source.node) : undefined;
        return from ? [{ from, to }] : [];
      })
    ),
    regions,
    columns: Math.max(-1, ...placed.map((cell) => cell.column)) + 1,
    rows: cursor,
  };
}

/** 轮次名去掉开头的分区名。 */
export const withoutRegion = (title: string) => title.replace(/^[胜败]者组/, "");

/**
 * 一个阶段的淘汰树。轮空与不需要打的场次不画：那一方直接出现在下一轮。
 * `from` 给了就只画那一列起的，余下的重新排紧。
 */
export function stageBracket(
  stage: CEETournamentStageView,
  from = 0
): BracketLayout<CEETournamentNode> {
  const layout = (nodes: readonly CEETournamentNode[]) =>
    layoutBracket(nodes, (node) => ({
      title: withoutRegion(roundTitle(node, stage)),
      note: heatNote(node),
    }));
  const whole = layout(
    stage.nodes.filter(({ status }) => status !== "bye" && status !== "skipped")
  );
  if (!from) return whole;
  return layout(whole.cells.filter(({ column }) => column >= from).map(({ node }) => node));
}
