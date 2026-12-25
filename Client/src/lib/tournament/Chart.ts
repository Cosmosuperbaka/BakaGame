import type { CEETournamentStage } from "@bakagame/shared";

// ==================== 赛制图的排布 ====================
// 纯计算，长度单位由调用方定。同级的阶段竖着排在同一列，连线从左往右；互不相连的几条赛程上下分开。
// 主页、对阵图与编辑器共用一份排法，编辑时看到的就是玩家看到的。

export type ChartStage = Pick<CEETournamentStage, "id" | "entries">;
export interface ChartMetrics {
  cardWidth: number;
  /** 这个阶段的卡片多高：旁边挂着表演赛的更高。 */
  heightOf: (stageId: string) => number;
  columnGap: number;
  /** 连线从卡片出来先走的一段平路，标签写在它上面，上扬的线也压不到字。 */
  lead: number;
  rowGap: number;
  /** 跨过一列的连线在那一列占的一条道，免得从别的卡片上压过去。 */
  laneHeight: number;
  /** 同一张卡片上相邻两个接口的距离：放得下一行标签。 */
  portGap: number;
}
export interface ChartCard {
  stageId: string;
  column: number;
  x: number;
  y: number;
  height: number;
}
export interface ChartLink {
  /** 同一对阶段之间可以有两条来源。 */
  key: string;
  from: string;
  to: string;
  ranks: readonly number[];
  path: string;
  /** 「前 2 名」写在线从来源卡片出来的地方。 */
  label: { x: number; y: number };
}
export interface ChartLayout {
  width: number;
  height: number;
  cards: ChartCard[];
  links: ChartLink[];
}

interface Block {
  key: string;
  column: number;
  height: number;
  /** 上一列里接着它的几块。 */
  above: string[];
  y: number;
}
const middle = ({ y, height }: Pick<Block, "y" | "height">) => y + height / 2;
const average = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0) / values.length;

/** 一列里的几块：各自尽量对着来源，挤在一起时依次让开，最后整列挪回到来源的正中。 */
function placeColumn(blocks: Block[], placed: ReadonlyMap<string, Block>, rowGap: number): void {
  const wanted = new Map(
    blocks.map((block) => {
      const sources = block.above.flatMap((key) => placed.get(key) ?? []);
      return [block, sources.length ? average(sources.map(middle)) : null] as const;
    })
  );
  // 没有来源的跟在后面，保持主办方添加的次序。
  blocks.sort((left, right) => (wanted.get(left) ?? Infinity) - (wanted.get(right) ?? Infinity));
  let bottom = -Infinity;
  for (const block of blocks) {
    const center = wanted.get(block);
    const ideal = center === null || center === undefined ? 0 : center - block.height / 2;
    block.y = bottom === -Infinity ? ideal : Math.max(ideal, bottom + rowGap);
    bottom = block.y + block.height;
  }
  const drifts = blocks.flatMap((block) => {
    const center = wanted.get(block);
    return center === null || center === undefined ? [] : [middle(block) - center];
  });
  const drift = drifts.length ? average(drifts) : 0;
  for (const block of blocks) block.y -= drift;
}

/** 互相连着的阶段归成一条赛程，次序按最先添加的那个阶段。 */
export function connectedStages<Stage extends ChartStage>(stages: readonly Stage[]): Stage[][] {
  const groups: Stage[][] = [];
  const known = new Set(stages.map(({ id }) => id));
  const touches = (left: Stage, right: Stage) =>
    left.entries.some((entry) => entry.kind === "ranks" && entry.stageId === right.id);
  const left = new Set(stages);
  for (const stage of stages) {
    if (!left.delete(stage)) continue;
    const group = [stage];
    for (const member of group)
      for (const other of left)
        if (known.has(other.id) && (touches(member, other) || touches(other, member))) {
          left.delete(other);
          group.push(other);
        }
    groups.push(stages.filter((entry) => group.includes(entry)));
  }
  return groups;
}

/** 从一张卡片的边上均匀伸出几个接口；`order` 是接口从上到下的次序。 */
function portsOf(card: Block, order: readonly string[], portGap: number): Map<string, number> {
  const gap = Math.min(portGap, (card.height - portGap) / Math.max(1, order.length - 1));
  const top = middle(card) - (gap * (order.length - 1)) / 2;
  return new Map(order.map((key, index) => [key, top + gap * index]));
}

