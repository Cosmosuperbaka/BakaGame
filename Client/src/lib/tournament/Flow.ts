import type { CEETournamentStageView } from "@bakagame/shared";
import { isCEETournamentBracket } from "@bakagame/shared/values";
import { stageBracket } from "./Bracket";
import { connectedStages } from "./Chart";
import { entryText } from "./Labels";
import { eliminationRegions, leagueRounds, swissColumns } from "./Rounds";

// ==================== 跨阶段完整流程图的排布与元信息 ====================
// 纯计算，长度单位统一为 rem。各阶段按 layer 从左往右排开，跨列的连线在中间列占一条通道，
// 避免从别的阶段卡片上穿过；同列阶段按来源重心排列并防重叠。

export interface FlowStageSize {
  width: number;
  height: number;
  exitY?: ReadonlyMap<string, number>;
  entryY?: ReadonlyMap<string, number>;
}

export interface FlowMetrics {
  sizeOf: (stageId: string) => FlowStageSize;
  columnGap: number;
  lead: number;
  rowGap: number;
  laneHeight: number;
  portGap: number;
}

export interface FlowStageBox {
  stageId: string;
  column: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowLink {
  key: string;
  from: string;
  to: string;
  ranks: readonly number[];
  headStart: number;
  hideLabel: boolean;
  passed: boolean;
  entrantIds: string[];
  path: string;
  label: { x: number; y: number };
  end: { x: number; y: number };
}

export interface FlowLayout {
  width: number;
  height: number;
  stages: FlowStageBox[];
  links: FlowLink[];
}

interface FlowBlock {
  key: string;
  column: number;
  width: number;
  height: number;
  above: string[];
  y: number;
}

interface FlowChain {
  key: string;
  from: string;
  to: string;
  ranks: readonly number[];
  headStart: number;
  via: string[];
}

const ROUND_WIDTH = 12.5;
const ROUND_GAP = 1;
const STAGE_CHROME_X = 2;
const STAGE_CHROME_Y = 5.5;
const MATCH_HEIGHT = 4.6;
const MATCH_GAP = 0.6;
const MIN_PORT_PAD = 0.75;

const middle = ({ y, height }: Pick<FlowBlock, "y" | "height">) => y + height / 2;
const average = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0) / values.length;

/** 找出某个阶段所属的整条连通赛程，按 layer 从左往右排列。 */
export function flowTrack(
  stages: readonly CEETournamentStageView[],
  stageId: string
): CEETournamentStageView[] {
  const group = connectedStages(stages).find((track) => track.some(({ id }) => id === stageId));
  if (!group) return [];
  return group.toSorted((left, right) => left.layer - right.layer);
}

/** 收集某个阶段已经落入具体场次或分组的参赛方编号。 */
function placedEntrantIds(stage: CEETournamentStageView): Set<string> {
  const placed = new Set<string>();
  if (stage.format.kind === "split") {
    const groups = stage.groups.length ? stage.groups : (stage.draws[0]?.groups ?? []);
    for (const group of groups) {
      for (const id of group) if (id) placed.add(id);
    }
    return placed;
  }
  for (const node of stage.nodes) {
    if (node.status === "bye" || node.status === "skipped") continue;
    for (const slot of node.slots) if (slot.entrantId) placed.add(slot.entrantId);
  }
  return placed;
}

/** 已在 seats 就位、但还没排进具体场次或分组的参赛方列表（去重，保留席位顺序）。 */
export function flowWaitingEntrants(stage: CEETournamentStageView): string[] {
  const placed = placedEntrantIds(stage);
  const waiting: string[] = [];
  const seen = new Set<string>();
  for (const seat of stage.seats) {
    const id = seat.entrantId;
    if (!id || placed.has(id) || seen.has(id)) continue;
    seen.add(id);
    waiting.push(id);
  }
  return waiting;
}

/**
 * 多场尚未排定首轮对阵的阶段，返回上游来源说明列表（如 ["第一阶段第 4–9 名"]）。
 * 单场全席位已逐行写明来源的阶段不重复提示。
 */
