import type {
  CEETournamentEntry,
  CEETournamentFormat,
  CEETournamentFormatKind,
  CEETournamentPlan,
  CEETournamentStage,
  CEETournamentStageView,
  CEETournamentUnit,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_FORMATS,
  CEE_TOURNAMENT_LIMITS as LIMITS,
  ceeTournamentStageSize,
  ceeTournamentUntilOptions,
  planCEETournamentSwiss,
  shareCEETournament,
} from "@bakagame/shared/values";
import { range, ranksText } from "./Labels";
import { rulesProblem } from "./Rules";

// ==================== 改赛制图的几种动作 ====================
// 每个动作都返回新的一份草稿，原来那份不动，撤销才能直接退回去。
// 能不能按这样打由 planCEETournament 判断；这里只管让每一步的结果尽量是主办方想要的样子。

export type StageDraft = readonly CEETournamentStage[];
/** 服务端存着的那一份：编号不再重用。 */
export type SavedStages = readonly Pick<CEETournamentStageView, "id">[];
type SeedsEntry = Extract<CEETournamentEntry, { kind: "seeds" }>;
type RanksEntry = Extract<CEETournamentEntry, { kind: "ranks" }>;

/** 还不知道有多少人报名时，先按这么多方排。 */
export const DEFAULT_ENTRANTS = 8;
const seedsOf = (count: number): SeedsEntry => ({ kind: "seeds", count, entrantIds: [] });
const byId = (stages: StageDraft, stageId: string) => stages.find(({ id }) => id === stageId);

/** 赛事页推来的阶段带着赛况，编辑与提交只要配置。 */
export const draftOf = (stages: readonly CEETournamentStageView[]): StageDraft =>
  stages.map(({ id, name, unit, format, entries, pairing, rules }) => ({
    id,
    name,
    unit,
    format,
    entries,
    pairing,
    rules,
  }));

/**
 * 换上改过的一个阶段，接着它的跟着合上：分组的人数或组数变了，各组仍去原来那个阶段。
 * 挑着名次接走的不去猜，接不上由检查指出来。
 */
export function replaceStage(stages: StageDraft, next: CEETournamentStage): StageDraft {
  const before = byId(stages, next.id);
  let result: StageDraft = stages.map((stage) => (stage.id === next.id ? next : stage));
  const old = before ? groupRanks(before) : [];
  const groups = groupRanks(next);
  if (!old.length || !groups.length) return result;
  for (const { id } of stages) {
    const stage = byId(result, id)!;
    const entries = stage.entries.map((entry) => {
      if (entry.kind !== "ranks" || entry.stageId !== next.id) return entry;
      const whole = old.flatMap((ranks, index) =>
        ranks.every((rank) => entry.ranks.includes(rank)) ? [index] : []
      );
      const counted = whole.reduce((total, index) => total + old[index]!.length, 0);
      const ranks = whole.flatMap((index) => groups[index] ?? []);
      return counted === entry.ranks.length && ranks.length ? { ...entry, ranks } : entry;
    });
    if (JSON.stringify(entries) !== JSON.stringify(stage.entries))
      result = replaceStage(result, withEntries(stage, entries));
  }
  return result;
}

/** 新阶段的编号接着最大的往下排；已经存着的删掉了也不再用，免得预测认错阶段。 */
function freshId(...known: readonly (readonly Pick<CEETournamentStage, "id">[])[]): string {
  const used = known.flatMap((stages) =>
    stages.map(({ id }) => Number(/^s(\d+)$/.exec(id)?.[1] ?? 0))
  );
  return `s${Math.max(0, ...used) + 1}`;
}
/** 不重名：已经有了就在后面加序号。 */
export function freshName(stages: StageDraft, name: string): string {
  const names = new Set(stages.map((stage) => stage.name));
  if (!names.has(name)) return name;
  let index = 2;
  while (names.has(`${name} ${index}`)) index += 1;
  return `${name} ${index}`;
}

// ---------- 人数与名次 ----------

