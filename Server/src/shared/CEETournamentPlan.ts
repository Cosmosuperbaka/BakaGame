// ==================== 赛制图的静态推算 ====================
// 只看配置，不看赛果：各阶段几方、最多几场、能打到剩几方、连线有没有问题。
// 服务端存赛制时据此拒绝，客户端编辑器据此当场提示，两边同一套说法。
import type { CEETournamentFormat, CEETournamentStage } from "./CEETournamentRules";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "./CEETournamentValues";

type FormatOf<K extends CEETournamentFormat["kind"]> = Extract<CEETournamentFormat, { kind: K }>;
export type CEETournamentElimination = FormatOf<"single" | "double">;
export type CEETournamentSwiss = FormatOf<"swiss">;
type Paired = Pick<CEETournamentStage, "format" | "pairing">;

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const bracketSize = (entrants: number) => 2 ** Math.ceil(Math.log2(entrants));

/**
 * 对阵一开始就能整张画出来的淘汰赛：一对一、按种子排、一路对半打下去。
 * 其余的（混战、抽签、手动排，或打到剩三方这样的数）要等这一轮打完才排得出下一轮。
 */
export const isCEETournamentBracket = ({ format, pairing }: Paired): boolean =>
  (format.kind === "double" ||
    (format.kind === "single" && Number.isInteger(Math.log2(format.until)))) &&
  format.size === 2 &&
  pairing === "seeded";

/** 有没有季军赛：一对一单败、打到决出冠军，且至少四方——少于四方时半决赛凑不出两个败方。 */
export const hasCEETournamentThirdPlace = (
  format: CEETournamentFormat,
  entrants: number
): boolean =>
  format.kind === "single" &&
  format.thirdPlace &&
  format.size === 2 &&
  format.until === 1 &&
  entrants >= 4;

// ---------- 分场 ----------

/** 把一批人尽量均匀地分成几份，除不尽时靠前的多一方。分组阶段各组的人数也是这样定的。 */
export const shareCEETournament = (count: number, parts: number): number[] =>
  Array.from(
    { length: parts },
    (_, index) => Math.floor(count / parts) + (index < count % parts ? 1 : 0)
  );
/** 每场不超过 size 方的分场；一对一时单出来的一方自成一场，即轮空。 */
export const splitCEETournamentHeats = (count: number, size: number): number[] =>
  shareCEETournament(count, Math.ceil(count / size));
/** 这一场留下几方：人没坐满时至少要淘汰一方，轮空的直接留下。 */
export const keptOfCEETournamentHeat = (heat: number, keep: number): number =>
  Math.min(keep, Math.max(1, heat - 1));

/**
 * 要分出先后的名次线，画在第几名之后：前 up 名、后 down 名与其余的去向不同，不能并列。
 * 只有两方的总要分出胜负，循环混战里没坐满的那一场也一样；`node` 为空的是表演赛，只分第一名与其余。
 */
export function ceeTournamentCutsOf(
  node: { readonly up: number; readonly down: number } | null,
  size: number
): number[] {
  const lines = node && size > 2 ? [node.up, size - node.down] : [1];
  return [...new Set(lines)].filter((line) => line > 0 && line < size);
}

export interface CEETournamentRoundPlan {
  lane: "upper" | "lower" | "final";
  round: number;
  /** 每一场几方；只有一方即轮空。 */
  heats: number[];
  /** 每场前几名留在原来的组里。 */
  keep: number;
}

