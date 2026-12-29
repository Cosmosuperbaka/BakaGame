import type {
  CEETournamentBetChoice,
  CEETournamentCombinationPool,
  CEETournamentPicks,
  CEETournamentPredictionView,
  CEETournamentStageView,
  CEETournamentWalletView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_PURSE as PURSE, ceeTournamentPayout } from "@bakagame/shared/values";
import type { BetPrediction } from "./Predictions";

// ==================== 「立刻捡钱」：参加的人这边 ====================

type Prediction = BetPrediction;
type Wallet = CEETournamentWalletView;
export type Bet = Wallet["bets"][number];

const totalOf = ({ options }: Pick<Prediction, "options">) =>
  options.reduce((sum, { pool }) => sum + pool, 0);

/** 一个选项此刻的行情：倍率、占了池子的几成、几个人押。 */
export interface OptionOdds {
  id: string;
  odds: number;
  share: number;
  backers: number;
}
export function optionOdds(prediction: Pick<Prediction, "options">): OptionOdds[] {
  const total = totalOf(prediction);
  return prediction.options.map(({ id, pool, backers }) => ({
    id,
    backers,
    odds: total / pool,
    share: pool / total,
  }));
}
/** 两位小数；十倍以上一位就够看。 */
export const oddsText = (odds: number) => odds.toFixed(odds < 10 ? 2 : 1);

export const choiceIds = (option: CEETournamentBetChoice): readonly string[] =>
  Array.isArray(option) ? option : [option];

/** 对齐服务端 validChoice：单选与判断不能传数组，多选必须传去重且均在候选里的非空数组。 */
export function isChoiceValid(
  { options, combinations }: Pick<Prediction, "options" | "combinations">,
  option: CEETournamentBetChoice
): boolean {
  const known = new Set(options.map(({ id }) => id));
  if (!Array.isArray(option)) return !combinations && known.has(option);
  return (
    !!combinations &&
    option.length > 0 &&
    new Set(option).size === option.length &&
    option.every((id) => known.has(id))
  );
}

/** 与 Server/src/shared/CEETournamentValues.ts 的 ceeTournamentCombinationKey 等价；待 Values.ts re-export 后可直接改回引用。 */
export const combinationKey = (options: readonly string[]): string =>
  [...options].sort((a, b) => Number(a) - Number(b)).join(",");

/** 两组选择是否指向同一注（多选忽略勾选先后）。 */
export const isSameChoice = (
  left: CEETournamentBetChoice,
  right: CEETournamentBetChoice
): boolean =>
  Array.isArray(left) && Array.isArray(right)
    ? combinationKey(left) === combinationKey(right)
    : left === right;

/** 多选题每个选项被几个人选进过组合，以及占总参与人数的比例。 */
export interface MultipleOptionStat {
  id: string;
  backers: number;
  share: number;
}
export function multipleOptionStats(
  prediction: Pick<Prediction, "options" | "backers">
): MultipleOptionStat[] {
  return prediction.options.map(({ id, backers }) => ({
    id,
    backers,
    share: prediction.backers > 0 ? backers / prediction.backers : 0,
  }));
}

/** 某个多选组合眼下的总押注与即时倍率（含底池）。 */
export function combinationStanding(
  pool: CEETournamentCombinationPool,
  options: readonly string[]
): { staked: number; odds: number } {
  const staked = pool.stakes[combinationKey(options)] ?? 0;
  return { staked, odds: Math.max(1, pool.total / (PURSE.seed + staked)) };
}

/** 再押 `stake` 后押中一共派回多少。自己押进去的也会压低倍率，多选按与服务端一致的整组底池规则算。 */
export function expectedPayout(
  prediction: Pick<Prediction, "options" | "combinations">,
  option: CEETournamentBetChoice,
  held: number,
  stake: number
): number {
  if (Array.isArray(option)) {
    if (!prediction.combinations || option.length === 0) return held + stake;
    return ceeTournamentPayout(held + stake, {
      total: prediction.combinations.total + stake,
      own: PURSE.seed + (prediction.combinations.stakes[combinationKey(option)] ?? 0) + stake,
      winners: 1,
    });
  }
  const pool = prediction.options.find(({ id }) => id === option)?.pool ?? 0;
  return ceeTournamentPayout(held + stake, {
    total: totalOf(prediction) + stake,
    own: pool + stake,
    winners: 1,
  });
}

