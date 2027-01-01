import type {
  CEETournamentBetChoice,
  CEETournamentBetSpec,
  CEETournamentMargin,
  CEETournamentMatchEntry,
  CEETournamentMatchRules,
  CEETournamentMetric,
  CEETournamentPredictionSpec,
  CEETournamentPredictionStatus,
  CEETournamentPredictionView,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS, ceeTournamentLineageOf } from "@bakagame/shared/values";
import { matchEntrants, type TournamentEntrants } from "./Entrants";
import { locateMatch } from "./Locate";
import { applyRules } from "./Rules";
import { METRIC_TEXT, metricUnit } from "./Stats";
import { formatMatchTime, formatPlanned, formatTournamentWait } from "./Time";

// ==================== 「立刻捡钱」的说法 ====================
// 管理页开预测与玩家押注看到的是同一套标题与选项。赛事通行证另有自己的说法，见 Pickem。

type Spec = CEETournamentBetSpec;
type SpecOf<K extends Spec["kind"]> = Extract<Spec, { kind: K }>;
export type PredictionKind = Spec["kind"];
/** 自定义题的作答类型：旧题缺省为单选。 */
export type CustomSelection = "single" | "multiple" | "boolean";
export const CUSTOM_SELECTION_TEXT: Record<CustomSelection, string> = {
  single: "单选",
  multiple: "多选",
  boolean: "判断",
};
export const customSelection = (spec: CEETournamentPredictionSpec): CustomSelection | null =>
  spec.kind === "custom" ? (spec.selection ?? "single") : null;
export const isMultipleChoice = (spec: CEETournamentPredictionSpec): boolean =>
  customSelection(spec) === "multiple";
export const isBooleanChoice = (spec: CEETournamentPredictionSpec): boolean =>
  customSelection(spec) === "boolean";
export const isFinalChampion = (
  spec: CEETournamentPredictionSpec,
  stages: readonly Pick<CEETournamentStageView, "entries">[]
): boolean => spec.kind === "champion" && isLast(spec.stageId, stages);
/** Bakabet 的一项。 */
export type BetPrediction = CEETournamentPredictionView & { spec: Spec };
export const isBetPrediction = (
  prediction: CEETournamentPredictionView
): prediction is BetPrediction => prediction.spec.kind !== "pickem";
export interface PredictionContext {
  view: Pick<CEETournamentView, "phase" | "stages" | "matches" | "players" | "rules">;
  entrants: TournamentEntrants;
  /** 依据的对局或阶段已经没了：那时叫什么、有谁，照记下来的写。 */
  cancelled?: CEETournamentPredictionView["cancelled"];
}

export const PREDICTION_STATUS_TEXT: Record<CEETournamentPredictionStatus, string> = {
  waiting: "等人选定下来",
  open: "可以参加",
  closed: "已截止",
  settled: "已有结果",
  void: "已作废",
};

const stageOf = ({ view }: PredictionContext, stageId: string) =>
  view.stages.find(({ id }) => id === stageId);
const matchOf = ({ view }: PredictionContext, matchId: string) =>
  view.matches.find(({ id }) => id === matchId);
const nameOf = ({ entrants, cancelled }: PredictionContext, id: string) =>
  cancelled?.names.find((entry) => entry.id === id)?.name ?? entrants.get(id)?.name ?? "已离开";
/** 对局里的一方；表演赛的各方只在那一场里有名字。 */
function sideName(context: PredictionContext, matchId: string, entrantId: string): string {
  const match = matchOf(context, matchId);
  const side = match && matchEntrants(match, context.entrants).find(({ id }) => id === entrantId);
  return side?.name ?? nameOf(context, entrantId);
}

/** 后面没有阶段接走它的名次：这里的第一名就是冠军。 */
export const isLast = (
  stageId: string,
  stages: readonly Pick<CEETournamentStageView, "entries">[]
) =>
  !stages.some(({ entries }) =>
    entries.some((entry) => entry.kind === "ranks" && entry.stageId === stageId)
  );

/** 名字后面接的话：以字母或数字收尾的名字空一格。 */
const about = (name: string, text: string) => (/\w$/.test(name) ? `${name} ${text}` : name + text);

/** 写进句子里的指标名：Rating 两边空一格。 */
const metricIn = (metric: CEETournamentMetric) =>
  metric === "rating" ? ` ${METRIC_TEXT.rating} ` : METRIC_TEXT[metric];

