// 练习只取正式对局开打时会定下的资料。不能复制原场的运行状态、事件、裁决或未揭晓的签。
import type {
  CEETournamentMatchDraft,
  CEETournamentNode,
  CEETournamentPayload,
  CEETournamentPracticeEntry,
  CEETournamentPracticeSetup,
  CEETournamentSlot,
} from "../../shared/CEETournament";
import { AppError } from "../Errors";
import { CEE_TOURNAMENT_LIMITS as LIMITS, ceeTournamentCutsOf } from "../../shared/CEETournament";
import { cleanCEETournamentName, cleanCEETournamentRules } from "./CEETournamentDirectory";
import {
  ceeTournamentFormatOf,
  ceeTournamentLineupOf,
  ceeTournamentSnapshotOf,
  cleanCEETournamentMatchTitle,
  requireCEETournamentMatch,
} from "./CEETournamentArrangement";
import {
  ceeTournamentEntrantName,
  ceeTournamentRoster,
  ceeTournamentRulesOf,
  ceeTournamentScheduleOf,
  ceeTournamentStageOf,
  type CEETournamentFrozen,
  type CEETournamentMatchRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import type { CEETournamentStageState } from "./CEETournamentSchedule";

type Source = CEETournamentPayload<"cee.tournament.practiceCreate">["source"];
interface Template {
  readonly source: CEETournamentPracticeEntry["source"];
  readonly frozen: CEETournamentFrozen;
  readonly pauseWithoutDirector: boolean;
  readonly placeholders?: ReadonlyMap<string, number>;
}

/** 已安排的对局和正式开题用同一份推导；打过的只认当时冻结的名单、局数与规则。 */
function scheduled(record: CEETournamentRecord, match: CEETournamentMatchRecord): Template {
  const { draft, crew } = match;
  const { contest } = draft;
  return {
    source: {
      nodeId: contest.mode === "node" ? contest.nodeId : null,
      matchId: match.id,
      title: draft.title,
      stageName: ceeTournamentStageOf(record, draft)?.name ?? null,
      exhibition: contest.mode === "exhibition",
    },
    frozen: ceeTournamentSnapshotOf(record, match),
    pauseWithoutDirector: crew.pauseWithoutDirector,
  };
}

/** 沿淘汰赛的来路找可能入座的种子。不同分支的带分与队伍人数可以不同，不预测胜者或未揭晓的签。 */
function originsOf({ seats, run }: CEETournamentStageState) {
  const earlier = new Map<string, CEETournamentStageState["seats"]>();
  const origins = ({ entrantId, source }: CEETournamentSlot) => {
    if (entrantId) return seats.filter((seat) => seat.entrantId === entrantId);
    if (!source) return seats;
    if ("seed" in source) return seats.slice(source.seed, source.seed + 1);
    return earlier.get(source.node) ?? seats;
  };
  // 赛程按依赖顺序给出。双败的两条来路可能重叠，合并时去重。
  for (const node of run.nodes) earlier.set(node.id, [...new Set(node.slots.flatMap(origins))]);
  return origins;
}

/** 来源仍有多种可能时只沿用它们共有的设置。 */
function pending(
  record: CEETournamentRecord,
  state: CEETournamentStageState,
  node: CEETournamentNode,
  title: string
): Template {
  const { stage, seats } = state;
  const draft: CEETournamentMatchDraft = {
    title,
    startAt: 0,
    endAt: 0,
    bestOf: null,
    rules: {},
    contest: { mode: "node", nodeId: node.id, memberIds: null },
  };
  const origins = originsOf(state);
  const sizes = new Map(record.teams.map(({ id }) => [id, ceeTournamentRoster(record, id).length]));
  const placeholders = new Map<string, number>();
  // 轮空也能测试：为缺的对手补一方。直接排的种子未填满时，已知的仍按原签位入座。
  const entrants = Array.from({ length: Math.max(node.slots.length, 2) }, (_, index) => {
    const slot = node.slots[index];
    const seed = slot?.source && "seed" in slot.source ? seats[slot.source.seed] : undefined;
    const entrantId = slot?.entrantId ?? seed?.entrantId;
    const id = entrantId ?? `pending-${index + 1}`;
    const candidates = slot ? origins(slot) : seats;
    const starts = new Set(candidates.map((seat) => seat.headStart));
    const headStart = starts.size === 1 ? candidates[0]!.headStart : 0;
    if (!entrantId && stage.unit === "team") {
      const known = candidates.flatMap((seat) =>
        seat.entrantId ? [sizes.get(seat.entrantId) ?? 0] : []
      );
      const counts = new Set(known.length === candidates.length ? known : sizes.values());
      const size = counts.size === 1 ? [...counts][0]! : 0;
      if (size && sizes.size >= node.slots.length) placeholders.set(id, size);
    }
    return {
      id,
      name: entrantId ? ceeTournamentEntrantName(record, entrantId) : `未定方${index + 1}`,
      ...(headStart ? { headStart } : {}),
    };
  });
  const contest = { draft, frozen: null, entrantIds: entrants.map(({ id }) => id) };
  return {
    source: { nodeId: node.id, matchId: null, title, stageName: stage.name, exhibition: false },
    frozen: {
      ...ceeTournamentFormatOf(record, contest),
      rules: ceeTournamentRulesOf(record, contest),
      entrants,
      seats: ceeTournamentLineupOf(record, contest),
    },
    pauseWithoutDirector: false,
    placeholders,
  };
}

function customTemplate(setup: CEETournamentPracticeSetup): Template {
  const title = cleanCEETournamentMatchTitle(setup.title);
  const { sides, bestOf, pauseWithoutDirector } = setup;
  if (sides.reduce((total, side) => total + side.size, 0) > LIMITS.seatsPerMatch)
    throw new AppError("INVALID_LINEUP", "练习房的总席位数超过上限");
  if (sides.length > 2 && bestOf !== 1)
    throw new AppError("INVALID_SETTINGS", "多方混战只能打一局");
  const cuts = setup.cuts ?? [1];
  if (cuts.some((rank) => rank >= sides.length) || (sides.length === 2 && !cuts.includes(1)))
    throw new AppError("INVALID_SETTINGS", "练习房的名次线与参赛方数量不符");
  const entrants = sides.map(({ name, headStart }, index) => ({
    id: `side${index + 1}`,
    name: cleanCEETournamentName(name, "参赛方名称", LIMITS.labelLength),
    ...(headStart ? { headStart } : {}),
  }));
  if (new Set(entrants.map(({ name }) => name)).size !== entrants.length)
    throw new AppError("INVALID_NAME", "练习房的参赛方名称不能重复");
  return {
    source: { nodeId: null, matchId: null, title, stageName: null, exhibition: false },
    frozen: {
      entrants,
      seats: [],
      rules: setup.rules,
      bestOf,
      cuts: [...cuts].sort((a, b) => a - b),
    },
    pauseWithoutDirector,
    placeholders: new Map(entrants.map(({ id }, index) => [id, sides[index]!.size])),
  };
}

function resolve(record: CEETournamentRecord, source: Source): Template {
  if ("custom" in source) return customTemplate(source.custom);
  if ("matchId" in source)
    return scheduled(record, requireCEETournamentMatch(record, source.matchId));
  for (const state of ceeTournamentScheduleOf(record).stages) {
    const node = state.run.nodes.find(({ id }) => id === source.nodeId);
    if (node)
      return node.matchId
        ? scheduled(record, requireCEETournamentMatch(record, node.matchId))
        : pending(record, state, node, cleanCEETournamentMatchTitle(source.title));
  }
  throw new AppError("NODE_NOT_FOUND", "赛程已经变化，请重新选择要模拟的场次");
}

/** 阶段提供通用打法；带分和阵容取决于具体场次，复制场次时才取。 */
function stageSetup(record: CEETournamentRecord, stageId: string): CEETournamentPracticeSetup {
  const stage = record.stages.find(({ id }) => id === stageId);
  if (!stage) throw new AppError("STAGE_NOT_FOUND", "这个阶段已不存在");
  const { format } = stage;
  const size = format.kind === "split" ? 2 : format.size;
  const cut =
    format.kind === "swiss" ? format : "keep" in format ? { up: format.keep, down: 0 } : null;
  return {
    title: stage.name,
    rules: cleanCEETournamentRules({ ...record.rules, ...stage.rules }),
    bestOf: size === 2 && "bestOf" in format ? format.bestOf : 1,
    sides: Array.from({ length: size }, (_, index) => ({
      name: `第${index + 1}方`,
      size: 1,
      headStart: 0,
    })),
    cuts: ceeTournamentCutsOf(cut, size),
    pauseWithoutDirector: false,
  };
}

export function ceeTournamentPracticeSetupOf(
  record: CEETournamentRecord,
  source: CEETournamentPayload<"cee.tournament.practiceTemplate">["source"]
): CEETournamentPracticeSetup {
  if ("stageId" in source) return stageSetup(record, source.stageId);
  const template = resolve(record, source);
  const { frozen, pauseWithoutDirector } = template;
  const seats = practiceLineup(template);
  return {
    title: template.source.title,
    rules: cleanCEETournamentRules(frozen.rules),
    bestOf: frozen.bestOf,
    cuts: frozen.cuts,
    sides: frozen.entrants.map(({ id, name, headStart }) => ({
      name,
      size: seats.filter(({ entrantId }) => entrantId === id).length,
      headStart: headStart ?? 0,
    })),
    pauseWithoutDirector,
  };
}

/** 还没定下队伍时，队伍人数一致就照抄，否则留一席。席位另编号，不把原选手绑定到练习房。 */
function practiceLineup({ frozen: { entrants, seats }, placeholders }: Template) {
  let serial = 0;
  return entrants.flatMap(({ id, name }) => {
    const size = placeholders?.get(id) ?? 1;
    const labels = seats.filter((seat) => seat.entrantId === id).map((seat) => seat.label);
    if (!labels.length)
      for (let i = 1; i <= size; i++) labels.push(size === 1 ? name : `${name}选手${i}`);
    return labels.map((label) => ({ memberId: `seat-${++serial}`, entrantId: id, label }));
  });
}

/** 影子记录里按独立表演赛承载，避免裁定时反推原赛程。来源与打法在建房时已经定下。 */
export function snapshotCEETournamentPractice(
  record: CEETournamentRecord,
  target: Source,
  matchId: string,
  startAt: number,
  endAt: number
) {
  const template = resolve(record, target);
  const { source, pauseWithoutDirector } = template;
  const frozen = { ...template.frozen, rules: cleanCEETournamentRules(template.frozen.rules) };
  const seats = practiceLineup(template);
  if (seats.length > LIMITS.seatsPerMatch)
    throw new AppError("INVALID_LINEUP", "练习房的总席位数超过上限");
  const sides = frozen.entrants.map(({ id, name }) => ({
    name,
    memberIds: seats.filter((seat) => seat.entrantId === id).map((seat) => seat.memberId),
  }));
  const match: CEETournamentMatchRecord = {
    id: matchId,
    draft: {
      title: source.title,
      startAt,
      endAt,
      bestOf: frozen.bestOf,
      rules: {},
      contest: { mode: "exhibition", stageId: null, sides },
    },
    crew: { refereeIds: null, directorIds: null, pauseWithoutDirector },
    entrantIds: frozen.entrants.map(({ id }) => id),
    frozen: { ...frozen, seats },
    result: null,
    awards: [],
  };
  const shadow: CEETournamentRecord = {
    id: record.id,
    revision: 0,
    createdAt: startAt,
    ownerAccountId: "",
    official: false,
    info: record.info,
    rules: frozen.rules,
    matches: [match],
    members: [],
    teams: [],
    stages: [],
    draws: [],
    invites: [],
    predictions: [],
    chronicle: null,
  };
  return { source, record: structuredClone(shadow) };
}