/** 押下之后的倍率：派回的除以押进去的。 */
export const expectedOdds = (payout: number, staked: number): number =>
  staked > 0 ? payout / staked : 1;

/** 本人在这一项上的处境：押了哪一项（或哪一组），还能押哪几项，为什么不能。 */
export function betStanding(
  prediction: Prediction,
  wallet: Wallet | null
): { bet: Bet | null; allowed: ReadonlySet<string>; reason: string | null } {
  const { id, spec, status, options } = prediction;
  const placed = wallet?.bets.find(({ predictionId }) => predictionId === id) ?? null;
  // 押过的选项后来没了，那一注已经退回，可以重新押。
  const kept = placed && isChoiceValid(prediction, placed.option) ? placed : null;
  const bet = status === "open" ? kept : placed;
  if (status !== "open") return { bet, allowed: new Set(), reason: null };
  const limit = wallet?.limits[id];
  const allowed = bet ? choiceIds(bet.option) : (limit ?? options.map((option) => option.id));
  const reason = () => {
    if (!limit || bet) return null;
    if (limit.length) return "这一场有你，只能押自己这一方";
    return spec.kind === "custom"
      ? "结果由主办方公布，能管理赛事的人不能押"
      : "结果和你有关，不能押";
  };
  return { bet, allowed: new Set(allowed), reason: reason() };
}

/** 快捷的几档，押不起的不列；最后总有「全部」。 */
export const stakePresets = (balance: number): number[] =>
  [PURSE.minStake, 50, 100, 300].filter((stake) => stake < balance);
/** 填的押多少有什么问题；可以押为 null。 */
export function stakeProblem(stake: number, balance: number): string | null {
  if (!Number.isInteger(stake) || stake < PURSE.minStake) return `至少押 ${PURSE.minStake}`;
  return stake > balance ? `余额只有 ${balance}` : null;
}

// ---------- 怎么摆 ----------

/** 同一场、同一个阶段的摆在一起。 */
export interface MarketGroup {
  key: string;
  matchId: string | null;
  predictions: Prediction[];
}
function groupKey({ id, spec }: Prediction): string {
  if ("matchId" in spec) return spec.matchId;
  if ("stageId" in spec) return `stage ${spec.stageId}`;
  return spec.kind === "custom" ? `custom ${id}` : "total";
}
/** 按给的次序归组，组也按第一次出现的次序排。 */
export function groupPredictions(predictions: readonly Prediction[]): MarketGroup[] {
  const groups = new Map<string, MarketGroup>();
  for (const prediction of predictions) {
    const key = groupKey(prediction);
    const matchId = "matchId" in prediction.spec ? prediction.spec.matchId : null;
    const group = groups.get(key) ?? { key, matchId, predictions: [] };
    group.predictions.push(prediction);
    groups.set(key, group);
  }
  return [...groups.values()];
}
/** 最先截止的一组在最前；还说不准什么时候截止的在最后。 */
export function marketGroups(predictions: readonly Prediction[]): MarketGroup[] {
  const closing = ({ predictions: rows }: MarketGroup) =>
    Math.min(...rows.map(({ closesAt }) => closesAt ?? Infinity));
  // 两组都说不准时相减得 NaN，按没有先后算。
  return groupPredictions(predictions).sort((left, right) => closing(left) - closing(right) || 0);
}
/** 一组里好几项写着同一句说明时，提到这一组开头只写一遍；没有为 null。 */
export function sharedNote(predictions: readonly Pick<Prediction, "note">[]): string | null {
  const notes = predictions.flatMap(({ note }) => note ?? []);
  return notes.find((note, index) => notes.indexOf(note) !== index) ?? null;
}

/** open 可以参加；closed 等结果；settled 有结果或作废，新的在前。 */
export type BetShelf = "open" | "closed" | "settled";
export const shelfOf = ({ status }: Pick<Prediction, "status">): BetShelf => {
  if (status === "waiting" || status === "open") return "open";
  return status === "closed" ? "closed" : "settled";
};
export const betIds = (wallet: Wallet | null): ReadonlySet<string> =>
  new Set(wallet?.bets.map(({ predictionId }) => predictionId));

// ---------- 赛事通行证 ----------

