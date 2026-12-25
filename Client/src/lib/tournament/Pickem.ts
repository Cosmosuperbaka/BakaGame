import type {
  CEETournamentCoin,
  CEETournamentPickem,
  CEETournamentPickemStage,
  CEETournamentPredictionSpec,
  CEETournamentPredictionsView,
  CEETournamentPredictionView,
  CEETournamentStageView,
  CEETournamentView,
  CEETournamentWalletView,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_COINS as COINS,
  CEE_TOURNAMENT_PURSE as PURSE,
  ceeTournamentCoinTiers,
} from "@bakagame/shared/values";
import { isLast, matchesIn } from "./Predictions";

// ==================== 赛事通行证 ====================
// 每个阶段挑谁出线，猜对够多就算过；过的阶段越多，硬币越高级。

export type PickemSpec = Extract<CEETournamentPredictionSpec, { kind: "pickem" }>;
export type PickemPrediction = CEETournamentPredictionView & { spec: PickemSpec };
const isPickem = (prediction: CEETournamentPredictionView): prediction is PickemPrediction =>
  prediction.spec.kind === "pickem";
/** 有阶段开打之后，大家照着现在的要求在猜：不能关掉，升级线也不能再动。 */
export const isPickemLocked = (predictions: readonly CEETournamentPredictionView[]): boolean =>
  predictions.filter(isPickem).some(({ status }) => status === "closed" || status === "settled");

/** 参加竞猜的各阶段，按赛制图上的次序；阶段已经不在的排最后。 */
export function pickemStages(
  predictions: readonly CEETournamentPredictionView[],
  stages: readonly Pick<CEETournamentStageView, "id">[]
): PickemPrediction[] {
  const order = new Map(stages.map(({ id }, index) => [id, index]));
  const at = ({ spec, cancelled }: PickemPrediction) =>
    cancelled ? stages.length : (order.get(spec.stageId) ?? stages.length);
  return predictions.filter(isPickem).sort((left, right) => at(left) - at(right));
}

export const COIN_TEXT: Record<CEETournamentCoin, string> = {
  bronze: "铜币",
  silver: "银币",
  gold: "金币",
  diamond: "钻石币",
};
export const isBetterCoin = (coin: CEETournamentCoin, than: CEETournamentCoin): boolean =>
  COINS.indexOf(coin) > COINS.indexOf(than);

export interface CoinStep {
  coin: CEETournamentCoin;
  /** 过几个阶段就有；铜币是 0，参加就有。 */
  need: number;
  /** 升上来发多少积分。 */
  reward: number;
}
/** 从铜币起，每种硬币怎么来。作废的阶段不算在内。 */
export const coinSteps = (
  tiers: readonly number[],
  predictions: readonly PickemPrediction[]
): CoinStep[] => [
  { coin: COINS[0], need: 0, reward: 0 },
  ...ceeTournamentCoinTiers(
    tiers,
    predictions.filter(({ status }) => status !== "void").length
  ).map((need, index) => ({ coin: COINS[index + 1]!, need, reward: PURSE.upgrades[index]! })),
];

export type OwnPick = CEETournamentWalletView["picks"][number];
export const ownPickOf = (
  wallet: Pick<CEETournamentWalletView, "picks"> | null,
  { id }: Pick<PickemPrediction, "id">
): OwnPick | undefined => wallet?.picks.find(({ predictionId }) => predictionId === id);

/** 接下来怎么办：还差几个阶段、能不能再升。 */
export function coinHint(
  steps: readonly CoinStep[],
  predictions: readonly PickemPrediction[],
  wallet: Pick<CEETournamentWalletView, "coin" | "picks">
): string {
  if (predictions.every(({ status }) => status === "void")) return "眼下没有能挑的阶段";
  // 还有机会过的：没截止的，与截止了、自己挑过的。
  const hopeful = predictions.filter(
    (prediction) =>
      ["open", "waiting"].includes(prediction.status) ||
      (prediction.status === "closed" && ownPickOf(wallet, prediction))
  ).length;
  const { coin, picks } = wallet;
  if (!coin) return hopeful ? "挑好一个阶段存下来，就有一枚铜币" : "都截止了，这次没赶上";
  const next = steps.find((step) => isBetterCoin(step.coin, coin));
  if (!next) return "已经是最高级的硬币";
  const missing = next.need - picks.filter(({ passed }) => passed).length;
  const name = COIN_TEXT[next.coin];
  return hopeful < missing ? `剩下的阶段不够升到${name}了` : `再过 ${missing} 个阶段，升到${name}`;
}

/** 先看哪一个阶段：能挑的，其次正在打的，再是等人选的；都打完了看最后一个。 */
export const currentPickem = (
  predictions: readonly PickemPrediction[]
): PickemPrediction | undefined => {
  const at = (wanted: CEETournamentPredictionView["status"]) =>
    predictions.find(({ status }) => status === wanted);
  return at("open") ?? at("closed") ?? at("waiting") ?? predictions.at(-1);
};

// ---------- 主办方的设置 ----------