/** 一直打到分出冠军的全部轮次；`left` 是打完这一轮总共还剩几方。 */
function fullRounds(format: CEETournamentElimination, entrants: number) {
  const { size, keep } = format;
  const rounds: Array<CEETournamentRoundPlan & { left: number }> = [];
  const played = { upper: 0, lower: 0 };
  let upper = entrants;
  let lower = 0;
  // 一对一凑不齐时，首轮让高种子轮空，后面每一轮就都能两两打，正好打到要剩的那个数。
  const heatsOf = (pool: number): number[] => {
    const left = format.kind === "single" ? format.until : 1;
    const next = (left * bracketSize(pool / left)) / 2;
    return size === 2 && rounds.length === 0
      ? [
          ...Array.from({ length: pool - next }, () => 2),
          ...Array.from({ length: 2 * next - pool }, () => 1),
        ]
      : splitCEETournamentHeats(pool, size);
  };
  const keptOf = (heats: readonly number[]) =>
    sum(heats.map((heat) => keptOfCEETournamentHeat(heat, keep)));
  const play = (lane: "upper" | "lower") => {
    const heats = heatsOf(lane === "upper" ? upper : lower);
    const kept = keptOf(heats);
    if (lane === "lower") lower = kept;
    else {
      if (format.kind === "double") lower += upper - kept;
      upper = kept;
    }
    played[lane] += 1;
    rounds.push({ lane, round: played[lane], heats, keep, left: upper + lower });
  };
  if (format.kind === "single") while (upper > size) play("upper");
  else {
    // 决赛席位胜者组占一半（多的归胜者组）；败者组打到接得住胜者组下一批为止。
    const seats = Math.ceil(size / 2);
    while (upper > seats || upper + lower > size) {
      if (upper > seats) play("upper");
      const room = upper > seats ? upper - keptOf(heatsOf(upper)) : size - upper;
      while (lower > room) play("lower");
    }
  }
  const last = upper + lower;
  return { rounds, last };
}

/** 混战或抽签的淘汰赛要打哪几轮；`until` 凑不出来时为 null。最后凑成一场的，按名次留下 until 方。 */
export function planCEETournamentRounds(
  format: CEETournamentElimination,
  entrants: number
): CEETournamentRoundPlan[] | null {
  const { rounds, last } = fullRounds(format, entrants);
  const stop = rounds.findIndex((round) => round.left === format.until);
  if (stop !== -1) return rounds.slice(0, stop + 1);
  if (format.until >= last) return null;
  return [...rounds, { lane: "final", round: 1, heats: [last], keep: format.until }];
}

/** 混战淘汰赛里有没有只剩两方的场次：人数凑不满时才有。这种场次照约好的局数打，三方以上的只打一局。 */
export const hasCEETournamentDuels = (
  format: CEETournamentElimination,
  entrants: number
): boolean =>
  format.size > 2 &&
  (planCEETournamentRounds(format, entrants)?.some(({ heats }) => heats.includes(2)) ?? false);

/** 这个阶段能打到剩几方，从多到少；1 即决出冠军。 */
export function ceeTournamentUntilOptions(
  stage: Paired & { format: CEETournamentElimination },
  entrants: number
): number[] {
  if (entrants < 2) return [1];
  const { format, pairing } = stage;
  if (format.kind === "single" && format.size === 2)
    return Array.from({ length: entrants - 1 }, (_, index) => entrants - 1 - index);
  if (format.size === 2 && pairing === "seeded")
    return Array.from({ length: Math.ceil(Math.log2(entrants)) }, (_, power) => 2 ** power)
      .filter((left) => left < entrants)
      .reverse();
  const { rounds, last } = fullRounds(format, entrants);
  const stops = rounds.map((round) => round.left).filter((left) => left < entrants);
  const finals = Array.from({ length: last - 1 }, (_, index) => index + 1);
  return [...new Set([...stops, ...finals])].sort((left, right) => right - left);
}

// ---------- 瑞士轮 ----------

export interface CEETournamentBucket {
  round: number;
  /** 开打前的胜负数。 */
  record: [number, number];
  /** 预计几场；人数除不尽、要和别的战绩并在一起时算不准，为 null。 */
  matches: number | null;
}

/** 混战里人没坐满时，先保证前几名，再从后往前记负。 */
export function cutCEETournamentHeat(
  heat: number,
  { up, down }: Pick<CEETournamentSwiss, "up" | "down">
): { up: number; down: number } {
  const winners = Math.min(up, heat - 1);
  return { up: winners, down: Math.min(down, heat - winners) };
}