export type PickTray = keyof CEETournamentPicks;
export const NO_PICKS: CEETournamentPicks = { perfect: [], advance: [], winless: [] };
export const PICK_TRAY_TEXT: Record<PickTray, string> = {
  perfect: "全胜出线",
  advance: "出线",
  winless: "全败出局",
};
/** 每一格能放几个；放不了的不列。 */
export const pickTrays = (spec: {
  cut: number;
  perfect: number;
  winless: number;
}): { tray: PickTray; count: number }[] =>
  [
    { tray: "perfect" as const, count: spec.perfect },
    { tray: "advance" as const, count: spec.cut - spec.perfect },
    { tray: "winless" as const, count: spec.winless },
  ].filter(({ count }) => count > 0);

const same = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((id) => right.includes(id));
export const samePicks = (left: CEETournamentPicks, right: CEETournamentPicks): boolean =>
  same(left.perfect, right.perfect) &&
  same(left.advance, right.advance) &&
  same(left.winless, right.winless);

export const withoutPick = (picks: CEETournamentPicks, id: string): CEETournamentPicks => ({
  perfect: picks.perfect.filter((entry) => entry !== id),
  advance: picks.advance.filter((entry) => entry !== id),
  winless: picks.winless.filter((entry) => entry !== id),
});
/** 已经不在候选里的去掉。 */
export function keepPicks(
  picks: CEETournamentPicks,
  options: readonly { id: string }[]
): CEETournamentPicks {
  const known = new Set(options.map(({ id }) => id));
  const keep = (ids: readonly string[]) => ids.filter((id) => known.has(id));
  return {
    perfect: keep(picks.perfect),
    advance: keep(picks.advance),
    winless: keep(picks.winless),
  };
}

/** 不到这么多人时，一两个人就能差出十几个百分点，直接写几个人。 */
const PERCENT_FROM = 10;
/** 候选底下写有多少人猜他出线；还没有人猜过这一项时不写。 */
export function pickShareText(backers: number, total: number): string | null {
  if (!total) return null;
  if (!backers) return "没人选";
  return total < PERCENT_FROM
    ? `${backers} 人选了`
    : `${Math.round((backers / total) * 100)}% 的人选了`;
}

type Swiss = Pick<CEETournamentStageView, "format" | "nodes">;
/** 每一格怎样才算对，照瑞士轮的胜负数写。 */
export function trayRule(
  tray: PickTray,
  stage: Swiss | undefined,
  spec: { perfect: number }
): string {
  if (tray === "advance") return spec.perfect ? "晋级就算对，全胜也算" : "晋级就算对";
  if (stage?.format.kind !== "swiss") return "";
  const { wins, losses } = stage.format;
  return tray === "perfect" ? `要 ${wins} 胜 0 负才算对` : `要 0 胜 ${losses} 负才算对`;
}

/** 首轮同一场里最多有几方能全胜（或全败）；挑得比这还多的那几场，一定对不全。 */
export function pickClashes(
  tray: PickTray,
  picked: readonly string[],
  stage: Swiss | undefined
): { ids: string[]; most: number }[] {
  if (tray === "advance" || !stage) return [];
  return stage.nodes.flatMap(({ round, slots, up }) => {
    const ids = slots.flatMap(({ entrantId }) =>
      entrantId && picked.includes(entrantId) ? [entrantId] : []
    );
    const most = tray === "perfect" ? up : slots.length - up;
    return round === 1 && ids.length > most ? [{ ids, most }] : [];
  });
}

/** 猜对了没有：全胜与全败要正好是，出线的只要出线就算。 */
export const pickHit = (
  {
    winners,
    perfect,
    winless,
  }: Pick<CEETournamentPredictionView, "winners" | "perfect" | "winless">,
  tray: PickTray,
  id: string
): boolean => ({ advance: winners, perfect, winless })[tray].includes(id);

type Trays = readonly { tray: PickTray; count: number }[];
const roomIn = (trays: Trays, picks: CEETournamentPicks) =>
  trays.filter(({ tray, count }) => picks[tray].length < count).map(({ tray }) => tray);
/** 接下来往哪一格放：先放正选着的，满了顺着往下找；都满了为 null。 */
export function nextTray(
  trays: Trays,
  picks: CEETournamentPicks,
  chosen: PickTray | null
): PickTray | null {
  const room = roomIn(trays, picks);
  return chosen && room.includes(chosen) ? chosen : (room[0] ?? null);
}