export function flowIntakeSummary(
  stage: CEETournamentStageView,
  stages: readonly Pick<CEETournamentStageView, "id" | "name">[]
): string[] {
  if (stage.format.kind === "split") return [];
  const active = stage.nodes.filter(({ status }) => status !== "bye" && status !== "skipped");
  if (!active.length) return [];
  const singleMatch = active.length === 1 && active[0]!.slots.length === stage.seats.length;
  if (singleMatch) return [];
  const firstRound = Math.min(...active.map(({ round }) => round));
  const hasUnassigned = active.some(
    (node) =>
      node.round === firstRound && node.slots.some((slot) => !slot.entrantId && !slot.source)
  );
  if (!hasUnassigned) return [];
  const labels = stage.entries
    .filter((entry) => entry.kind === "ranks")
    .map((entry) => entryText(entry, stages));
  return [...new Set(labels)];
}

/** 按赛程结构估算阶段真实渲染宽高（单位 rem），供首帧与无测量环境（jsdom）使用。 */
export function flowStageEstimate(
  stage: CEETournamentStageView,
  activeDrawStageId?: string | null
): { width: number; height: number } {
  if (stage.format.kind === "split") {
    const groups = stage.format.groups;
    const rowsPerGroup = Math.ceil(stage.seats.length / Math.max(1, groups));
    if (stage.id === activeDrawStageId) return { width: 14.5, height: 10 };
    return {
      width: 14.5,
      height: Math.max(8, groups * (rowsPerGroup * 2 + 3) + 4),
    };
  }
  if (isCEETournamentBracket(stage)) {
    const layout = stageBracket(stage);
    const cols = Math.max(1, layout.columns);
    return {
      width: cols * 12 + Math.max(0, cols - 1) * 2.25 + STAGE_CHROME_X,
      height: Math.max(1, layout.rows) * 6 + 6.5,
    };
  }
  if (stage.format.kind === "swiss") {
    const cols = swissColumns(stage).filter(
      ({ pools, advanced, eliminated }) =>
        pools.length || advanced?.entrantIds.length || eliminated?.entrantIds.length
    );
    const count = Math.max(1, cols.length);
    const maxItems = Math.max(
      1,
      ...cols.map(
        ({ pools, advanced, eliminated }) =>
          pools.reduce((sum, pool) => sum + Math.max(1, pool.nodes.length + pool.byes.length), 0) +
          Number(Boolean(advanced?.entrantIds.length)) +
          Number(Boolean(eliminated?.entrantIds.length))
      )
    );
    return {
      width: count * ROUND_WIDTH + Math.max(0, count - 1) * ROUND_GAP + STAGE_CHROME_X,
      height: maxItems * (MATCH_HEIGHT + 1) + STAGE_CHROME_Y,
    };
  }
  if (stage.format.kind === "league") {
    const rounds = leagueRounds(stage);
    const count = Math.max(1, rounds.length);
    const maxMatches = Math.max(1, ...rounds.map(({ nodes, byes }) => nodes.length + byes.length));
    return {
      width: count * ROUND_WIDTH + Math.max(0, count - 1) * ROUND_GAP + STAGE_CHROME_X,
      height: maxMatches * (MATCH_HEIGHT + MATCH_GAP) + STAGE_CHROME_Y,
    };
  }
  const regions = eliminationRegions(stage);
  const maxCols = Math.max(1, ...regions.map(({ columns }) => columns.length));
  const totalHeight = regions.reduce((sum, { columns }) => {
    const maxMatches = Math.max(1, ...columns.map(({ nodes, byes }) => nodes.length + byes.length));
    return sum + maxMatches * (MATCH_HEIGHT + MATCH_GAP) + 3.5;
  }, 0);
  return {
    width: maxCols * ROUND_WIDTH + Math.max(0, maxCols - 1) * 1.75 + STAGE_CHROME_X,
    height: Math.max(9, totalHeight + 4),
  };
}

