import type {
  CEETournamentBetSpec,
  CEETournamentMatchEntry,
  CEETournamentBetMetric,
  CEETournamentPredictionView,
  CEETournamentStageView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS, CEE_TOURNAMENT_PURSE } from "@bakagame/shared/values";
import {
  isLast,
  matchLineup,
  type BetPrediction,
  type CustomSelection,
  type PredictionContext,
  type PredictionKind,
} from "./Predictions";

// ==================== 自己加一项预测 ====================

type Spec = CEETournamentBetSpec;

/** 填表时各种类共用一份，换种类时填过的都还在；哪几项用得上由种类决定。 */
export interface PredictionDraft {
  kind: PredictionKind;
  stageId: string | null;
  matchId: string | null;
  entrantId: string | null;
  memberId: string | null;
  /** 选人的几种；没动过为 null，即能选的都在内。 */
  memberIds: string[] | null;
  metric: CEETournamentBetMetric;
  line: string;
  margin: number;
  top: number;
  title: string;
  /** 自定义题的作答方式：切换时各自草稿互不覆盖。 */
  selection: CustomSelection;
  /** 一行一个，供单选与多选使用。 */
  options: string;
  /** 判断题固定两个相反选项。 */
  booleanOptions: readonly [string, string];
  closeAt: number;
}
export const PREDICTION_KIND_TEXT: Record<PredictionKind, string> = {
  winner: "谁会赢",
  score: "比分",
  place: "能不能进前几名",
  questions: "一共打几题",
  statLine: "一名选手这一场的数据",
  statTop: "这一场谁的数据最高",
  champion: "最终冠军 / 阶段第一",
  totalLine: "一名选手整个赛事的数据",
  totalTop: "整个赛事谁的数据最高",
  custom: "自己出题",
};
export const PREDICTION_KINDS = Object.keys(PREDICTION_KIND_TEXT) as PredictionKind[];
const MATCH_KINDS: readonly PredictionKind[] = [
  "winner",
  "score",
  "place",
  "questions",
  "statLine",
  "statTop",
];

export const predictionDraft = (closeAt: number): PredictionDraft => ({
  kind: "winner",
  stageId: null,
  matchId: null,
  entrantId: null,
  memberId: null,
  memberIds: null,
  metric: "hits",
  line: "",
  margin: 5,
  top: 1,
  title: "",
  selection: "single",
  options: "",
  booleanOptions: ["是", "否"],
  closeAt,
});

// ---------- 能选哪些对象 ----------

/** 还没开打的对局；比分只有一对一能猜，名次只有混战能猜。 */
function openMatches(kind: PredictionKind, { view }: PredictionContext): CEETournamentMatchEntry[] {
  if (!MATCH_KINDS.includes(kind)) return [];
  return view.matches.filter(({ begun, result, entrantIds: { length } }) => {
    if (begun || result) return false;
    return kind === "score" ? length === 2 : kind !== "place" || length > 2;
  });
}
function openStages(kind: PredictionKind, { view }: PredictionContext): CEETournamentStageView[] {
  return kind === "champion"
    ? view.stages.filter(({ format, status }) => format.kind !== "split" && status !== "finished")
    : [];
}

export interface PredictionChoices {
  matches: CEETournamentMatchEntry[];
  stages: CEETournamentStageView[];
  match: CEETournamentMatchEntry | undefined;
  stage: CEETournamentStageView | undefined;
  entrantId: string | undefined;
  /** 能选的选手，与选中的那一位。 */
  memberIds: string[];
  memberId: string | undefined;
}
/** 眼下能选的对象，与填着的那一个；填的已经不能选了就落到第一个。 */
export function predictionChoices(
  draft: PredictionDraft,
  context: PredictionContext
): PredictionChoices {
  const { kind } = draft;
  const matches = openMatches(kind, context);
  const stages = openStages(kind, context);
  const match = matches.find(({ id }) => id === draft.matchId) ?? matches[0];
  const total = kind === "totalLine" || kind === "totalTop";
  const { players } = context.view;
  const memberIds = total
    ? players.map(({ id }) => id)
    : match
      ? matchLineup(match, players).flat()
      : [];
  const pick = (ids: readonly string[], wanted: string | null) =>
    ids.find((id) => id === wanted) ?? ids[0];
  const defaultStage = stages.find(({ id }) => isLast(id, context.view.stages)) ?? stages[0];
  return {
    matches,
    stages,
    match,
    stage: stages.find(({ id }) => id === draft.stageId) ?? defaultStage,
    entrantId: pick(match?.entrantIds ?? [], draft.entrantId),
    memberIds,
    memberId: pick(memberIds, draft.memberId),
  };
}
/** 「谁最高」眼下选上的人：没动过就是全部，超过上限时先不替主办方挑。 */
export const chosenMembers = (
  { memberIds: chosen }: PredictionDraft,
  { memberIds }: PredictionChoices
): string[] =>
  chosen === null
    ? memberIds.length > LIMITS.predictionOptions
      ? []
      : memberIds
    : memberIds.filter((id) => chosen.includes(id));

// ---------- 填好没有 ----------