/** 接到下一个阶段时先给几名：看得出晋级线的照晋级线，其余给一半。 */
function qualifiers(stage: CEETournamentStage): number {
  const { format } = stage;
  const size = ceeTournamentStageSize(stage);
  const half = Math.max(1, Math.floor(size / 2));
  if ((format.kind === "single" || format.kind === "double") && format.until > 1)
    return format.until;
  if (format.kind !== "swiss" || format.size > 2) return half;
  const deciding = planCEETournamentSwiss(format, size).filter(
    ({ record }) => record[0] === format.wins - 1
  );
  const through = deciding.reduce((total, { matches }) => total + (matches ?? NaN), 0);
  return through || half;
}
/** 这些名次已经有去处了。 */
const takenRanks = (stages: StageDraft, stageId: string) =>
  new Set(
    stages.flatMap(({ entries }) =>
      entries.flatMap((entry) =>
        entry.kind === "ranks" && entry.stageId === stageId ? entry.ranks : []
      )
    )
  );
/** 编辑中人数可能暂时少于组数；末尾的空组没有名次，不能接给任何阶段。 */
export function groupRanks(stage: CEETournamentStage): number[][] {
  if (stage.format.kind !== "split") return [];
  let last = 0;
  return shareCEETournament(ceeTournamentStageSize(stage), stage.format.groups)
    .filter((size) => size > 0)
    .map((size) => range(last + 1, (last += size)));
}
/** 还没有去处的几组。 */
export function idleGroups(stages: StageDraft, stage: CEETournamentStage): number[][] {
  const taken = takenRanks(stages, stage.id);
  return groupRanks(stage).filter((ranks) => !ranks.some((rank) => taken.has(rank)));
}
/** 从来源接出来的下一批名次：先给还没有去处的；分组按整组给；都有去处时重新从第一名给起。 */
function nextRanks(stages: StageDraft, source: CEETournamentStage, count?: number): number[] {
  const size = ceeTournamentStageSize(source);
  const taken = takenRanks(stages, source.id);
  const free = range(1, size).filter((rank) => !taken.has(rank));
  if (source.format.kind === "split")
    return idleGroups(stages, source)[0] ?? groupRanks(source)[0] ?? [];
  const wanted = count ?? qualifiers(source);
  return (free.length ? free : range(1, size)).slice(0, wanted);
}

// ---------- 打法 ----------

/** 混战循环赛的名次分从人数减一递减到 0；一对一胜者 1 分。 */
const defaultPoints = (size: number) => range(0, size - 1).reverse();

/** 能打到剩几方随人数变：原来选的凑不出来了，换成最接近的一档。 */
export function settleStage(stage: CEETournamentStage): CEETournamentStage {
  const { format } = stage;
  if (format.kind !== "single" && format.kind !== "double") return stage;
  const options = ceeTournamentUntilOptions({ ...stage, format }, ceeTournamentStageSize(stage));
  if (options.includes(format.until)) return stage;
  const until = options.reduce((best, option) =>
    Math.abs(option - format.until) < Math.abs(best - format.until) ? option : best
  );
  return { ...stage, format: { ...format, until } };
}

const withoutHeadStart = (entry: CEETournamentEntry): CEETournamentEntry => {
  const plain = { ...entry };
  delete plain.headStart;
  return plain;
};
/** 换一种打法：每场几方与局数沿用原来的，其余取这种打法的缺省。 */
export function withFormat(
  stage: CEETournamentStage,
  kind: CEETournamentFormatKind
): CEETournamentStage {
  const before = stage.format;
  if (before.kind === kind) return stage;
  const heat = "size" in before ? before.size : 2;
  const bestOf = "bestOf" in before ? { bestOf: before.bestOf } : {};
  const entrants = ceeTournamentStageSize(stage);
  const base: CEETournamentFormat = { ...CEE_TOURNAMENT_FORMATS[kind] };
  const format: CEETournamentFormat = base.kind === "split" ? base : { ...base, ...bestOf };
  // 人不多时照样要三胜三负，会反复碰上打过的对手。
  if (format.kind === "swiss" && entrants < 12) Object.assign(format, { wins: 2, losses: 2 });
  if (format.kind === "split") format.groups = Math.max(2, Math.min(16, Math.round(entrants / 4)));
  // 分组只分人不比分，带进来的分没有用处。
  const entries = kind === "split" ? stage.entries.map(withoutHeadStart) : stage.entries;
  return withHeat({ ...stage, format, entries }, heat);
}