/** 猜的是什么，一句问话。 */
export function predictionTitle(spec: Spec, context: PredictionContext): string {
  switch (spec.kind) {
    case "champion":
      return isLast(spec.stageId, context.view.stages) ? "谁会夺冠" : "谁会拿第一";
    case "winner": {
      const sides =
        matchOf(context, spec.matchId)?.entrantIds.length ?? context.cancelled?.names.length ?? 2;
      return sides > 2 ? "谁会拿第一" : "谁会赢";
    }
    case "score":
      return "比分会是多少";
    case "place": {
      const side = sideName(context, spec.matchId, spec.entrantId);
      return about(side, spec.top > 1 ? `能进前 ${spec.top} 名吗` : "能拿第一吗");
    }
    case "questions":
      return "一共会打几题";
    case "statLine":
    case "totalLine":
      return about(nameOf(context, spec.memberId), `的${metricIn(spec.metric)}`.trimEnd());
    case "statTop":
    case "totalTop":
      return `谁的${metricIn(spec.metric)}最高`;
    case "custom":
      return spec.title;
  }
}

/** 猜的是哪里：哪个阶段、哪一场，或整个赛事。 */
export function predictionPlace(spec: Spec, context: PredictionContext): string {
  if (context.cancelled) return context.cancelled.place;
  if ("stageId" in spec) return stageOf(context, spec.stageId)?.name ?? "已删除的阶段";
  if ("matchId" in spec) {
    const found = locateMatch(context.view, { nodeId: null, matchId: spec.matchId });
    return found?.full ?? "已删除的对局";
  }
  return spec.kind === "custom" ? "主办方出题" : "整个赛事";
}

const MARGIN_TEXT: Record<
  CEETournamentMargin,
  (names: readonly string[], margin: number) => string
> = {
  wide1: ([first], margin) => `${first} 赢 ${margin} 分以上`,
  narrow1: ([first], margin) => `${first} 赢，不到 ${margin} 分`,
  overtime: () => "打进加时",
  narrow2: ([, second], margin) => `${second} 赢，不到 ${margin} 分`,
  wide2: ([, second], margin) => `${second} 赢 ${margin} 分以上`,
};
function scoreText(spec: SpecOf<"score">, option: string, context: PredictionContext): string {
  const match = matchOf(context, spec.matchId);
  const sides = match ? matchEntrants(match, context.entrants) : (context.cancelled?.names ?? []);
  const names = sides.map(({ name }) => name);
  if (option in MARGIN_TEXT) return MARGIN_TEXT[option as CEETournamentMargin](names, spec.margin);
  const [first = "", second = ""] = option.split("-");
  return `${first} : ${second} ${Number(first) > Number(second) ? names[0] : names[1]}胜`;
}
/** 高低两边；正好等于界线时退回，所以不写「以上」。 */
function lineText(option: string, line: number, unit: string): string {
  return `${option === "over" ? "高于" : "低于"} ${line}${unit}`;
}

/** 一个选项写成什么。 */
export function predictionOption(
  spec: CEETournamentPredictionSpec,
  option: string,
  context: PredictionContext
): string {
  switch (spec.kind) {
    case "score":
      return scoreText(spec, option, context);
    case "winner":
      return sideName(context, spec.matchId, option);
    case "place":
      return option === "over" ? "能" : "不能";
    case "questions":
      return lineText(option, spec.line, " 题");
    case "statLine":
    case "totalLine":
      return lineText(option, spec.line, metricUnit(spec.metric));
    case "custom":
      return spec.options[Number(option)] ?? "已删除的选项";
    default:
      return nameOf(context, option);
  }
}

/** 多选组合或单项选项写成什么。 */
export function predictionChoiceText(
  spec: CEETournamentPredictionSpec,
  choice: CEETournamentBetChoice,
  context: PredictionContext
): string {
  return Array.isArray(choice)
    ? choice.map((id) => predictionOption(spec, id, context)).join(" + ")
    : predictionOption(spec, choice, context);
}

/** 开之前补一句这一项怎么猜：有哪些人、线在哪。标题里已经说清楚的为空。 */
export function predictionDetail(spec: Spec, context: PredictionContext): string {
  switch (spec.kind) {
    case "champion":
      return isLast(spec.stageId, context.view.stages) ? "选出最终冠军" : "";
    case "score": {
      const match = matchOf(context, spec.matchId);
      return match && match.bestOf > 1 ? "猜局分" : `猜分差，赢 ${spec.margin} 分以上算大胜`;
    }
    case "statTop":
    case "totalTop":
      return `从 ${spec.memberIds.length} 名选手里猜`;
    case "custom": {
      const selection = customSelection(spec);
      if (selection === "multiple") return `多选 · ${spec.options.join("、")}`;
      if (selection === "boolean") return `判断 · ${spec.options.join(" / ")}`;
      return spec.options.join("、");
    }
    case "questions":
    case "statLine":
    case "totalLine":
      return ["over", "under"]
        .map((option) => predictionOption(spec, option, context))
        .join("，或");
    default:
      return "";
  }
}

// ==================== 什么时候截止 ====================