type Seated = Pick<CEETournamentStageView, "id" | "seats">;
type Entered = Pick<CEETournamentStageView, "entries">;
/** 后面的阶段接走了前几名；没接、或全都接走了分不出谁出线的为 null。 */
export function advancingOf({ id, seats }: Seated, stages: readonly Entered[]): number | null {
  const taken = new Set(
    stages.flatMap(({ entries }) =>
      entries.flatMap((entry) =>
        entry.kind === "ranks" && entry.stageId === id ? entry.ranks : []
      )
    )
  );
  let cut = 0;
  while (taken.has(cut + 1)) cut += 1;
  return cut > 0 && cut < seats.length ? cut : null;
}
/** 瑞士轮里一场没输、一场没赢的各有几方；和出线、淘汰的就是同一批人时不必另猜。 */
function sweeps({ format, seats }: CEETournamentStageView, cut: number) {
  if (format.kind !== "swiss") return { perfect: 0, winless: 0 };
  const { size, up, down, wins, losses } = format;
  const count = (share: number, times: number, among: number) => {
    const swept = Math.floor(seats.length * (share / size) ** times);
    return swept < among ? swept : 0;
  };
  return {
    perfect: count(up, wins, cut),
    winless: count(down, losses, seats.length - cut),
  };
}

/** 能放进竞猜的阶段：要打比赛，至少两方。 */
export const pickableStages = ({ stages }: Pick<CEETournamentView, "stages">) =>
  stages.filter(({ format, seats }) => format.kind !== "split" && seats.length > 1);
/** 这个阶段有没有哪一场开打过、或直接裁定了：之后就不能再放进来，也不能改。 */
export const isStageBegun = (
  view: Pick<CEETournamentView, "stages" | "matches">,
  stageId: string
): boolean =>
  matchesIn(view, new Set([stageId])).some(({ begun, result }) => begun || result !== null);

/** 一共要挑几个。 */
export const pickCount = ({ cut, winless }: Pick<PickemSpec, "cut" | "winless">) => cut + winless;
/** 换了名额之后，其余几项跟着压到填得下。 */
export function fitPickemStage(
  stage: CEETournamentPickemStage,
  seats: number
): CEETournamentPickemStage {
  const perfect = Math.min(stage.perfect, stage.cut);
  const winless = Math.min(stage.winless, seats - stage.cut);
  return {
    ...stage,
    perfect,
    winless,
    pass: Math.min(stage.pass, pickCount({ cut: stage.cut, winless })),
  };
}
/** 默认的设法：有去处的照实际出线几方来，决出最后名次的猜四强或冠军；猜对一半算过。 */
export function defaultPickemStage(
  stage: CEETournamentStageView,
  stages: readonly CEETournamentStageView[]
): CEETournamentPickemStage {
  const seats = stage.seats.length;
  const last = seats >= 8 ? 4 : 1;
  const cut =
    advancingOf(stage, stages) ?? (isLast(stage.id, stages) ? last : Math.floor(seats / 2));
  const extra = sweeps(stage, cut);
  return {
    stageId: stage.id,
    cut,
    ...extra,
    pass: Math.ceil(pickCount({ cut, winless: extra.winless }) / 2),
  };
}
/** 默认的升级线：三等分，全过才是钻石币；阶段少的只有前几级。 */
export const defaultTiers = (stages: number): number[] =>
  stages < 3
    ? Array.from({ length: Math.max(1, stages) }, (_, index) => index + 1)
    : [Math.round(stages / 3), Math.round((stages * 2) / 3), stages];
/** 放进或去掉阶段之后的升级线：没动过的照默认重算；动过的留着，够不着的往下压，少的级补上。 */
export function fitTiers(tiers: readonly number[], before: number, after: number): number[] {
  const fresh = defaultTiers(after);
  if (`${tiers}` === `${defaultTiers(before)}`) return fresh;
  const fitted: number[] = [];
  for (const [index, tier] of fresh.entries()) {
    const most = Math.max(1, after) - (fresh.length - 1 - index);
    fitted.push(Math.max((fitted[index - 1] ?? 0) + 1, Math.min(tiers[index] ?? tier, most)));
  }
  return fitted;
}
/**
 * 眼下存着的设置；没开为 null。改赛制去掉过阶段、最高一级够不着了的，还能改就先压到够得着：
 * 不然每一级都被上下两级夹住，哪个都调不动，也存不下。
 */
export function pickemOf({
  coin,
  predictions,
}: Pick<CEETournamentPredictionsView, "coin" | "predictions">): CEETournamentPickem | null {
  if (!coin) return null;
  const stages = predictions
    .filter(isPickem)
    .filter(({ cancelled }) => !cancelled)
    .map(({ spec: { stageId, cut, perfect, winless, pass } }) => ({
      stageId,
      cut,
      perfect,
      winless,
      pass,
    }));
  const short = coin.tiers.at(-1)! > stages.length && !isPickemLocked(predictions);
  return {
    tiers: short ? fitTiers(coin.tiers, stages.length, stages.length) : coin.tiers,
    stages,
  };
}