/** 改每场几方：留几方、记胜记负与名次分都跟着换成合理的一套。 */
export function withHeat(stage: CEETournamentStage, size: number): CEETournamentStage {
  const { format } = stage;
  if (!("size" in format)) return stage;
  if (format.size === size) return settleStage(stage);
  const half = Math.max(1, Math.floor(size / 2));
  switch (format.kind) {
    case "single":
    case "double":
      return settleStage({ ...stage, format: { ...format, size, keep: half } });
    case "swiss":
      return { ...stage, format: { ...format, size, up: half, down: size - half } };
    case "league":
      return { ...stage, format: { ...format, size, points: defaultPoints(size) } };
  }
}

/** 改参赛方来源；人数变了，打到几强跟着换。 */
export const withEntries = (
  stage: CEETournamentStage,
  entries: CEETournamentEntry[]
): CEETournamentStage => settleStage({ ...stage, entries });

/** 前后连成一条赛程的全部阶段，连同它自己。 */
export function linkedStages(stages: StageDraft, stageId: string): ReadonlySet<string> {
  const linked = new Set([stageId]);
  // Set 在遍历时会接着走后加进来的，正好一圈圈往外找。
  for (const id of linked)
    for (const { id: other, entries } of stages)
      for (const entry of entries)
        if (entry.kind === "ranks" && (other === id || entry.stageId === id))
          linked.add(other).add(entry.stageId);
  return linked;
}
/** 连在一起的阶段参赛单位必须相同，因此整条赛程一起换；已经排好的种子不再适用。 */
export function setUnit(stages: StageDraft, stageId: string, unit: CEETournamentUnit): StageDraft {
  const linked = linkedStages(stages, stageId);
  return stages.map((stage) =>
    linked.has(stage.id)
      ? {
          ...stage,
          unit,
          entries: stage.entries.map((entry) =>
            entry.kind === "seeds" ? { ...entry, entrantIds: [] } : entry
          ),
        }
      : stage
  );
}

// ---------- 增、连、删 ----------

/**
 * 加一个阶段：接在 `after` 后面，或另起一条赛程。返回新阶段的编号，好让编辑器选中它。
 * 接在分组后面的是下一个小组：打法照着已有的小组来。
 */
export function addStage(
  stages: StageDraft,
  {
    after,
    entrants = DEFAULT_ENTRANTS,
    saved = [],
  }: {
    after?: string;
    entrants?: number;
    saved?: SavedStages;
  } = {}
): { stages: StageDraft; id: string } {
  const source = after === undefined ? undefined : byId(stages, after);
  const split = source?.format.kind === "split";
  const sibling = split
    ? stages.findLast(({ entries }) =>
        entries.some((entry) => entry.kind === "ranks" && entry.stageId === after)
      )
    : undefined;
  if (sibling) return duplicateStage(stages, sibling.id, saved);
  const id = freshId(stages, saved);
  const entry: CEETournamentEntry = source
    ? { kind: "ranks", stageId: source.id, ranks: nextRanks(stages, source) }
    : seedsOf(entrants);
  const stage = settleStage({
    id,
    name: freshName(stages, split ? "小组赛 A" : source ? "淘汰赛" : "正赛"),
    unit: source?.unit ?? stages[0]?.unit ?? "team",
    format: { ...CEE_TOURNAMENT_FORMATS[split ? "league" : "single"] },
    entries: [entry],
    pairing: "seeded",
    rules: {},
  });
  return { stages: [...stages, stage], id };
}

/** 「小组赛 A」的下一个是「小组赛 B」；没有编号的给原来那个补上 A。 */
function siblingNames(name: string): { own: string; next: string } {
  const match = /^(.*?)([A-Y]|\d+)( ?组)?$/.exec(name);
  if (!match) return { own: `${name} A`, next: `${name} B` };
  const [, head = "", mark = "", tail = ""] = match;
  const following = /\d/.test(mark)
    ? String(Number(mark) + 1)
    : String.fromCharCode(mark.charCodeAt(0) + 1);
  return { own: name, next: `${head}${following}${tail}` };
}