/** 一列里的块按来源重心排序并依次让开，最后整体挪回来源正中。 */
function placeFlowColumn(
  blocks: FlowBlock[],
  placed: ReadonlyMap<string, FlowBlock>,
  rowGap: number
): void {
  const wanted = new Map(
    blocks.map((block) => {
      const sources = block.above.flatMap((key) => placed.get(key) ?? []);
      return [block, sources.length ? average(sources.map(middle)) : null] as const;
    })
  );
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

/** 按给定偏好位置或均分策略分配单侧端口的绝对 y 坐标，避免端口重叠。 */
function resolvePorts(
  card: FlowBlock,
  orderedKeys: readonly string[],
  portGap: number,
  preferred?: ReadonlyMap<string, number>
): Map<string, number> {
  if (!orderedKeys.length) return new Map();
  const minPad = Math.min(MIN_PORT_PAD, card.height / 2);
  const low = card.y + minPad;
  const high = card.y + card.height - minPad;
  const hasPreferred = preferred && orderedKeys.some((key) => preferred.has(key));
  if (!hasPreferred) {
    const gap = Math.min(portGap, (card.height - minPad * 2) / Math.max(1, orderedKeys.length - 1));
    const top = middle(card) - (gap * (orderedKeys.length - 1)) / 2;
    return new Map(orderedKeys.map((key, index) => [key, top + gap * index]));
  }
  const entries = orderedKeys
    .map((key, index) => {
      const raw = preferred.get(key);
      const fallback = middle(card) + (index - (orderedKeys.length - 1) / 2) * portGap;
      const desired = Math.max(low, Math.min(high, card.y + (raw ?? fallback - card.y)));
      return { key, y: desired };
    })
    .sort((left, right) => left.y - right.y);
  for (let index = 1; index < entries.length; index += 1) {
    const minNext = entries[index - 1]!.y + portGap;
    if (entries[index]!.y < minNext) entries[index]!.y = minNext;
  }
  const overflow = entries.at(-1)!.y - high;
  if (overflow > 0) {
    for (const entry of entries) entry.y = Math.max(low, entry.y - overflow);
  }
  return new Map(entries.map(({ key, y }) => [key, y]));
}

/** 水平出、水平进的三次贝塞尔曲线。 */
function curve(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const reach = (to.x - from.x) / 2;
  return `C${from.x + reach} ${from.y} ${to.x - reach} ${to.y} ${to.x} ${to.y}`;
}

/** 收集阶段块与跨列连线的中间通道块，返回所有合法连线。 */
function buildFlowGraph(
  stages: readonly CEETournamentStageView[],
  metrics: FlowMetrics
): { blocks: Map<string, FlowBlock>; chains: FlowChain[]; columns: number[] } {
  const blocks = new Map<string, FlowBlock>();
  const chains: FlowChain[] = [];
  for (const stage of stages) {
    const size = metrics.sizeOf(stage.id);
    blocks.set(stage.id, {
      key: stage.id,
      column: stage.layer,
      width: size.width,
      height: size.height,
      above: [],
      y: 0,
    });
  }
  const columns = [...new Set([...blocks.values()].map(({ column }) => column))].sort(
    (left, right) => left - right
  );
  for (const stage of stages) {
    const target = blocks.get(stage.id)!;
    stage.entries.forEach((entry, index) => {
      if (entry.kind !== "ranks") return;
      const source = blocks.get(entry.stageId);
      if (!source || source.column >= target.column) return;
      const key = `${stage.id}:${index}`;
      const via: string[] = [];
      for (const column of columns) {
        if (column <= source.column || column >= target.column) continue;
        const laneKey = `${key}@${column}`;
        blocks.set(laneKey, {
          key: laneKey,
          column,
          width: 0,
          height: metrics.laneHeight,
          above: [via.at(-1) ?? source.key],
          y: 0,
        });
        via.push(laneKey);
      }
      target.above.push(via.at(-1) ?? source.key);
      chains.push({
        key,
        from: source.key,
        to: stage.id,
        ranks: entry.ranks,
        headStart: entry.headStart ?? 0,
        via,
      });
    });
  }
  return { blocks, chains, columns };
}

/** 计算每一列的宽度与起始 x 坐标。 */
function computeColumnsX(
  blocks: ReadonlyMap<string, FlowBlock>,
  columns: readonly number[],
  columnGap: number
): { columnWidth: Map<number, number>; columnX: Map<number, number> } {
  const columnWidth = new Map<number, number>();
  const columnX = new Map<number, number>();
  for (const column of columns) {
    const widths = [...blocks.values()]
      .filter((block) => block.column === column)
      .map(({ width }) => width);
    columnWidth.set(column, Math.max(0, ...widths));
  }
  let cursor = 0;
  for (const column of columns) {
    columnX.set(column, cursor);
    cursor += columnWidth.get(column)! + columnGap;
  }
  return { columnWidth, columnX };
}

function buildLinkGeometry(
  chain: FlowChain,
  blocks: ReadonlyMap<string, FlowBlock>,
  exits: ReadonlyMap<string, ReadonlyMap<string, number>>,
  entrances: ReadonlyMap<string, ReadonlyMap<string, number>>,
  columnX: ReadonlyMap<number, number>,
  columnWidth: ReadonlyMap<number, number>,
  lead: number
): Pick<FlowLink, "path" | "label" | "end"> {
  const fromBlock = blocks.get(chain.from)!;
  const toBlock = blocks.get(chain.to)!;
  const start = {
    x: columnX.get(fromBlock.column)! + fromBlock.width,
    y: exits.get(chain.from)!.get(chain.key)!,
  };
  const end = {
    x: columnX.get(toBlock.column)!,
    y: entrances.get(chain.to)!.get(chain.key)!,
  };
  const exitX = columnX.get(fromBlock.column)! + columnWidth.get(fromBlock.column)! + lead;
  let path = `M${start.x} ${start.y}H${exitX}`;
  let current = { x: exitX, y: start.y };
  for (const laneKey of chain.via) {
    const lane = blocks.get(laneKey)!;
    const laneY = middle(lane);
    const laneStart = columnX.get(lane.column)!;
    const laneEnd = laneStart + columnWidth.get(lane.column)!;
    path += `${curve(current, { x: laneStart, y: laneY })}H${laneEnd}`;
    current = { x: laneEnd, y: laneY };
  }
  path += curve(current, end);
  return { path, label: start, end };
}

/** 排布整张跨阶段完整流程图。 */
export function layoutFlow(
  stages: readonly CEETournamentStageView[],
  metrics: FlowMetrics
): FlowLayout {
  if (!stages.length) return { width: 0, height: 0, stages: [], links: [] };
  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  const { blocks, chains, columns } = buildFlowGraph(stages, metrics);
  const { columnWidth, columnX } = computeColumnsX(blocks, columns, metrics.columnGap);
  const allBlocks = [...blocks.values()];
  for (const column of columns) {
    placeFlowColumn(
      allBlocks.filter((block) => block.column === column),
      blocks,
      metrics.rowGap
    );
  }
  const minY = Math.min(...allBlocks.map(({ y }) => y));
  for (const block of allBlocks) block.y -= minY;

  const nextOf = (chain: FlowChain) => blocks.get(chain.via[0] ?? chain.to)!;
  const lastOf = (chain: FlowChain) => blocks.get(chain.via.at(-1) ?? chain.from)!;
  const portsFor = (stageId: string, side: "from" | "to") => {
    const size = metrics.sizeOf(stageId);
    const ordered = chains
      .filter((chain) => chain[side] === stageId)
      .sort((left, right) => {
        const ref = side === "from" ? nextOf : lastOf;
        return middle(ref(left)) - middle(ref(right));
      })
      .map(({ key }) => key);
    return resolvePorts(
      blocks.get(stageId)!,
      ordered,
      metrics.portGap,
      side === "from" ? size.exitY : size.entryY
    );
  };
  const exits = new Map(stages.map(({ id }) => [id, portsFor(id, "from")]));
  const entrances = new Map(stages.map(({ id }) => [id, portsFor(id, "to")]));

  const links: FlowLink[] = chains.map((chain) => {
    const fromStage = byId.get(chain.from)!;
    const toStage = byId.get(chain.to)!;
    const matchingSeats = toStage.seats.filter(
      (seat) => seat.from?.stageId === fromStage.id && chain.ranks.includes(seat.from.rank)
    );
    const entrantIds = [
      ...new Set(matchingSeats.flatMap((seat) => (seat.entrantId ? [seat.entrantId] : []))),
    ];
    const passed =
      fromStage.status === "finished" ||
      (matchingSeats.length > 0 && matchingSeats.every((seat) => seat.entrantId !== null));
    const geometry = buildLinkGeometry(
      chain,
      blocks,
      exits,
      entrances,
      columnX,
      columnWidth,
      metrics.lead
    );
    return {
      key: chain.key,
      from: chain.from,
      to: chain.to,
      ranks: chain.ranks,
      headStart: chain.headStart,
      hideLabel: fromStage.format.kind === "split",
      passed,
      entrantIds,
      ...geometry,
    };
  });

  const stageBoxes: FlowStageBox[] = stages.map((stage) => {
    const block = blocks.get(stage.id)!;
    return {
      stageId: stage.id,
      column: block.column,
      x: columnX.get(block.column)!,
      y: block.y,
      width: block.width,
      height: block.height,
    };
  });

  return {
    width: Math.max(0, ...stageBoxes.map(({ x, width }) => x + width)),
    height: Math.max(0, ...allBlocks.map(({ y, height }) => y + height)),
    stages: stageBoxes,
    links,
  };
}