/** 瑞士轮每一轮各个战绩预计几场。 */
export function planCEETournamentSwiss(
  format: CEETournamentSwiss,
  entrants: number
): CEETournamentBucket[] {
  const buckets: CEETournamentBucket[] = [];
  let pools = new Map<string, { record: [number, number]; count: number | null }>([
    ["0:0", { record: [0, 0], count: entrants }],
  ]);
  for (let round = 1; round < format.wins + format.losses; round += 1) {
    const next: typeof pools = new Map();
    const add = (won: number, lost: number, count: number | null) => {
      if (count === 0 || won >= format.wins || lost >= format.losses) return;
      const current = next.get(`${won}:${lost}`);
      const known = count !== null && current?.count !== null;
      next.set(`${won}:${lost}`, {
        record: [won, lost],
        count: known ? count + (current?.count ?? 0) : null,
      });
    };
    const ordered = [...pools.values()].sort(
      ({ record: left }, { record: right }) => right[0] - left[0] || left[1] - right[1]
    );
    for (const { record, count } of ordered) {
      const uneven = count === null || (format.size === 2 ? count % 2 === 1 : count === 1);
      const heats = uneven ? null : splitCEETournamentHeats(count, format.size);
      const cuts = heats?.map((heat) => cutCEETournamentHeat(heat, format)) ?? null;
      const up = cuts && sum(cuts.map((cut) => cut.up));
      const down = cuts && sum(cuts.map((cut) => cut.down));
      buckets.push({ round, record, matches: heats?.length ?? null });
      add(record[0] + 1, record[1], up);
      add(record[0], record[1] + 1, down);
      if (format.up + format.down < format.size)
        add(record[0], record[1], count === null || up === null ? null : count - up - down!);
    }
    pools = next;
  }
  return buckets;
}

// ---------- 场数与配置 ----------

const pairsOf = (count: number) => (count * (count - 1)) / 2;

/** 最多打几场：轮空、提前分出胜负时实际会更少。 */
function mostMatches({ format, pairing }: Paired, entrants: number): number {
  switch (format.kind) {
    case "split":
      return 0;
    case "league":
      return (
        format.legs * (format.size === 2 ? pairsOf(entrants) : Math.ceil(entrants / format.size))
      );
    case "swiss": {
      const buckets = planCEETournamentSwiss(format, entrants);
      return sum(
        Array.from({ length: format.wins + format.losses - 1 }, (_, index) => {
          const round = buckets.filter((bucket) => bucket.round === index + 1);
          return round.some((bucket) => bucket.matches === null)
            ? Math.min(
                Math.floor(entrants / 2),
                Math.ceil(entrants / format.size) + Math.max(0, round.length - 1)
              )
            : sum(round.map((bucket) => bucket.matches!));
        })
      );
    }
    default: {
      const resets =
        format.kind === "double" && format.size === 2 && format.until === 1 && format.resetFinal;
      const extra = Number(resets || hasCEETournamentThirdPlace(format, entrants));
      // 一对一每打一场多一个败方：单败输一场就走，双败要输两场；双败提前收场时，留在败者组的一半各输过一场。
      if (isCEETournamentBracket({ format, pairing }))
        return format.kind === "single"
          ? entrants - format.until + extra
          : 2 * (entrants - format.until) + (format.until > 1 ? format.until / 2 : extra);
      const rounds = planCEETournamentRounds(format, entrants) ?? [];
      return extra + sum(rounds.map((round) => round.heats.filter((heat) => heat > 1).length));
    }
  }
}