export function layoutChart(
  stages: readonly ChartStage[],
  layerOf: (stageId: string) => number,
  metrics: ChartMetrics
): ChartLayout {
  const { cardWidth, heightOf, columnGap, lead, rowGap, laneHeight, portGap } = metrics;
  const xOf = (column: number) => column * (cardWidth + columnGap);
  const cards: ChartCard[] = [];
  const links: ChartLink[] = [];
  let top = 0;

  for (const group of connectedStages(stages)) {
    const blocks = new Map<string, Block>();
    const chains: Array<{ key: string; from: string; to: string; ranks: number[]; via: string[] }> =
      [];
    for (const { id } of group)
      blocks.set(id, { key: id, column: layerOf(id), height: heightOf(id), above: [], y: 0 });
    for (const { id, entries } of group)
      entries.forEach((entry, index) => {
        const source = entry.kind === "ranks" ? blocks.get(entry.stageId) : undefined;
        const target = blocks.get(id)!;
        // 连成圈或接反的线由编辑器另行报错，这里不画。
        if (entry.kind !== "ranks" || !source || source.column >= target.column) return;
        const key = `${id}:${index}`;
        const via: string[] = [];
        for (let column = source.column + 1; column < target.column; column += 1) {
          const lane = `${key}@${column}`;
          const above = [via.at(-1) ?? source.key];
          blocks.set(lane, { key: lane, column, height: laneHeight, above, y: 0 });
          via.push(lane);
        }
        target.above.push(via.at(-1) ?? source.key);
        chains.push({ key, from: source.key, to: id, ranks: entry.ranks, via });
      });

    const all = [...blocks.values()];
    const columns = [...new Set(all.map(({ column }) => column))].sort((a, b) => a - b);
    for (const column of columns)
      placeColumn(
        all.filter((block) => block.column === column),
        blocks,
        rowGap
      );
    const lowest = Math.min(...all.map(({ y }) => y));
    for (const block of all) block.y += top - lowest;

    const nextOf = (chain: (typeof chains)[number]) => blocks.get(chain.via[0] ?? chain.to)!;
    const lastOf = (chain: (typeof chains)[number]) => blocks.get(chain.via.at(-1) ?? chain.from)!;
    const ports = (stageId: string, side: "from" | "to") =>
      portsOf(
        blocks.get(stageId)!,
        chains
          .filter((chain) => chain[side] === stageId)
          .sort((left, right) => {
            const at = side === "from" ? nextOf : lastOf;
            return middle(at(left)) - middle(at(right));
          })
          .map(({ key }) => key),
        portGap
      );
    const exits = new Map(group.map(({ id }) => [id, ports(id, "from")]));
    const entrances = new Map(group.map(({ id }) => [id, ports(id, "to")]));
    for (const chain of chains) {
      const start = {
        x: xOf(blocks.get(chain.from)!.column) + cardWidth,
        y: exits.get(chain.from)!.get(chain.key)!,
      };
      const end = {
        x: xOf(blocks.get(chain.to)!.column),
        y: entrances.get(chain.to)!.get(chain.key)!,
      };
      const lanes = chain.via.map((key) => {
        const block = blocks.get(key)!;
        return { x: xOf(block.column), y: middle(block) };
      });
      let path = `M${start.x} ${start.y}H${start.x + lead}`;
      let from = { x: start.x + lead, y: start.y };
      for (const lane of lanes) {
        path += `${curve(from, lane)}H${lane.x + cardWidth}`;
        from = { x: lane.x + cardWidth, y: lane.y };
      }
      path += curve(from, end);
      const { key, from: source, to, ranks } = chain;
      links.push({ key, from: source, to, ranks, path, label: start });
    }
    for (const { id } of group) {
      const { column, y, height } = blocks.get(id)!;
      cards.push({ stageId: id, column, x: xOf(column), y, height });
    }
    top = Math.max(...all.map(({ y, height }) => y + height)) + rowGap * 2;
  }

  return {
    width: Math.max(0, ...cards.map(({ x }) => x + cardWidth)),
    height: Math.max(0, ...cards.map(({ y, height }) => y + height)),
    cards,
    links,
  };
}

/** 水平出、水平进的一段曲线。 */
function curve(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const reach = (to.x - from.x) / 2;
  return `C${from.x + reach} ${from.y} ${to.x - reach} ${to.y} ${to.x} ${to.y}`;
}