/** 复制出一个同级的阶段：打法一样，各自的来源往后顺延，也接到同一个去处。 */
export function duplicateStage(
  stages: StageDraft,
  stageId: string,
  saved: SavedStages = []
): { stages: StageDraft; id: string } {
  const origin = byId(stages, stageId)!;
  const id = freshId(stages, saved);
  const { own, next } = siblingNames(origin.name);
  const copy = settleStage({
    ...origin,
    id,
    name: freshName(stages, next),
    entries: origin.entries.map((entry) => {
      if (entry.kind === "seeds") return { ...entry, entrantIds: [] };
      const source = byId(stages, entry.stageId);
      if (!source) return seedsOf(entry.ranks.length);
      return { ...entry, ranks: nextRanks(stages, source, entry.ranks.length) };
    }),
  });
  const joined = stages.map((stage) => {
    const exits = stage.entries.filter(
      (entry): entry is RanksEntry => entry.kind === "ranks" && entry.stageId === stageId
    );
    const renamed = stage.id === stageId ? { ...stage, name: own } : stage;
    if (!exits.length) return renamed;
    return withEntries(renamed, [
      ...stage.entries,
      ...exits.map((entry) => ({ ...entry, stageId: id })),
    ]);
  });
  // 紧跟在原来那个后面，同一列里上下挨着。
  const at = stages.findIndex((stage) => stage.id === stageId) + 1;
  return { stages: [...joined.slice(0, at), copy, ...joined.slice(at)], id };
}
const entrantsOf = (entry: CEETournamentEntry) =>
  entry.kind === "seeds" ? entry.count : entry.ranks.length;

/** 给分组里还没有去处的每一组各开一个阶段。 */
export function fanOut(stages: StageDraft, stageId: string, saved: SavedStages = []): StageDraft {
  const source = byId(stages, stageId);
  if (!source) return stages;
  let remaining = idleGroups(stages, source).length;
  if (stages.length + remaining > LIMITS.stages) return stages;
  let next = stages;
  while (remaining > 0) {
    const added = addStage(next, { after: stageId, saved }).stages;
    const left = idleGroups(added, source).length;
    if (left >= remaining) break;
    next = added;
    remaining = left;
  }
  return next;
}

/** 整张换成模板给的那一份，编号避开已经存着的。 */
export function fromTemplate(stages: StageDraft, saved: SavedStages): StageDraft {
  const ids = new Map<string, string>();
  const fresh: { id: string }[] = [...saved];
  for (const { id } of stages) {
    const next = freshId(fresh);
    ids.set(id, next);
    fresh.push({ id: next });
  }
  return stages.map((stage) => ({
    ...stage,
    id: ids.get(stage.id)!,
    entries: stage.entries.map((entry) =>
      entry.kind === "ranks" ? { ...entry, stageId: ids.get(entry.stageId)! } : entry
    ),
  }));
}

/** 一个阶段的全部来源，一路往前找，连同它自己。 */
function upstream(stages: StageDraft, stageId: string): ReadonlySet<string> {
  const above = new Set([stageId]);
  for (const id of above)
    for (const entry of byId(stages, id)?.entries ?? [])
      if (entry.kind === "ranks") above.add(entry.stageId);
  return above;
}
/** 不能把一个阶段接到另一个后面的原因；可以接为 null。 */
export function linkProblem(stages: StageDraft, from: string, to: string): string | null {
  const source = byId(stages, from);
  const target = byId(stages, to);
  if (!source || !target || from === to) return "要接到另一个阶段";
  if (target.entries.some((entry) => entry.kind === "ranks" && entry.stageId === from))
    return "已经接上了";
  if (source.unit !== target.unit) return "参赛单位不同，不能相连";
  return upstream(stages, from).has(to) ? "不能接回前面的阶段" : null;
}

/** 把 `from` 的名次接进 `to`。还没填人的直接参赛名额是新阶段的占位，接上来源就不再要它。 */
export function linkStages(stages: StageDraft, from: string, to: string): StageDraft {
  if (linkProblem(stages, from, to)) return stages;
  const source = byId(stages, from)!;
  const target = byId(stages, to)!;
  return replaceStage(
    stages,
    withEntries(target, [
      ...target.entries.filter((entry) => entry.kind === "ranks" || entry.entrantIds.length),
      { kind: "ranks", stageId: from, ranks: nextRanks(stages, source) },
    ])
  );
}

/** 去掉一条来源；一条都不剩时换成同样多的直接参赛名额。 */
export function dropEntry(stage: CEETournamentStage, index: number): CEETournamentStage {
  const left = stage.entries.filter((_, at) => at !== index);
  const gone = stage.entries[index];
  return withEntries(stage, left.length || !gone ? left : [seedsOf(Math.max(2, entrantsOf(gone)))]);
}