function stageProblem(stage: CEETournamentStage, entrants: number): string | null {
  const { format } = stage;
  if (entrants > LIMITS.entrants) return `一个阶段最多 ${LIMITS.entrants} 方`;
  if (entrants < 2) return "至少要两方";
  switch (format.kind) {
    case "split":
      return format.groups * 2 > entrants ? "每组至少要分到两方" : null;
    case "swiss":
      if (format.up + format.down > format.size) return "记胜和记负的名次加起来超过了每场人数";
      return entrants < 4 ? "瑞士轮至少要四方" : null;
    case "league":
      if (format.points.length !== format.size) return "每个名次都要写明得几分";
      return format.points.some((value, index) => index > 0 && value > format.points[index - 1]!)
        ? "名次靠后的得分不能更高"
        : null;
    default: {
      if (format.keep >= format.size) return "每场留下的人数要少于每场人数";
      const options = ceeTournamentUntilOptions({ ...stage, format }, entrants);
      return options.includes(format.until)
        ? null
        : `按这个人数只能打到剩 ${options.join("、")} 方`;
    }
  }
}

// ---------- 连线 ----------

type StageMap = ReadonlyMap<string, Pick<CEETournamentStage, "entries">>;

/** 一个名次或一名直接排的参赛方，被哪些阶段的第几条来源接走。 */
type Exit = { readonly stageId: string; readonly entry: number };
function exitsOf(stages: readonly CEETournamentStage[]): Exit[][] {
  const exits = new Map<string, Exit[]>();
  for (const { id: stageId, entries } of stages)
    entries.forEach((entry, index) => {
      const tokens =
        entry.kind === "seeds"
          ? entry.entrantIds
          : entry.ranks.map((rank) => `${entry.stageId} ${rank}`);
      for (const token of tokens)
        exits.set(token, [...(exits.get(token) ?? []), { stageId, entry: index }]);
    });
  return [...exits.values()].filter((group) => group.length > 1);
}
/** 一个阶段的全部上游，连同它自己。 */
function upstreamOf(stageId: string, byId: StageMap, found = new Set<string>()): Set<string> {
  if (found.has(stageId)) return found;
  found.add(stageId);
  for (const entry of byId.get(stageId)?.entries ?? [])
    if (entry.kind === "ranks") upstreamOf(entry.stageId, byId, found);
  return found;
}
/** 这些阶段，连同它们的全部上游。 */
export function ceeTournamentLineageOf(
  stages: readonly Pick<CEETournamentStage, "id" | "entries">[],
  stageIds: readonly string[]
): ReadonlySet<string> {
  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  const lineage = new Set<string>();
  for (const stageId of stageIds) upstreamOf(stageId, byId, lineage);
  return lineage;
}
/**
 * 哪两条来源可能送来同一方。每一方在一个阶段里只拿得到一个名次，所以只有同一个名次
 * （或同一名直接排的参赛方）被接走了两次、后来又汇到一起，才会撞上。
 */
function findClash(
  stage: CEETournamentStage,
  byId: StageMap,
  branches: readonly Exit[][]
): [number, number] | null {
  const upstream = stage.entries.map((entry) =>
    entry.kind === "ranks" ? upstreamOf(entry.stageId, byId) : new Set<string>()
  );
  const leadsTo = (exit: Exit): number[] =>
    exit.stageId === stage.id
      ? [exit.entry]
      : upstream.flatMap((stages, index) => (stages.has(exit.stageId) ? [index] : []));
  const pairs = branches.flatMap((exits) =>
    exits.flatMap((exit, index) => exits.slice(index + 1).map((other) => [exit, other] as const))
  );
  for (const [exit, other] of pairs) {
    const rights = leadsTo(other);
    for (const left of leadsTo(exit)) {
      const right = rights.find((entry) => entry !== left);
      if (right !== undefined) return left < right ? [left, right] : [right, left];
    }
  }
  return null;
}