/** 只有主办方自己出的题到点就截止；其余的跟着对局走，预定的时刻只是预计。 */
export const closesByClock = ({ kind }: Pick<CEETournamentPredictionSpec, "kind">): boolean =>
  kind === "custom";

/** 凭什么截止；`now` 是现在，用来认出过了预定的时间还没开打的。 */
export function closingText(
  { spec, closesAt }: Pick<CEETournamentPredictionView, "spec" | "closesAt">,
  now: number
): string {
  if (closesByClock(spec))
    return closesAt === null ? "由主办方截止" : `${formatMatchTime(closesAt, now)} 截止`;
  const start = "matchId" in spec ? "开打就截止" : "第一场开打就截止";
  if (closesAt === null) return start;
  return now > closesAt
    ? `${start}，还没开始`
    : `${start}，${formatPlanned("预定", closesAt, now)}`;
}

/** 不到这么久就要截止的，写得醒目些。 */
const CLOSING_SOON_MS = 3_600_000;
/** 离截止还有多久。跟着对局走的只能说个大概，过了预定的时间随时会开打。 */
export function closingWait(
  { spec, closesAt }: Pick<CEETournamentPredictionView, "spec" | "closesAt">,
  now: number
): { text: string; soon: boolean } {
  if (closesAt === null) return { text: "时间待定", soon: false };
  const left = closesAt - now;
  const soon = left <= CLOSING_SOON_MS;
  const wait = formatTournamentWait(left);
  if (closesByClock(spec)) return { text: `还有 ${wait}截止`, soon };
  return { text: left < 0 ? "随时会截止" : `约 ${wait}后截止`, soon };
}

// ==================== 推荐开哪几项 ====================

/** 猜的是同一件事，只差线画在哪里：不必再推荐一次。 */
export function predictionKey(spec: Spec): string {
  const { kind } = spec;
  switch (kind) {
    case "custom":
      return `${kind} ${spec.title}`;
    case "champion":
      return `${kind} ${spec.stageId}`;
    case "totalLine":
      return `${kind} ${spec.metric} ${spec.memberId}`;
    case "totalTop":
      return `${kind} ${spec.metric}`;
    case "statLine":
      return `${kind} ${spec.matchId} ${spec.metric} ${spec.memberId}`;
    case "statTop":
      return `${kind} ${spec.matchId} ${spec.metric}`;
    case "place":
      return `${kind} ${spec.matchId} ${spec.entrantId}`;
    default:
      return `${kind} ${spec.matchId}`;
  }
}

/** 界线取半个数，不会正好打平。 */
const half = (value: number) => Math.max(0, Math.round(value)) + 0.5;

/** 一场大约打几题：先到几分的按输家追到七成算，限时的按一题一分半。 */
export function expectedQuestions({ scoring }: CEETournamentMatchRules, bestOf: number): number {
  const { win, exactPoints } = scoring;
  // 多局制不一定打满：三局两胜平均打两局半。
  const games = bestOf === 1 ? 1 : (bestOf + 2) / 2;
  switch (win.mode) {
    case "matchPoint":
      return ((win.target / Math.max(1, exactPoints)) * 1.7 + Number(win.clinch)) * games;
    case "clock":
      return (win.minutes / 1.5) * games;
    case "questions":
      return win.count * games;
  }
}

/** 赛事结束后只有约在后面的对局还能开预测。 */
const isOver = ({ phase }: Pick<CEETournamentView, "phase">) => phase === "finished";

/** 这几个阶段的赛程里排了的对局。 */
export function matchesIn(
  { stages, matches }: Pick<CEETournamentView, "stages" | "matches">,
  stageIds: ReadonlySet<string>
) {
  const nodeIds = new Set(
    stages.flatMap(({ id, nodes }) => (stageIds.has(id) ? nodes.map((node) => node.id) : []))
  );
  return matches.filter(({ nodeId }) => nodeId !== null && nodeIds.has(nodeId));
}

export function stagePredictions(stageId: string, { view }: PredictionContext): Spec[] {
  const stage = view.stages.find(({ id }) => id === stageId);
  if (!stage || stage.format.kind === "split" || stage.status === "finished" || isOver(view))
    return [];
  // 前面几个阶段正在打的，也会左右谁能夺冠。
  const leading = matchesIn(view, ceeTournamentLineageOf(view.stages, [stageId]));
  return isLast(stageId, view.stages) && !leading.some(({ status }) => status === "live")
    ? [{ kind: "champion", stageId }]
    : [];
}