type Result = { spec: Spec; problem: null } | { spec: null; problem: string };
const wrong = (problem: string): Result => ({ spec: null, problem });
const right = (spec: Spec): Result => ({ spec, problem: null });

/** 界线最多两位小数；没填或填错为 null。 */
export function parseLine(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const line = Number(trimmed);
  return line <= LIMITS.predictionLine ? line : null;
}

function customSpec(
  { title, selection, options, booleanOptions, closeAt }: PredictionDraft,
  now: number
): Result {
  if (!title.trim()) return wrong("写下要猜什么");
  if (selection === "boolean") {
    const pair = booleanOptions.map((entry) => entry.trim()) as [string, string];
    if (!pair[0] || !pair[1]) return wrong("判断题需要两个相反的选项");
    if (pair.some((entry) => entry.length > LIMITS.predictionOptionLength))
      return wrong(`选项最长 ${LIMITS.predictionOptionLength} 个字`);
    if (pair[0] === pair[1]) return wrong("有两个选项写得一样");
    if (closeAt <= now) return wrong("截止时刻要晚于现在");
    return right({
      kind: "custom",
      selection: "boolean",
      title: title.trim(),
      options: pair,
      closeAt,
    });
  }
  const lines = options
    .split("\n")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (lines.length < 2) return wrong("至少要有两个选项");
  if (lines.length > LIMITS.predictionOptions)
    return wrong(`最多 ${LIMITS.predictionOptions} 个选项`);
  if (lines.some((entry) => entry.length > LIMITS.predictionOptionLength))
    return wrong(`选项最长 ${LIMITS.predictionOptionLength} 个字`);
  if (new Set(lines).size !== lines.length) return wrong("有两个选项写得一样");
  if (closeAt <= now) return wrong("截止时刻要晚于现在");
  return right({
    kind: "custom",
    selection,
    title: title.trim(),
    options: lines,
    closeAt,
  });
}
/** 选手数据的四种：单场的带上对局，整个赛事的不带。 */
function statSpec(draft: PredictionDraft, choices: PredictionChoices): Result {
  const { kind, metric } = draft;
  const matchId = choices.match?.id ?? "";
  if (kind === "statTop" || kind === "totalTop") {
    const memberIds = chosenMembers(draft, choices);
    if (memberIds.length < 2) return wrong("至少选两名选手");
    if (memberIds.length > LIMITS.predictionOptions)
      return wrong(`最多选 ${LIMITS.predictionOptions} 名选手`);
    return right(
      kind === "statTop" ? { kind, matchId, metric, memberIds } : { kind, metric, memberIds }
    );
  }
  const line = parseLine(draft.line);
  const { memberId } = choices;
  if (!memberId) return wrong("眼下没有能选的选手");
  if (line === null) return wrong("界线要填一个数，最多两位小数");
  return right(
    kind === "statLine"
      ? { kind, matchId, metric, memberId, line }
      : { kind: "totalLine", metric, memberId, line }
  );
}
function matchSpec(draft: PredictionDraft, choices: PredictionChoices): Result {
  const { match, entrantId } = choices;
  if (!match) return wrong("眼下没有能猜的对局，先去安排一场");
  const matchId = match.id;
  switch (draft.kind) {
    case "winner":
      return right({ kind: "winner", matchId });
    case "score":
      return right({ kind: "score", matchId, margin: draft.margin });
    case "place":
      return entrantId && draft.top < match.entrantIds.length
        ? right({ kind: "place", matchId, entrantId, top: draft.top })
        : wrong("名次要比参赛的少");
    case "questions": {
      const line = parseLine(draft.line);
      return line === null
        ? wrong("界线要填一个数，最多两位小数")
        : right({ kind: "questions", matchId, line });
    }
    default:
      return statSpec(draft, choices);
  }
}
export function predictionSpec(
  draft: PredictionDraft,
  choices: PredictionChoices,
  now: number
): Result {
  switch (draft.kind) {
    case "custom":
      return customSpec(draft, now);
    case "champion":
      return choices.stage
        ? right({ kind: "champion", stageId: choices.stage.id })
        : wrong("眼下没有能猜的阶段");
    case "totalLine":
    case "totalTop":
      return statSpec(draft, choices);
    default:
      return matchSpec(draft, choices);
  }
}

// ---------- 已经开的 ----------

export const PREDICTION_GROUPS = ["answer", "open", "closed", "settled"] as const;
export type PredictionGroup = (typeof PREDICTION_GROUPS)[number];
/** 自己出的题截止之后，结果要主办方来公布，排在最前。 */
export function predictionGroup({
  spec,
  status,
}: Pick<CEETournamentPredictionView, "spec" | "status">): PredictionGroup {
  if (status === "settled" || status === "void") return "settled";
  if (status !== "closed") return "open";
  return spec.kind === "custom" ? "answer" : "closed";
}
/** 大家一共押进去多少，每个选项预先垫的底不算。多选按组合彩池累加。 */
export const predictionStakes = ({
  options,
  combinations,
}: Pick<BetPrediction, "options" | "combinations">): number =>
  combinations
    ? Object.values(combinations.stakes).reduce((sum, stake) => sum + stake, 0)
    : options.reduce((sum, { pool }) => sum + pool - CEE_TOURNAMENT_PURSE.seed, 0);
