// ==================== 赛事通行证 ====================
// 与 CS2 Major 的竞猜同一个玩法：每个阶段挑谁出线，猜对够多就算过；过的阶段越多，硬币越高级。
// 不下注，也没有倍率；硬币等级由各阶段的结果推出来，不落库。
import { isDeepStrictEqual } from "node:util";
import {
  CEE_TOURNAMENT_COINS,
  CEE_TOURNAMENT_PURSE,
  ceeTournamentCoinTiers,
  type CEETournamentCoin,
  type CEETournamentPickem,
  type CEETournamentPickemStage,
  type CEETournamentPicks,
} from "../../shared/CEETournament";
import { replaceCEETournament } from "./CEETournamentDirectory";
import {
  ceeTournamentPredictionProblem,
  newCEETournamentPrediction,
  requireCEETournamentPredictionRoom,
  type CEETournamentPredictionState,
} from "./CEETournamentPredictions";
import type { CEETournamentPredictionRecord, CEETournamentRecord } from "./CEETournamentRecord";
import { AppError } from "../Errors";

// ---------- 主办方的设置 ----------

type PickemRecord = CEETournamentPredictionRecord & {
  spec: { kind: "pickem" } & CEETournamentPickemStage;
};
const isPickem = (prediction: CEETournamentPredictionRecord): prediction is PickemRecord =>
  prediction.spec.kind === "pickem";
const stageNameOf = (record: CEETournamentRecord, stageId: string) =>
  record.stages.find(({ id }) => id === stageId)?.name ?? "这个阶段";
const invalid = (message: string) => new AppError("INVALID_PREDICTION", message);

function requireTiers(tiers: readonly number[], stages: number): void {
  if (tiers.some((tier, index) => index > 0 && tier <= tiers[index - 1]!))
    throw invalid("越高级的硬币，要猜过的阶段得越多");
  if (tiers.at(-1)! > stages) throw invalid("升级要猜过的阶段不能多过参加竞猜的");
}
/** 已经开打的阶段，大家的选择都截止了：不能改、不能去掉，升级线也不能再动。 */
function requireUntouched(
  record: CEETournamentRecord,
  begun: readonly PickemRecord[],
  pickem: CEETournamentPickem | null
): void {
  if (begun.length === 0) return;
  if (!pickem) throw invalid("有阶段已经开打，不能再关掉赛事通行证");
  if (!isDeepStrictEqual(pickem.tiers, record.coin?.tiers))
    throw invalid("有阶段已经开打，升级的要求不能再改");
  for (const { spec } of begun) {
    const { kind: _kind, ...stage } = spec;
    if (!pickem.stages.some((entry) => isDeepStrictEqual(entry, stage)))
      throw invalid(`「${stageNameOf(record, spec.stageId)}」已经开打，不能再改`);
  }
}

/**
 * 换上整份设置，null 是关掉。只改要猜对几个的，大家已经挑的照旧；出线、全胜、全败的个数变了，
 * 挑过的对不上，那个阶段重新来过。之前作废的不再留着。
 */
export function changeCEETournamentPickem(
  record: CEETournamentRecord,
  revision: number,
  pickem: CEETournamentPickem | null,
  now: number,
  createId: () => string
): CEETournamentRecord {
  const live = record.predictions.filter(isPickem).filter(({ cancelled }) => !cancelled);
  const rest = record.predictions.filter((prediction) => !isPickem(prediction));
  const begun = live.filter(({ closed }) => closed);
  requireUntouched(record, begun, pickem);
  if (!pickem) {
    const { coin: _coin, ...others } = record;
    return replaceCEETournament(others, revision, { predictions: rest });
  }
  const { tiers, stages } = pickem;
  if (new Set(stages.map(({ stageId }) => stageId)).size < stages.length)
    throw invalid("同一个阶段只能放一次");
  // 开打之后赛制被强行改过、剩下的本来就不够升满，升级线又动不了：不比眼下更少就行。
  if (!begun.length || stages.length < live.length) requireTiers(tiers, stages.length);
  requireCEETournamentPredictionRoom(rest.length + stages.length);
  const predictions = stages.map((stage) => {
    const spec = { kind: "pickem" as const, ...stage };
    const known = live.find((entry) => entry.spec.stageId === stage.stageId);
    if (known?.closed) return known;
    const problem = ceeTournamentPredictionProblem(record, spec, now);
    if (problem) throw invalid(`「${stageNameOf(record, stage.stageId)}」：${problem}`);
    return known && isDeepStrictEqual({ ...known.spec, pass: stage.pass }, spec)
      ? { ...known, spec }
      : newCEETournamentPrediction(createId(), spec, now);
  });
  return replaceCEETournament(record, revision, {
    coin: { tiers },
    predictions: [...rest, ...predictions],
  });
}

/** 眼下的升级线；没开赛事通行证为 null。作废的阶段不算在内，赛制改动撤掉的、赛事结束时没打完的都一样。 */
export const readCEETournamentCoinTiers = (
  { coin }: Pick<CEETournamentRecord, "coin">,
  states: readonly CEETournamentPredictionState[]
): number[] | null =>
  coin
    ? ceeTournamentCoinTiers(
        coin.tiers,
        states.filter(({ prediction, status }) => isPickem(prediction) && status !== "void").length
      )
    : null;

// ---------- 各人的成绩 ----------

export interface CEETournamentPickScore {
  /** 猜对了几个；还没有结果为 null。 */
  readonly right: number | null;
  readonly passed: boolean;
}
export function scoreCEETournamentPicks(
  { prediction: { spec }, outcome }: CEETournamentPredictionState,
  { advance, perfect, winless }: CEETournamentPicks
): CEETournamentPickScore {
  if (spec.kind !== "pickem" || outcome?.status !== "settled")
    return { right: null, passed: false };
  const count = (chosen: readonly string[], actual: readonly string[]) =>
    chosen.filter((entrantId) => actual.includes(entrantId)).length;
  const right =
    count(advance, outcome.winners) +
    count(perfect, outcome.perfect) +
    count(winless, outcome.winless);
  return { right, passed: right >= spec.pass };
}
/** 猜过这么多个阶段，手里是哪种硬币、一路升上来发了多少。 */
export function mintCEETournamentCoin(
  tiers: readonly number[],
  passed: number
): { readonly coin: CEETournamentCoin; readonly reward: number } {
  const upgrades = tiers.filter((tier) => passed >= tier).length;
  return {
    coin: CEE_TOURNAMENT_COINS[upgrades]!,
    reward: CEE_TOURNAMENT_PURSE.upgrades
      .slice(0, upgrades)
      .reduce((total, amount) => total + amount, 0),
  };
}