/** 删掉一个阶段，接着它的那些来源一起断开。 */
export const removeStage = (stages: StageDraft, stageId: string): StageDraft =>
  stages.flatMap((stage) => {
    if (stage.id === stageId) return [];
    let next = stage;
    for (;;) {
      const index = next.entries.findIndex(
        (entry) => entry.kind === "ranks" && entry.stageId === stageId
      );
      if (index === -1) return [next];
      next = dropEntry(next, index);
    }
  });

// ---------- 检查 ----------

export interface StageProblem {
  /** 出在哪个阶段；null 为整张赛制图。 */
  stageId: string | null;
  message: string;
}
/** 保存前要改的地方：能不能打下去由服务端同一份函数判断，另外查名字、规则与已经离开的参赛方。 */
export function stageProblems(
  stages: StageDraft,
  plan: CEETournamentPlan,
  known: ReadonlyMap<string, unknown>
): StageProblem[] {
  return [
    ...stages.flatMap(({ id: stageId, name, entries, rules }) => {
      const gone = entries.some(
        (entry) => entry.kind === "seeds" && entry.entrantIds.some((id) => !known.has(id))
      );
      const unruly = rulesProblem(rules);
      return [
        ...(name.trim() ? [] : [{ stageId, message: "还没有名字" }]),
        ...(gone ? [{ stageId, message: "种子里有已经离开的，请移出" }] : []),
        ...(unruly ? [{ stageId, message: unruly }] : []),
      ];
    }),
    ...plan.problems,
  ];
}

/** 不拦着保存、但多半是接漏或接重了的地方：更低的名次有去处而更高的没有，同一名次进了两个阶段。 */
export function stageRemarks(stages: StageDraft): StageProblem[] {
  return stages.flatMap((stage) => {
    const { id: stageId, format } = stage;
    const targets = new Map<number, number>();
    for (const { entries } of stages) {
      const taken = entries.flatMap((entry) =>
        entry.kind === "ranks" && entry.stageId === stageId ? entry.ranks : []
      );
      for (const rank of new Set(taken)) targets.set(rank, (targets.get(rank) ?? 0) + 1);
    }
    const messages: string[] = [];
    const split = format.kind === "split";
    // 分组阶段的名次只是组别，没有高低；没去处的组由「给剩下的几组各开一个小组赛」管。
    const missed = split
      ? []
      : range(1, Math.max(0, ...targets.keys())).filter((rank) => !targets.has(rank));
    if (missed.length) messages.push(`${ranksText(missed)}没有去处`);
    const groups = groupRanks(stage);
    const levels = new Map<number, number[]>();
    for (const [rank, count] of [...targets].sort(([left], [right]) => left - right))
      if (count > 1) levels.set(count, [...(levels.get(count) ?? []), rank]);
    for (const [count, ranks] of levels) {
      const shared = groups.flatMap((group, index) =>
        group.some((rank) => ranks.includes(rank)) ? [index + 1] : []
      );
      const who = split ? `第 ${shared.join("、")} 组` : ranksText(ranks);
      messages.push(`${who}进了${count === 2 ? "两" : ` ${count} `}个阶段`);
    }
    return messages.map((message) => ({ stageId, message }));
  });
}

// ---------- 种子 ----------

/** 几名参赛方里哪些还没排进任何直接参赛的位置。 */
export function unseeded(stages: StageDraft, unit: CEETournamentUnit, all: readonly string[]) {
  const placed = new Set(
    stages.flatMap((stage) =>
      stage.unit === unit
        ? stage.entries.flatMap((entry) => (entry.kind === "seeds" ? entry.entrantIds : []))
        : []
    )
  );
  return all.filter((id) => !placed.has(id));
}

/** 另一种参赛单位打出的榜单换成种子：队伍的名次给到每名队员，选手的名次给到他的队伍。 */
export function seedsFromRanking(
  ranking: readonly string[],
  unit: CEETournamentUnit,
  players: readonly { id: string; teamId: string | null }[]
): string[] {
  const seeds = ranking.flatMap((id) =>
    unit === "solo"
      ? players.flatMap((player) => (player.teamId === id ? [player.id] : []))
      : players.flatMap((player) => (player.id === id && player.teamId ? [player.teamId] : []))
  );
  return [...new Set(seeds)];
}

/** 打乱成随机的次序。 */
export function shuffled(ids: readonly string[], random: () => number = Math.random): string[] {
  const next = [...ids];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [next[index], next[other]] = [next[other]!, next[index]!];
  }
  return next;
}