/** 这一场各方上场的选手；表演赛是每一边点名的人。 */
export function matchLineup(
  {
    entrantIds,
    exhibition,
    draft,
    substitutions,
  }: Pick<CEETournamentMatchEntry, "entrantIds" | "exhibition" | "draft" | "substitutions">,
  players: CEETournamentView["players"]
): string[][] {
  const substitutes = new Map(
    substitutions?.map(({ originalId, memberId }) => [originalId, memberId])
  );
  const actual = (id: string) => substitutes.get(id) ?? id;
  if (exhibition) return exhibition.sides.map(({ memberIds }) => memberIds.map(actual));
  const named = draft?.contest.mode === "node" ? draft.contest.memberIds : null;
  return entrantIds.map((id) =>
    players
      .filter((player) => player.id === id || player.teamId === id)
      .filter((player) => !named || named.includes(player.id))
      .map((player) => actual(player.id))
  );
}

/** 一场对局用的规则：赛事、阶段、单场逐级覆盖；挂在阶段旁边的表演赛也按那个阶段的。 */
function rulesOf(match: CEETournamentMatchEntry, { view }: PredictionContext) {
  const stage = view.stages.find(
    ({ id, nodes }) =>
      id === match.exhibition?.stageId || nodes.some((node) => node.id === match.nodeId)
  );
  return applyRules(view.rules, stage?.rules ?? {}, match.overrides);
}

export function matchPredictions(matchId: string, context: PredictionContext): Spec[] {
  const match = matchOf(context, matchId);
  if (!match || match.begun || match.status !== "waiting") return [];
  const { entrantIds, bestOf } = match;
  const rules = rulesOf(match, context);
  const lineup = matchLineup(match, context.view.players);
  const seats = lineup.flat();
  const questions = expectedQuestions(rules, bestOf);
  const node = context.view.stages
    .flatMap(({ nodes }) => nodes)
    .find(({ id }) => id === match.nodeId);
  const { win } = rules.scoring;
  const specs: Spec[] = [{ kind: "winner", matchId }];
  if (entrantIds.length === 2)
    specs.push({
      kind: "score",
      matchId,
      margin: win.mode === "matchPoint" ? Math.max(2, Math.round(win.target / 4)) : 5,
    });
  // 人多的混战逐个猜能不能晋级会刷满一屏。
  else if (node && node.up > 1 && entrantIds.length <= 4)
    for (const entrantId of entrantIds)
      specs.push({ kind: "place", matchId, entrantId, top: node.up });
  // 题数定死的一局没有悬念。
  if (win.mode !== "questions" || bestOf > 1)
    specs.push({ kind: "questions", matchId, line: half(questions) });
  if (seats.length >= 2 && seats.length <= LIMITS.predictionOptions)
    specs.push({ kind: "statTop", matchId, metric: "rating", memberIds: seats });
  for (const [memberId] of lineup.length === 2 ? lineup : [])
    if (memberId)
      specs.push({
        kind: "statLine",
        matchId,
        metric: "hits",
        memberId,
        line: half((questions * 0.4) / (seats.length / 2)),
      });
  return specs;
}

/** 整个赛事的：选手多到一项里列不下时，要主办方自己挑人。 */
export function totalPredictions({ view }: PredictionContext): Spec[] {
  const memberIds = view.players.map(({ id }) => id);
  const playing = view.matches.some(({ status }) => status === "live");
  if (
    isOver(view) ||
    playing ||
    memberIds.length < 2 ||
    memberIds.length > LIMITS.predictionOptions
  )
    return [];
  return (["rating", "hits", "push"] as const).map((metric) => ({
    kind: "totalTop",
    metric,
    memberIds,
  }));
}

export interface SuggestedGroup {
  key: string;
  /** 给哪里推荐的。 */
  name: string;
  specs: Spec[];
}
/** 挑对局时怎么写：谁对谁，是哪一场。 */
export function matchName(match: CEETournamentMatchEntry, context: PredictionContext): string {
  const names = matchEntrants(match, context.entrants).map(({ name }) => name);
  const title = locateMatch(context.view, { nodeId: null, matchId: match.id })?.title;
  return `${names.length > 2 ? `${names.length} 方混战` : names.join(" 对 ")}（${title ?? match.title}）`;
}
/** 眼下能推荐的各组：先是最近要打的对局，再是各阶段与整个赛事；`known` 里已经开了的不再列。 */
export function suggestedPredictions(
  context: PredictionContext,
  known: ReadonlySet<string>
): SuggestedGroup[] {
  const { stages, matches } = context.view;
  const groups: SuggestedGroup[] = [
    ...[...matches]
      .sort((left, right) => left.startAt - right.startAt)
      .map((match) => ({
        key: match.id,
        name: matchName(match, context),
        specs: matchPredictions(match.id, context),
      })),
    ...stages.map(({ id, name }) => ({
      key: `stage ${id}`,
      name,
      specs: stagePredictions(id, context),
    })),
    { key: "total", name: "整个赛事", specs: totalPredictions(context) },
  ];
  return groups.flatMap((group) => {
    const specs = group.specs.filter((spec) => !known.has(predictionKey(spec)));
    return specs.length ? [{ ...group, specs }] : [];
  });
}
