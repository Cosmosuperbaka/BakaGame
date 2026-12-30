// ==================== 赛事预测：开设、截止与结果 ====================
// 除了自定义的要主办方公布，能选什么、何时截止、结果如何都由赛事记录与选手数据推导，
// 赛果改判之后跟着变，不另存一份。
import { isDeepStrictEqual } from "node:util";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  CEE_TOURNAMENT_MARGINS,
  ceeTournamentMetricOf,
  ceeTournamentQuestionFloor,
  isCEETournamentAverageMetric,
  totalCEETournamentStats,
  type CEETournamentBestOf,
  type CEETournamentBetSpec,
  type CEETournamentMargin,
  type CEETournamentMatchResult,
  type CEETournamentMatchStats,
  type CEETournamentMetric,
  type CEETournamentPredictionSpec,
  type CEETournamentPredictionStatus,
} from "../../shared/CEETournament";
import { ceeTournamentLineageOf } from "../../shared/CEETournamentPlan";
import {
  ceeTournamentEntrantsOf,
  ceeTournamentFormatOf,
  ceeTournamentLineupOf,
} from "./CEETournamentArrangement";
import { cleanCEETournamentText } from "./CEETournamentDirectory";
import {
  ceeTournamentDrainAt,
  ceeTournamentPhaseOf,
  ceeTournamentParticipantIds,
  ceeTournamentScheduleOf,
  ceeTournamentStageOf,
  isCEETournamentPlayer,
  type CEETournamentMatchRecord,
  type CEETournamentPredictionRecord,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import type { CEETournamentStageState } from "./CEETournamentSchedule";
import { AppError } from "../Errors";

type Spec = CEETournamentPredictionSpec;
type SpecOf<K extends Spec["kind"]> = Extract<Spec, { kind: K }>;
/** 落在某一场对局上的几种。 */
type MatchSpec = Extract<Spec, { matchId: string }>;
/** 看选手数据的几种，有单场的也有整个赛事的。 */
type StatSpec = Extract<Spec, { metric: CEETournamentMetric }>;
/** 打完的各场数据，键是对局编号。 */
export type CEETournamentStatsByMatch = ReadonlyMap<string, CEETournamentMatchStats>;

const isBegun = ({ frozen, result }: CEETournamentMatchRecord) =>
  frozen !== null || result !== null;
const isPlaying = ({ frozen, result }: CEETournamentMatchRecord) =>
  frozen !== null && result === null;
/** 赛程里的对局；表演赛不影响名次与赛事数据。 */
const isCounted = ({ draft }: CEETournamentMatchRecord) => draft.contest.mode === "node";
const stageStateOf = (record: CEETournamentRecord, stageId: string) =>
  ceeTournamentScheduleOf(record).stages.find(({ stage }) => stage.id === stageId);
const matchOf = (record: CEETournamentRecord, matchId: string) =>
  record.matches.find((match) => match.id === matchId);
const memberIdsOf = (spec: StatSpec): readonly string[] =>
  "line" in spec ? [spec.memberId] : spec.memberIds;

/** 会影响这一项结果的对局：里面第一场还没打的一开打，预测就截止。 */
function relatedMatches(record: CEETournamentRecord, spec: Spec): CEETournamentMatchRecord[] {
  switch (spec.kind) {
    case "custom":
      return [];
    case "pickem":
    case "champion": {
      // 赛事通行证要等各方都定下来才能挑，那时上游已经打完，只看这个阶段自己。
      const stageIds =
        spec.kind === "pickem"
          ? new Set([spec.stageId])
          : ceeTournamentLineageOf(record.stages, [spec.stageId]);
      return record.matches.filter(
        (match) => isCounted(match) && stageIds.has(ceeTournamentStageOf(record, match.draft)!.id)
      );
    }
    case "totalLine":
    case "totalTop": {
      // Rating 拿全体选手当尺子，哪一场都会动到它；别的数据只看本人上场的。
      const memberIds = memberIdsOf(spec);
      return record.matches.filter(
        (match) =>
          isCounted(match) &&
          (spec.metric === "rating" ||
            ceeTournamentLineupOf(record, match).some((seat) => memberIds.includes(seat.memberId)))
      );
    }
    default:
      return record.matches.filter((match) => match.id === spec.matchId);
  }
}

/**
 * 赛事结束后仍等相关对局打完。预测只看记录，不依赖此时有没有人打开对局：
 * 开打过的留足收尾时间，没开打的只等到约定的结束时刻。
 * 自定义的不在内，一直等主办方公布。
 */
function isAbandoned(record: CEETournamentRecord, spec: Spec, now: number): boolean {
  if (spec.kind === "custom" || ceeTournamentPhaseOf(record, now) !== "finished") return false;
  return !relatedMatches(record, spec).some(
    (match) =>
      !match.result && now < (match.frozen ? ceeTournamentDrainAt(match) : match.draft.endAt)
  );
}

// ---------- 能不能开 ----------

function pickemProblem(
  { cut, perfect, winless, pass }: SpecOf<"pickem">,
  { stage, seats }: CEETournamentStageState
): string | null {
  if (cut >= seats.length) return "出线的名额要比参赛的少";
  if (stage.format.kind !== "swiss" && perfect + winless > 0) return "只有瑞士轮能猜全胜与全败";
  if (perfect > cut || winless > seats.length - cut)
    return "全胜的不能多过出线的，全败的不能多过淘汰的";
  return pass > cut + winless ? "要猜对的个数不能多过能挑的" : null;
}
function matchProblem(
  record: CEETournamentRecord,
  spec: MatchSpec,
  match: CEETournamentMatchRecord
): string | null {
  const { entrantIds } = match;
  const lineup = new Set(ceeTournamentLineupOf(record, match).map((seat) => seat.memberId));
  switch (spec.kind) {
    case "score":
      return entrantIds.length === 2 ? null : "只有两方对决能猜比分";
    case "place":
      if (!entrantIds.includes(spec.entrantId)) return "这一方不在这场对局里";
      return entrantIds.length > 2 && spec.top < entrantIds.length
        ? null
        : "只有混战能猜名次，名次还要比参赛的少";
    case "statLine":
    case "statTop":
      return memberIdsOf(spec).every((memberId) => lineup.has(memberId))
        ? null
        : "有选手不在这场对局里";
    default:
      return null;
  }
}
/** 这一项的依据还在不在：阶段、对局或选手没了，或者改得对不上了。没有问题为 null。 */
function basisProblem(record: CEETournamentRecord, spec: Spec): string | null {
  switch (spec.kind) {
    case "custom":
      return null;
    case "pickem":
    case "champion": {
      const state = stageStateOf(record, spec.stageId);
      if (!state) return "这个阶段已经不在了";
      if (state.stage.format.kind === "split") return "分组阶段不打比赛，没有可猜的";
      return spec.kind === "pickem" ? pickemProblem(spec, state) : null;
    }
    case "totalLine":
    case "totalTop": {
      const players = ceeTournamentParticipantIds(record);
      return memberIdsOf(spec).every((memberId) => players.has(memberId))
        ? null
        : "有选手已经不在名单上";
    }
    default: {
      const match = matchOf(record, spec.matchId);
      return match ? matchProblem(record, spec, match) : "这场对局已经不在了";
    }
  }
}
/** 现在开是不是太晚：已经看得出结果的、正在打的都不能开。 */
function timingProblem(record: CEETournamentRecord, spec: Spec, now: number): string | null {
  if (spec.kind === "custom") return spec.closeAt > now ? null : "截止时刻要晚于现在";
  if (isAbandoned(record, spec, now)) return "赛事已经结束，没有可猜的了";
  const related = relatedMatches(record, spec);
  const busy = related.some(isPlaying) ? "有相关的对局正在打，等它打完再开" : null;
  switch (spec.kind) {
    case "pickem":
      return related.some(isBegun) ? "这个阶段已经开打，不能再开竞猜" : null;
    case "champion":
      return firstOf(stageStateOf(record, spec.stageId)!) ? "这个阶段的头名已经决出" : busy;
    case "totalLine":
    case "totalTop":
      return busy;
    default:
      return related.some(isBegun) ? "这场对局已经开打，不能再开预测" : null;
  }
}

/** 现在开这一项有什么问题；开得了为 null。 */
export const ceeTournamentPredictionProblem = (
  record: CEETournamentRecord,
  spec: Spec,
  now: number
): string | null => basisProblem(record, spec) ?? timingProblem(record, spec, now);

const roundLine = (line: number) => Math.round(line * 100) / 100;
function cleanSpec(spec: CEETournamentBetSpec): CEETournamentBetSpec {
  if ("line" in spec) return { ...spec, line: roundLine(spec.line) };
  if (spec.kind !== "custom") return spec;
  const options = spec.options.map((option) =>
    cleanCEETournamentText(option, "选项", LIMITS.predictionOptionLength)
  );
  if (new Set(options).size !== options.length)
    throw new AppError("INVALID_PREDICTION", "有两个选项写得一样");
  if (spec.selection === "boolean" && options.length !== 2)
    throw new AppError("INVALID_PREDICTION", "判断题需要两个相反的选项");
  return {
    ...spec,
    title: cleanCEETournamentText(spec.title, "预测标题", LIMITS.predictionTitleLength),
    options,
  };
}

/** 刚开出来的一项。 */
export const newCEETournamentPrediction = (
  id: string,
  spec: Spec,
  createdAt: number
): CEETournamentPredictionRecord => ({
  id,
  spec,
  createdAt,
  closed: null,
  answer: null,
  cancelled: null,
});
export function requireCEETournamentPredictionRoom(count: number): void {
  if (count > LIMITS.predictions)
    throw new AppError("TOURNAMENT_FULL", `一个赛事最多开 ${LIMITS.predictions} 项预测`);
}
export function createCEETournamentPredictions(
  record: CEETournamentRecord,
  specs: readonly CEETournamentBetSpec[],
  now: number,
  createId: () => string
): CEETournamentRecord {
  requireCEETournamentPredictionRoom(record.predictions.length + specs.length);
  // 逐项加入再查下一项：同一批里重复的会在这里被拦下。
  return specs.reduce((current, input) => {
    const spec = cleanSpec(input);
    if (
      current.predictions.some((entry) => !entry.cancelled && isDeepStrictEqual(entry.spec, spec))
    )
      throw new AppError("PREDICTION_EXISTS", "已经开过一样的预测了");
    const problem = ceeTournamentPredictionProblem(current, spec, now);
    if (problem) throw new AppError("INVALID_PREDICTION", problem);
    const prediction = newCEETournamentPrediction(createId(), spec, now);
    return { ...current, predictions: [...current.predictions, prediction] };
  }, record);
}

// ---------- 选项 ----------

/** 几局几胜能打出的全部局分，从第一方大胜排到第二方大胜。 */
function gameScores(bestOf: CEETournamentBestOf): string[] {
  const target = (bestOf + 1) / 2;
  const losses = Array.from({ length: target }, (_, index) => index);
  return [
    ...losses.map((lost) => `${target}-${lost}`),
    ...losses.map((lost) => `${lost}-${target}`).reverse(),
  ];
}
/** 还可能拿到一个阶段第几名的各方；还空着的席位去上游里找谁可能坐进来。 */
function contendersOf(
  record: CEETournamentRecord,
  stageId: string,
  rank: number,
  known = new Map<string, ReadonlySet<string>>()
): ReadonlySet<string> {
  const key = `${stageId} ${rank}`;
  const seen = known.get(key);
  if (seen) return seen;
  const { seats, run } = stageStateOf(record, stageId)!;
  // 已经落进某一批的，名次只会在那一批里。
  const ranges = new Map(run.ranges);
  let taken = 0;
  for (const { size, entrants } of run.batches) {
    for (const entrantId of entrants) ranges.set(entrantId, [taken + 1, taken + size]);
    taken += size;
  }
  const found = new Set<string>();
  for (const { entrantId, from } of seats) {
    if (entrantId === null) {
      const upstream = from && contendersOf(record, from.stageId, from.rank, known);
      for (const id of upstream ?? []) found.add(id);
      continue;
    }
    const [best, worst] = ranges.get(entrantId) ?? [1, seats.length];
    if (best <= rank && rank <= worst) found.add(entrantId);
  }
  known.set(key, found);
  return found;
}
function currentOptions(record: CEETournamentRecord, spec: Spec): string[] {
  switch (spec.kind) {
    case "pickem":
      return stageStateOf(record, spec.stageId)!.seats.flatMap(({ entrantId }) => entrantId ?? []);
    case "champion":
      return [...contendersOf(record, spec.stageId, 1)];
    case "winner":
      return matchOf(record, spec.matchId)!.entrantIds;
    case "score": {
      const { bestOf } = ceeTournamentFormatOf(record, matchOf(record, spec.matchId)!);
      return bestOf > 1 ? gameScores(bestOf) : [...CEE_TOURNAMENT_MARGINS];
    }
    case "statTop":
    case "totalTop":
      return spec.memberIds;
    case "custom":
      return spec.options.map((_, index) => String(index));
    default:
      return ["over", "under"];
  }
}
/** 候选定下来没有：赛事通行证要各方都到齐，头名至少要有两方可选。 */
function isReady(record: CEETournamentRecord, spec: Spec, options: readonly string[]): boolean {
  if (spec.kind === "pickem")
    return options.length === stageStateOf(record, spec.stageId)!.seats.length;
  return spec.kind !== "champion" || options.length > 1;
}

// ---------- 截止 ----------

const isClosed = ({ spec, closed }: CEETournamentPredictionRecord, now: number): boolean =>
  closed !== null || (spec.kind === "custom" && now >= spec.closeAt);
const closing = (
  record: CEETournamentRecord,
  prediction: CEETournamentPredictionRecord,
  at: number
): CEETournamentPredictionRecord => ({
  ...prediction,
  closed: prediction.closed ?? { at, options: currentOptions(record, prediction.spec) },
});

/** 标题与选项里会提到的各方与选手。 */
function namesOf(record: CEETournamentRecord, spec: Spec, options: readonly string[]) {
  const match = "matchId" in spec ? matchOf(record, spec.matchId) : undefined;
  if (match && !("metric" in spec)) return ceeTournamentEntrantsOf(record, match);
  const mentioned = new Set("metric" in spec ? memberIdsOf(spec) : options);
  return [...record.teams, ...record.members.map(({ id, label }) => ({ id, name: label }))]
    .filter(({ id }) => mentioned.has(id))
    .map(({ id, name }) => ({ id, name }));
}
/** 这一项猜的是哪里。 */
function placeOf(record: CEETournamentRecord, spec: Spec): string {
  if ("stageId" in spec) return stageStateOf(record, spec.stageId)!.stage.name;
  if (!("matchId" in spec)) return "整个赛事";
  const { draft } = matchOf(record, spec.matchId)!;
  const stage = ceeTournamentStageOf(record, draft);
  // 主办方起的名字里常常已经写着阶段。
  return stage && !draft.title.includes(stage.name)
    ? `${stage.name} · ${draft.title}`
    : draft.title;
}
function cancelReason(after: CEETournamentRecord, spec: Spec): string {
  if ("stageId" in spec) {
    const cause = basisProblem(after, spec) === null ? "参赛的换了人" : "赛制改过";
    return spec.kind === "pickem" ? `${cause}，这一项对不上了` : `${cause}，押的已退回`;
  }
  if (!("matchId" in spec)) return "有选手离开了名单，押的已退回";
  return matchOf(after, spec.matchId) ? "对局改了安排，押的已退回" : "对局取消了，押的已退回";
}
/** 依据已经不在了：按改动之前的样子截止，抄下名字，押的全部退回。 */
function cancelling(
  before: CEETournamentRecord,
  after: CEETournamentRecord,
  prediction: CEETournamentPredictionRecord,
  now: number
): CEETournamentPredictionRecord {
  const { spec } = prediction;
  const closed = closing(before, prediction, now);
  return {
    ...closed,
    cancelled: {
      note: cancelReason(after, spec),
      place: placeOf(before, spec),
      names: namesOf(before, spec, closed.closed!.options),
    },
  };
}

/** 场上是哪些人。表演赛各边的编号按次序给，换了人编号也不变，所以要看站在各边的是谁。 */
const rivalsOf = ({ draft: { contest }, entrantIds }: CEETournamentMatchRecord) =>
  contest.mode === "node" ? entrantIds : contest.sides.map((side) => [...side.memberIds].sort());
/** 对局换了对手，或改了局数、能猜的比分跟着变了：之前押的对不上现在这一场。 */
function isRearranged(
  before: CEETournamentRecord,
  after: CEETournamentRecord,
  spec: Spec
): boolean {
  if (!("matchId" in spec)) return false;
  const [old, current] = [before, after].map((record) => matchOf(record, spec.matchId));
  if (!old || !current) return false;
  return !(
    isDeepStrictEqual(rivalsOf(old), rivalsOf(current)) &&
    isDeepStrictEqual(currentOptions(before, spec), currentOptions(after, spec))
  );
}

/** 这个阶段与它的各个上游里都坐着谁。 */
const seatedOf = (record: CEETournamentRecord, stageId: string): ReadonlySet<string> =>
  new Set(
    [...ceeTournamentLineageOf(record.stages, [stageId])].flatMap((id) =>
      stageStateOf(record, id)!.seats.flatMap(({ entrantId }) => entrantId ?? [])
    )
  );
/**
 * 截止之后参赛的换了人：当时能选的被撤下，或当时已经出局的又回来了。
 * 截止时还空着的席位，后来才填上人的不算。
 */
function isReseated(
  before: CEETournamentRecord,
  after: CEETournamentRecord,
  { spec, closed }: CEETournamentPredictionRecord
): boolean {
  if (!closed || !("stageId" in spec)) return false;
  const earlier = seatedOf(before, spec.stageId);
  const current = seatedOf(after, spec.stageId);
  return (
    closed.options.some((id) => earlier.has(id) && !current.has(id)) ||
    currentOptions(after, spec).some((id) => !closed.options.includes(id) && earlier.has(id))
  );
}

/**
 * 记录换成新的一份时顺带处理预测：相关对局里有一场开打、或直接有了赛果，就截止；
 * 依据已经不在、或对局换了安排的，有人参加过就作废留着，没有就撤掉。
 * 换了安排但还没截止、也没人参加的，照新的安排接着开。
 */
export function syncCEETournamentPredictions(
  before: CEETournamentRecord,
  after: CEETournamentRecord,
  now: number,
  isJoined: (predictionId: string) => boolean
): CEETournamentRecord {
  if (after.predictions.length === 0) return after;
  const begun = new Set(before.matches.filter(isBegun).map(({ id }) => id));
  const isFresh = (match: CEETournamentMatchRecord) => isBegun(match) && !begun.has(match.id);
  const fresh = after.matches.some(isFresh);
  const predictions = after.predictions.flatMap((prediction) => {
    if (prediction.cancelled) return [prediction];
    const joined = isJoined(prediction.id);
    const outdated =
      basisProblem(after, prediction.spec) !== null ||
      ((joined || prediction.closed) && isRearranged(before, after, prediction.spec)) ||
      isReseated(before, after, prediction);
    if (outdated) return joined ? [cancelling(before, after, prediction, now)] : [];
    return fresh && !prediction.closed && relatedMatches(after, prediction.spec).some(isFresh)
      ? // 能选什么看开打之前：直接裁定赛果时，出局的那一方当时也还在选项里。
        [closing(before, prediction, now)]
      : [prediction];
  });
  const same =
    predictions.length === after.predictions.length &&
    predictions.every((entry, index) => entry === after.predictions[index]);
  return same ? after : { ...after, predictions };
}

/** 主办方要动的一项。赛事通行证的各阶段只跟着整份设置走，不能单独截止或删掉。 */
function requirePrediction(
  record: CEETournamentRecord,
  predictionId: string
): CEETournamentPredictionRecord {
  const prediction = record.predictions.find((entry) => entry.id === predictionId);
  if (!prediction) throw new AppError("PREDICTION_NOT_FOUND", "这一项预测已经删掉了");
  if (prediction.spec.kind === "pickem")
    throw new AppError("INVALID_PREDICTION", "赛事通行证要在它自己的设置里改");
  return prediction;
}
const patchPrediction = (
  record: CEETournamentRecord,
  prediction: CEETournamentPredictionRecord
): CEETournamentRecord => ({
  ...record,
  predictions: record.predictions.map((entry) => (entry.id === prediction.id ? prediction : entry)),
});

export function closeCEETournamentPrediction(
  record: CEETournamentRecord,
  predictionId: string,
  now: number
): CEETournamentRecord {
  const prediction = requirePrediction(record, predictionId);
  if (isClosed(prediction, now)) throw new AppError("PREDICTION_CLOSED", "这一项已经截止了");
  return patchPrediction(record, closing(record, prediction, now));
}
/** 公布或撤回自定义预测的结果。公布时还没截止的，一并截止。 */
export function answerCEETournamentPrediction(
  record: CEETournamentRecord,
  predictionId: string,
  answer: CEETournamentPredictionRecord["answer"],
  now: number
): CEETournamentRecord {
  const prediction = requirePrediction(record, predictionId);
  const { spec } = prediction;
  if (spec.kind !== "custom")
    throw new AppError("INVALID_PREDICTION", "这一项由系统按赛果结算，不用公布");
  const options = currentOptions(record, spec);
  if (answer?.winners.some((option) => !options.includes(option)))
    throw new AppError("INVALID_PREDICTION", "公布的结果不在选项里");
  if (answer && new Set(answer.winners).size !== answer.winners.length)
    throw new AppError("INVALID_PREDICTION", "公布的结果里有重复的选项");
  if (spec.selection === "boolean" && answer && answer.winners.length > 1)
    throw new AppError("INVALID_PREDICTION", "判断题只能公布一个正确答案");
  const closed = closing(record, prediction, Math.min(now, spec.closeAt));
  return patchPrediction(record, { ...(answer ? closed : prediction), answer });
}
export function removeCEETournamentPrediction(
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  predictionId: string
): CEETournamentRecord {
  const prediction = requirePrediction(record, predictionId);
  if (outcomeOf(record, stats, prediction))
    throw new AppError("PREDICTION_SETTLED", "这一项已经有结果了，不能再删");
  return {
    ...record,
    predictions: record.predictions.filter((entry) => entry !== prediction),
  };
}

// ---------- 结果 ----------

export interface CEETournamentPredictionOutcome {
  /** void：作废，押的全部退回，原因写在 note。 */
  readonly status: Extract<CEETournamentPredictionStatus, "settled" | "void">;
  readonly winners: readonly string[];
  /** 赛事通行证里全胜与全败的各方。 */
  readonly perfect: readonly string[];
  readonly winless: readonly string[];
  readonly note: string | null;
}
const settled = (
  winners: readonly string[],
  rest: Partial<CEETournamentPredictionOutcome> = {}
): CEETournamentPredictionOutcome => ({
  status: "settled",
  winners,
  perfect: [],
  winless: [],
  note: null,
  ...rest,
});
const voided = (note: string): CEETournamentPredictionOutcome => ({
  ...settled([]),
  status: "void",
  note,
});
const refunded = (reason: string) => voided(`${reason}，押的都退回`);

/** 阶段的头名，并列的都算；还没决出为 null。 */
function firstOf({ run }: CEETournamentStageState): readonly string[] | null {
  const [first] = run.batches;
  return first && !first.loose && first.entrants.length === first.size ? first.entrants : null;
}
function pickemOutcome(
  { cut }: SpecOf<"pickem">,
  { status, run }: CEETournamentStageState
): CEETournamentPredictionOutcome | null {
  if (status !== "finished") return null;
  const idsOf = (rows: typeof run.table) => rows.map(({ entrantId }) => entrantId);
  return settled(
    run.order.slice(0, cut).map((entrantId) => entrantId!),
    {
      perfect: idsOf(run.table.filter((row) => row.outcome === "advanced" && row.losses === 0)),
      winless: idsOf(run.table.filter((row) => row.outcome === "eliminated" && row.wins === 0)),
    }
  );
}

const besideLine = (value: number, line: number) =>
  value === line ? refunded("正好等于界线") : settled([value > line ? "over" : "under"]);
function marginOf(
  { games: [game] }: CEETournamentMatchResult,
  margin: number
): CEETournamentMargin {
  const { scores, extra } = game!;
  if (extra) return "overtime";
  const lead = scores[0]! - scores[1]!;
  const wide = Math.abs(lead) >= margin;
  if (lead > 0) return wide ? "wide1" : "narrow1";
  return wide ? "wide2" : "narrow2";
}
/** 一名选手的某项数据；没有出过手的不在里面。 */
type Values = ReadonlyMap<string, number>;
/** `ranked` 是够格排名次的人：题数太少的不能靠平均数赢。 */
function compareStats(
  spec: StatSpec,
  values: Values,
  ranked: (memberId: string) => boolean = () => true
): CEETournamentPredictionOutcome {
  const memberIds = memberIdsOf(spec);
  if (!memberIds.every((memberId) => values.has(memberId)))
    return refunded("有选手没有上场，或一次都没猜过");
  if ("line" in spec) return besideLine(values.get(spec.memberId)!, spec.line);
  const rivals = memberIds.filter(ranked);
  if (rivals.length === 0) return refunded("能选的人题数都太少，排不了名次");
  const best = Math.max(...rivals.map((memberId) => values.get(memberId)!));
  return settled(rivals.filter((memberId) => values.get(memberId) === best));
}
/** 由打出来的比分与数据定的几项，改判动不了它们。 */
function playedOutcome(
  spec: Exclude<MatchSpec, { kind: "winner" | "place" }>,
  { frozen }: CEETournamentMatchRecord,
  result: CEETournamentMatchResult,
  played: CEETournamentMatchStats | undefined
): CEETournamentPredictionOutcome {
  if (spec.kind === "score")
    return settled([frozen!.bestOf > 1 ? result.wins.join("-") : marginOf(result, spec.margin)]);
  if (!played) return refunded("没有这一场的数据");
  return spec.kind === "questions"
    ? besideLine(played.questions, spec.line)
    : compareStats(spec, matchValues(played, spec.metric));
}
const matchValues = ({ lines }: CEETournamentMatchStats, metric: CEETournamentMetric): Values =>
  new Map(lines.map((line) => [line.memberId, ceeTournamentMetricOf(line, line.rating, metric)]));
/** 整个赛事的合计里比；按平均算的几项，与数据页用同一个题数门槛。 */
function compareTotals(
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  spec: StatSpec
): CEETournamentPredictionOutcome {
  const counted = record.matches.filter(isCounted).flatMap(({ id }) => stats.get(id) ?? []);
  const totals = new Map(totalCEETournamentStats(counted).map((row) => [row.memberId, row]));
  const floor = isCEETournamentAverageMetric(spec.metric)
    ? ceeTournamentQuestionFloor([...totals.values()])
    : 0;
  return compareStats(
    spec,
    new Map(
      [...totals].map(([memberId, { stats: total, rating }]) => [
        memberId,
        ceeTournamentMetricOf(total, rating, spec.metric),
      ])
    ),
    (memberId) => totals.get(memberId)!.stats.questions >= floor
  );
}

/** 同一场的几项写同一句：看结果的人只读一遍，就知道哪些跟着变、哪些不变。 */
const RERULED = "这一场改判了：谁赢和名次按新赛果算，比分和数据仍按打出来的算";

function matchOutcome(
  spec: MatchSpec,
  match: CEETournamentMatchRecord,
  stats: CEETournamentStatsByMatch
): CEETournamentPredictionOutcome | null {
  const { result } = match;
  if (!result) return null;
  if (!result.completed) return voided("这一场没打完就裁定了，押的都退回");
  // 打完之后改判只换名次：猜胜负与名次的按新赛果，比分、题数与选手数据仍是打出来的那些。
  const reruled = result.reason === "awarded";
  const ranked = { note: reruled ? RERULED : null };
  switch (spec.kind) {
    case "winner":
      return settled(result.ranking[0]!, ranked);
    case "place": {
      const batch = result.ranking.findIndex((entry) => entry.includes(spec.entrantId));
      const above = result.ranking.slice(0, batch).flat().length;
      return settled([above < spec.top ? "over" : "under"], ranked);
    }
    default: {
      const outcome = playedOutcome(spec, match, result, stats.get(match.id));
      return reruled && outcome.status === "settled" ? { ...outcome, note: RERULED } : outcome;
    }
  }
}
function outcomeOf(
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  { spec, answer, cancelled }: CEETournamentPredictionRecord
): CEETournamentPredictionOutcome | null {
  if (cancelled) return voided(cancelled.note);
  switch (spec.kind) {
    case "custom":
      if (!answer) return null;
      return answer.winners.length > 0
        ? settled(answer.winners, { note: answer.note })
        : voided(answer.note ?? "主办方作废了这一项，押的都退回");
    case "pickem":
      return pickemOutcome(spec, stageStateOf(record, spec.stageId)!);
    case "champion": {
      const first = firstOf(stageStateOf(record, spec.stageId)!);
      return first && settled(first);
    }
    case "totalLine":
    case "totalTop":
      return ceeTournamentScheduleOf(record).finished ? compareTotals(record, stats, spec) : null;
    default:
      return matchOutcome(spec, matchOf(record, spec.matchId)!, stats);
  }
}

// ---------- 此刻的样子 ----------

export interface CEETournamentPredictionState {
  readonly prediction: CEETournamentPredictionRecord;
  readonly status: CEETournamentPredictionStatus;
  /** 截止时刻；还没截止的是预计时刻，对局还没安排为 null。 */
  readonly closesAt: number | null;
  readonly options: readonly string[];
  readonly outcome: CEETournamentPredictionOutcome | null;
}
function closesAtOf(
  record: CEETournamentRecord,
  { spec, closed }: CEETournamentPredictionRecord
): number | null {
  if (closed) return closed.at;
  if (spec.kind === "custom") return spec.closeAt;
  const starts = relatedMatches(record, spec)
    .filter((match) => !isBegun(match))
    .map((match) => match.draft.startAt);
  return starts.length > 0 ? Math.min(...starts) : null;
}
export function readCEETournamentPrediction(
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  prediction: CEETournamentPredictionRecord,
  now: number
): CEETournamentPredictionState {
  const { spec, closed } = prediction;
  const options = closed?.options ?? currentOptions(record, spec);
  const found =
    outcomeOf(record, stats, prediction) ??
    (isAbandoned(record, spec, now) ? refunded("赛事结束时还没有结果") : null);
  const outcome =
    found?.status === "settled" && !found.winners.some((winner) => options.includes(winner))
      ? refunded("结果不在当时能选的选项里")
      : found;
  const status =
    outcome?.status ??
    (isClosed(prediction, now) ? "closed" : isReady(record, spec, options) ? "open" : "waiting");
  return { prediction, status, closesAt: closesAtOf(record, prediction), options, outcome };
}

/** 截止了、还等着主办方公布结果的自定义预测有几项。 */
export const countUnansweredCEETournamentPredictions = (
  record: CEETournamentRecord,
  now: number
): number =>
  record.predictions.filter(
    (prediction) =>
      prediction.spec.kind === "custom" && !prediction.answer && isClosed(prediction, now)
  ).length;

/** 此刻还能参加的有几项。没截止的都还没有结果，不必去算。 */
export const countOpenCEETournamentPredictions = (
  record: CEETournamentRecord,
  now: number
): number =>
  record.predictions.filter(
    (prediction) =>
      !isClosed(prediction, now) &&
      !isAbandoned(record, prediction.spec, now) &&
      isReady(record, prediction.spec, currentOptions(record, prediction.spec))
  ).length;

// ---------- 谁能押什么 ----------

/** 判断一个人能押什么要知道的两件事：他是名单上的谁，能不能管理赛事。 */
export interface CEETournamentGambler {
  readonly memberId: string | null;
  readonly manage: boolean;
}

/** 一个人在这场对局里属于哪一方；没上场的队友也算，不相干为 null。 */
function sideOf(
  record: CEETournamentRecord,
  match: CEETournamentMatchRecord,
  memberId: string
): string | null {
  const seat = ceeTournamentLineupOf(record, match).find((entry) => entry.memberId === memberId);
  return seat?.entrantId ?? ownEntrant(record, memberId, match.entrantIds);
}
function ownEntrant(
  record: CEETournamentRecord,
  memberId: string,
  entrantIds: readonly string[]
): string | null {
  const member = record.members.find((entry) => entry.id === memberId);
  if (!member || !isCEETournamentPlayer(member)) return null;
  return entrantIds.find((id) => id === member.id || id === member.teamId) ?? null;
}
function representedChampions(
  record: CEETournamentRecord,
  memberId: string,
  options: readonly string[]
): string[] | null {
  const own = ownEntrant(record, memberId, options);
  const represented = new Set(own === null ? [] : [own]);
  for (const match of record.matches) {
    if (
      match.draft.contest.mode !== "node" ||
      !match.substitutions?.some((entry) => entry.memberId === memberId)
    )
      continue;
    const seat = ceeTournamentLineupOf(record, match).find((entry) => entry.memberId === memberId);
    if (seat && options.includes(seat.entrantId)) represented.add(seat.entrantId);
  }
  // 同时代表了多方时，押任何一方都可能和另一方的利益冲突。
  return represented.size === 0 ? null : represented.size === 1 ? [...represented] : [];
}
/**
 * 这个人只能选哪几项，空的就是不能参加；没有限制为 null。选手只能押自己赢，
 * 自己上场的比分、名次与数据都不能押；自定义预测由主办方公布结果，能管理赛事的人不能押。
 */
export function limitCEETournamentPrediction(
  record: CEETournamentRecord,
  { prediction: { spec, cancelled }, options }: CEETournamentPredictionState,
  { memberId, manage }: CEETournamentGambler
): string[] | null {
  if (cancelled) return null;
  if (spec.kind === "custom") return manage ? [] : null;
  if (memberId === null || spec.kind === "pickem") return null;
  if (spec.kind === "champion") return representedChampions(record, memberId, options);
  if (spec.kind === "totalLine" || spec.kind === "totalTop")
    return memberIdsOf(spec).includes(memberId) ? [] : null;
  const side = sideOf(record, matchOf(record, spec.matchId)!, memberId);
  if (side === null) return null;
  return spec.kind === "winner" ? [side] : [];
}

/**
 * 名单或安排变了之后，这一注还能不能留着。已经有结果的、已经开打的不再追究：
 * 开打之后换队的左右不了那一场，也不能借此把快输掉的本金拿回来。
 */
export function isCEETournamentBetKept(
  record: CEETournamentRecord,
  state: CEETournamentPredictionState,
  gambler: CEETournamentGambler,
  option: string
): boolean {
  const { spec } = state.prediction;
  if (state.outcome || ("matchId" in spec && isBegun(matchOf(record, spec.matchId)!))) return true;
  return limitCEETournamentPrediction(record, state, gambler)?.includes(option) ?? true;
}