/** 抽签或手动排的阶段要定哪几轮，键同场次编号里的那一段；只凑得出一场的轮次谁都在场，不用定。 */
export function ceeTournamentDrawRounds({ format, pairing }: Paired, entrants: number): string[] {
  if (pairing === "seeded") return [];
  switch (format.kind) {
    case "split":
      return ["p1"];
    case "league":
      if (format.size === 2) return ["g1"];
      return entrants > format.size
        ? Array.from({ length: format.legs }, (_, index) => `g${index + 1}`)
        : [];
    case "swiss": {
      const buckets = planCEETournamentSwiss(format, entrants);
      const drawn = buckets.filter(({ matches }) => matches !== 1).map(({ round }) => `r${round}`);
      return [...new Set(drawn)];
    }
    default:
      return (planCEETournamentRounds(format, entrants) ?? []).flatMap(({ lane, round, heats }) =>
        heats.length > 1 ? [`${lane === "upper" ? "u" : "l"}${round}`] : []
      );
  }
}

/**
 * 每一签依次落在第几组的第几位：分组是一档一档来，同一档轮流进各组；其余的抽满一场再抽下一场。
 * 服务端照这个次序放出签位，画面照它找刚揭晓的是哪一格。
 */
export function ceeTournamentDrawOrder(
  kind: CEETournamentFormat["kind"],
  groups: readonly (readonly unknown[])[]
): (readonly [group: number, slot: number])[] {
  const order = groups.flatMap((group, index) => group.map((_, slot) => [index, slot] as const));
  return kind === "split" ? order.sort(([, left], [, right]) => left - right) : order;
}

export const ceeTournamentStageSize = (stage: Pick<CEETournamentStage, "entries">): number =>
  sum(stage.entries.map((entry) => (entry.kind === "seeds" ? entry.count : entry.ranks.length)));

export interface CEETournamentStagePlan {
  /** 本阶段几方。 */
  size: number;
  /** 从左往右第几层：没有上游的在第 0 层，同一层即同级。 */
  layer: number;
  /** 最多打几场。 */
  matches: number;
}
export interface CEETournamentProblem {
  /** 出在哪个阶段；null 为整个赛制。 */
  stageId: string | null;
  message: string;
}
export interface CEETournamentPlan {
  /** 上游在前的次序。 */
  order: string[];
  stages: ReadonlyMap<string, CEETournamentStagePlan>;
  problems: CEETournamentProblem[];
}

/** 按连线定次序与层数；连成圈的地方当作没有上游，并记下问题。 */
function sortStages(byId: ReadonlyMap<string, CEETournamentStage>) {
  const layers = new Map<string, number>();
  const visiting = new Set<string>();
  const looped = new Set<string>();
  const visit = (stage: CEETournamentStage): number => {
    const done = layers.get(stage.id);
    if (done !== undefined) return done;
    if (visiting.has(stage.id)) {
      looped.add(stage.id);
      return -1;
    }
    visiting.add(stage.id);
    const above = stage.entries.flatMap((entry) => {
      const source = entry.kind === "ranks" ? byId.get(entry.stageId) : undefined;
      return source ? [visit(source)] : [];
    });
    const layer = Math.max(-1, ...above) + 1;
    layers.set(stage.id, layer);
    return layer;
  };
  for (const stage of byId.values()) visit(stage);
  // Map 保留插入次序，上游总是先算完，因此键序就是上游在前的次序。
  return { layers, looped };
}

/** 赛制图能不能按填的人数打下去，以及每个阶段的规模。 */
export function planCEETournament(stages: readonly CEETournamentStage[]): CEETournamentPlan {
  const problems: CEETournamentProblem[] = [];
  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  if (byId.size !== stages.length)
    problems.push({ stageId: null, message: "有两个阶段用了同一个编号" });
  const { layers, looped } = sortStages(byId);
  for (const stageId of looped) problems.push({ stageId, message: "连线绕成了圈，分不出谁先打" });
  const branches = exitsOf(stages);
  const plans = new Map<string, CEETournamentStagePlan>();
  for (const [stageId, layer] of layers) {
    const stage = byId.get(stageId)!;
    const report = (message: string) => problems.push({ stageId, message });
    const size = ceeTournamentStageSize(stage);
    const names = stage.entries.map((entry): string => {
      if (entry.kind === "seeds") {
        if (entry.entrantIds.length > entry.count) report("排进来的比计划人数多");
        return "直接排的种子";
      }
      const source = byId.get(entry.stageId);
      if (!source) {
        report("有一条连线的来源阶段已经不在了");
        return entry.stageId;
      }
      if (source.unit !== stage.unit)
        report(`「${source.name}」的参赛单位不同，不能直接连线；等它打完再按名次排种子`);
      const count = ceeTournamentStageSize(source);
      const beyond = entry.ranks.find((rank) => rank > count);
      if (beyond !== undefined) report(`「${source.name}」只有 ${count} 方，没有第 ${beyond} 名`);
      return source.name;
    });
    const clash = findClash(stage, byId, branches);
    if (clash) {
      const [left, right] = clash.map((index) => names[index]);
      report(
        left === right ? `「${left}」的名次重复了` : `「${left}」和「${right}」可能送来同一方`
      );
    }
    const problem = stageProblem(stage, size);
    if (problem) report(problem);
    plans.set(stageId, { size, layer, matches: problem ? 0 : mostMatches(stage, size) });
  }
  const total = sum([...plans.values()].map((plan) => plan.matches));
  if (total > LIMITS.matches)
    problems.push({
      stageId: null,
      message: `整个赛程最多要打 ${total} 场，超过了 ${LIMITS.matches} 场的上限`,
    });
  return { order: [...layers.keys()], stages: plans, problems };
}

// ---------- 席位 ----------

/** 阶段里的一个种子位：直接排的给编号，还没定下的为 null；来自上游的写明取第几名。 */
export interface CEETournamentSeat {
  entrantId: string | null;
  from: { stageId: string; rank: number } | null;
  /** 在本阶段每一局开局先有几分。 */
  headStart: number;
}

/** 首轮碰到同一个上游阶段出来的对手时，与同名次的另一方换位，尽量不让小组对手马上再碰。 */
function spreadOrigins(seats: readonly (CEETournamentSeat & { tier: number })[]) {
  const spread = [...seats];
  const size = bracketSize(spread.length);
  const rivalOf = (index: number) => spread[size - 1 - index];
  const clashes = (left: CEETournamentSeat | undefined, right: CEETournamentSeat | undefined) =>
    left?.from != null && left.from.stageId === right?.from?.stageId;
  for (let low = spread.length - 1; low >= size / 2; low -= 1) {
    const seat = spread[low]!;
    if (!clashes(seat, rivalOf(low))) continue;
    const swap = spread.findIndex(
      (other, index) =>
        index !== low &&
        other.from !== null &&
        other.tier === seat.tier &&
        !clashes(other, rivalOf(low)) &&
        !clashes(seat, rivalOf(index))
    );
    if (swap !== -1) [spread[low], spread[swap]] = [spread[swap]!, seat];
  }
  return spread;
}

/** 本阶段的种子位，次序即种子次序：先是直接排的，再把各来源按位置交错。 */
export function ceeTournamentSeatsOf(
  stage: Paired & Pick<CEETournamentStage, "entries">
): CEETournamentSeat[] {
  const seeds = stage.entries.flatMap((entry) =>
    entry.kind === "seeds"
      ? Array.from({ length: entry.count }, (_, index) => ({
          entrantId: entry.entrantIds[index] ?? null,
          from: null,
          headStart: entry.headStart ?? 0,
          tier: -1,
        }))
      : []
  );
  const sources = stage.entries.flatMap((entry) => (entry.kind === "ranks" ? [entry] : []));
  const depth = Math.max(0, ...sources.map((entry) => entry.ranks.length));
  const ranked = Array.from({ length: depth }, (_, tier) =>
    sources.flatMap(({ stageId, ranks, headStart = 0 }) =>
      ranks[tier] === undefined
        ? []
        : [{ entrantId: null, from: { stageId, rank: ranks[tier] }, headStart, tier }]
    )
  ).flat();
  const seats = [...seeds, ...ranked];
  return (isCEETournamentBracket(stage) ? spreadOrigins(seats) : seats).map(
    ({ entrantId, from, headStart }) => ({ entrantId, from, headStart })
  );
}
