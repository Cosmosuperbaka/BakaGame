// ==================== 赛事预测：钱包 ====================
// 库里只存一个人捡过几次钱、押了什么。余额、彩池、派彩与奖励都由预测此刻的结果推出来：
// 赛果改判、预测作废之后自动跟着重算，不用逐人冲正。
import { Type as t, type Static } from "@sinclair/typebox";
import {
  CEE_TOURNAMENT_PURSE as PURSE,
  CEETournamentIdSchema,
  CEETournamentPicksSchema,
  ceeTournamentPayout,
  tournamentStrict as strict,
  type CEETournamentPicks,
} from "../../shared/CEETournament";
import { beijingDay } from "../BeijingDay";
import {
  isCEETournamentBetKept,
  readCEETournamentPrediction,
  type CEETournamentGambler,
  type CEETournamentPredictionState,
  type CEETournamentStatsByMatch,
} from "./CEETournamentPredictions";
import type { CEETournamentRecord } from "./CEETournamentRecord";
import { AppError } from "../Errors";

const text = t.String({ minLength: 1 });
const BetSchema = t.Object(
  { predictionId: CEETournamentIdSchema, option: text, stake: t.Integer({ minimum: 1 }) },
  strict
);
export const CEETournamentWalletSchema = t.Object(
  {
    /** 最近一次参加时的昵称，列在财富榜上。 */
    name: text,
    /** 捡过几次钱，以及最近一次是哪一天（北京时间）。 */
    claims: t.Integer({ minimum: 0 }),
    claimedOn: t.Union([text, t.Null()]),
    bets: t.Array(BetSchema),
    picks: t.Array(
      t.Object({ predictionId: CEETournamentIdSchema, picks: CEETournamentPicksSchema }, strict)
    ),
  },
  strict
);
export type CEETournamentWallet = Static<typeof CEETournamentWalletSchema>;
type Bet = Static<typeof BetSchema>;

export const blankCEETournamentWallet = (name: string): CEETournamentWallet => ({
  name,
  claims: 0,
  claimedOn: null,
  bets: [],
  picks: [],
});

/** 有没有人押过、或挑过这一项。 */
export const isCEETournamentPredictionJoined = (
  wallets: ReadonlyMap<string, CEETournamentWallet>,
  predictionId: string
): boolean =>
  [...wallets.values()].some(({ bets, picks }) =>
    [...bets, ...picks].some((entry) => entry.predictionId === predictionId)
  );

// ---------- 彩池 ----------

export interface CEETournamentPool {
  /** 押在这个选项上的总额，含底池；出线竞猜不下注，恒为 0。 */
  amount: number;
  backers: number;
}
export interface CEETournamentMarketEntry extends CEETournamentPredictionState {
  /** 键是选项，次序同选项。 */
  readonly pools: ReadonlyMap<string, CEETournamentPool>;
  /** 几个人参加了。 */
  backers: number;
}
/** 全部预测此刻的状态与彩池，次序同记录。 */
export type CEETournamentMarket = ReadonlyMap<string, CEETournamentMarketEntry>;

export function openCEETournamentMarket(
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  wallets: ReadonlyMap<string, CEETournamentWallet>,
  now: number
): CEETournamentMarket {
  const market = new Map(
    record.predictions.map((prediction): [string, CEETournamentMarketEntry] => {
      const state = readCEETournamentPrediction(record, stats, prediction, now);
      const amount = prediction.spec.kind === "pickem" ? 0 : PURSE.seed;
      const pools = new Map(state.options.map((option) => [option, { amount, backers: 0 }]));
      return [prediction.id, { ...state, pools, backers: 0 }];
    })
  );
  const back = (predictionId: string, options: readonly string[], stake: number) => {
    const entry = market.get(predictionId);
    const pools = options.flatMap((option) => entry?.pools.get(option) ?? []);
    if (!entry || pools.length === 0) return;
    entry.backers += 1;
    for (const pool of pools) {
      pool.amount += stake;
      pool.backers += 1;
    }
  };
  for (const { bets, picks } of wallets.values()) {
    for (const { predictionId, option, stake } of bets) back(predictionId, [option], stake);
    for (const { predictionId, picks: chosen } of picks)
      back(predictionId, [...chosen.advance, ...chosen.perfect], 0);
  }
  return market;
}

/**
 * 这一注派回多少：押错为 0，作废或选项没了退回本金，还没有结果为 null。
 */
function payoutOf(
  { outcome, pools }: CEETournamentMarketEntry,
  { option, stake }: Bet
): number | null {
  const own = pools.get(option);
  if (!own || outcome?.status === "void") return stake;
  if (!outcome) return null;
  if (!outcome.winners.includes(option)) return 0;
  const winners = outcome.winners.filter((winner) => pools.has(winner)).length;
  const total = [...pools.values()].reduce((sum, { amount }) => sum + amount, 0);
  return ceeTournamentPayout(stake, { total, own: own.amount, winners });
}
/** 出线竞猜得了多少；还没有结果为 null。 */
function rewardOf(
  { outcome }: CEETournamentMarketEntry,
  { advance, perfect, winless }: CEETournamentPicks
): number | null {
  if (!outcome) return null;
  const right = (chosen: readonly string[], actual: readonly string[]) =>
    chosen.filter((entrantId) => actual.includes(entrantId)).length;
  return (
    PURSE.advance * right(advance, outcome.winners) +
    PURSE.streak * (right(perfect, outcome.perfect) + right(winless, outcome.winless))
  );
}

// ---------- 余额 ----------

/** 由钱包与市场推出来的一份账。 */
export interface CEETournamentPurse {
  readonly balance: number;
  /** 押出去还没有结果的。 */
  readonly staked: number;
  readonly bets: ReadonlyArray<Bet & { readonly payout: number | null }>;
  readonly picks: ReadonlyArray<
    CEETournamentWallet["picks"][number] & { readonly reward: number | null }
  >;
  /** 有结果的下注里押中了几注；退回的不算。 */
  readonly won: number;
  readonly settled: number;
}
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function readCEETournamentPurse(
  market: CEETournamentMarket,
  wallet: CEETournamentWallet
): CEETournamentPurse {
  // 预测删掉之后，押在上面的就当没有过。
  const bets = wallet.bets.flatMap((bet) => {
    const entry = market.get(bet.predictionId);
    if (!entry) return [];
    const decided = entry.outcome?.status === "settled" && entry.pools.has(bet.option);
    return [{ bet: { ...bet, payout: payoutOf(entry, bet) }, decided }];
  });
  const picks = wallet.picks.flatMap((pick) => {
    const entry = market.get(pick.predictionId);
    return entry ? [{ ...pick, reward: rewardOf(entry, pick.picks) }] : [];
  });
  const decided = bets.filter((entry) => entry.decided);
  return {
    balance:
      PURSE.start +
      PURSE.daily * wallet.claims +
      sum(bets.map(({ bet }) => (bet.payout ?? 0) - bet.stake)) +
      sum(picks.map(({ reward }) => reward ?? 0)),
    staked: sum(bets.map(({ bet }) => (bet.payout === null ? bet.stake : 0))),
    bets: bets.map(({ bet }) => bet),
    picks,
    won: decided.filter(({ bet }) => bet.payout! > 0).length,
    settled: decided.length,
  };
}

export interface CEETournamentRankedPurse {
  readonly name: string;
  readonly purse: CEETournamentPurse;
  readonly worth: number;
  /** 身家一样的名次也一样。 */
  readonly rank: number;
}
/** 按身家排的财富榜，键是账号编号。 */
export function rankCEETournamentPurses(
  market: CEETournamentMarket,
  wallets: ReadonlyMap<string, CEETournamentWallet>
): Map<string, CEETournamentRankedPurse> {
  const rows = [...wallets]
    .map(([accountId, wallet]) => {
      const purse = readCEETournamentPurse(market, wallet);
      return { accountId, name: wallet.name, purse, worth: purse.balance + purse.staked };
    })
    .sort((left, right) => right.worth - left.worth || right.purse.won - left.purse.won);
  let rank = 0;
  let worth = Infinity;
  return new Map(
    rows.map(({ accountId, ...row }, index) => {
      if (row.worth < worth) rank = index + 1;
      worth = row.worth;
      return [accountId, { ...row, rank }];
    })
  );
}

// ---------- 下注、竞猜与捡钱 ----------

/**
 * 名单或安排变了之后，把不该再留的注撤掉，本金随之回到余额：选手只能押自己赢，
 * 先押了再编进对面也不行。`gamblerOf` 给出一个账号在赛事里是谁。返回改过的钱包。
 */
export function releaseCEETournamentBets(
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  wallets: ReadonlyMap<string, CEETournamentWallet>,
  gamblerOf: (accountId: string) => CEETournamentGambler,
  now: number
): Map<string, CEETournamentWallet> {
  const states = new Map<string, CEETournamentPredictionState>();
  const stateOf = (predictionId: string) => {
    const prediction = record.predictions.find((entry) => entry.id === predictionId);
    if (!prediction) return null;
    const state =
      states.get(predictionId) ?? readCEETournamentPrediction(record, stats, prediction, now);
    states.set(predictionId, state);
    return state;
  };
  const changed = new Map<string, CEETournamentWallet>();
  for (const [accountId, wallet] of wallets) {
    const gambler = gamblerOf(accountId);
    if (gambler.memberId === null && !gambler.manage) continue;
    const bets = wallet.bets.filter(({ predictionId, option }) => {
      const state = stateOf(predictionId);
      return !state || isCEETournamentBetKept(record, state, gambler, option);
    });
    if (bets.length < wallet.bets.length) changed.set(accountId, { ...wallet, bets });
  }
  return changed;
}

function requireOpen(market: CEETournamentMarket, predictionId: string): CEETournamentMarketEntry {
  const entry = market.get(predictionId);
  if (!entry) throw new AppError("PREDICTION_NOT_FOUND", "这一项预测已经删掉了");
  if (entry.status === "waiting")
    throw new AppError("PREDICTION_CLOSED", "候选还没定下来，晚点再来");
  if (entry.status !== "open") throw new AppError("PREDICTION_CLOSED", "这一项已经截止了");
  return entry;
}
/** 换上改过的一条，顺带清掉押在已删预测上的。 */
const replaceEntry = <T extends { readonly predictionId: string }>(
  market: CEETournamentMarket,
  entries: readonly T[],
  predictionId: string,
  entry: T | null
): T[] => [
  ...entries.filter(
    (known) => known.predictionId !== predictionId && market.has(known.predictionId)
  ),
  ...(entry ? [entry] : []),
];

/** 押一注。`allowed` 是这个人只能选的几项，没有限制为 null。 */
export function betCEETournament(
  market: CEETournamentMarket,
  wallet: CEETournamentWallet,
  { predictionId, option, stake }: Bet,
  allowed: readonly string[] | null
): CEETournamentWallet {
  const { prediction, pools } = requireOpen(market, predictionId);
  if (prediction.spec.kind === "pickem" || !pools.has(option))
    throw new AppError("INVALID_BET", "没有这个选项，请重新选择");
  if (allowed && !allowed.includes(option))
    throw new AppError(
      "BET_NOT_ALLOWED",
      allowed.length > 0 ? "你在这一场里，只能押自己这一方" : "这一项的结果与你有关，不能押"
    );
  const placed = wallet.bets.find((bet) => bet.predictionId === predictionId);
  // 原来押的选项已经不在了，那一注算退回，可以重新押。
  const kept = placed && pools.has(placed.option) ? placed : null;
  if (kept && kept.option !== option)
    throw new AppError("BET_PLACED", "这一项已经押了别的，只能加注，不能改押");
  if (stake > readCEETournamentPurse(market, wallet).balance)
    throw new AppError("BALANCE_SHORT", "余额不够，明天再来捡点钱");
  const bet = { predictionId, option, stake: (kept?.stake ?? 0) + stake };
  return { ...wallet, bets: replaceEntry(market, wallet.bets, predictionId, bet) };
}

/** 保存出线竞猜；一个都没挑就等于不参加。 */
export function pickCEETournament(
  market: CEETournamentMarket,
  wallet: CEETournamentWallet,
  predictionId: string,
  picks: CEETournamentPicks
): CEETournamentWallet {
  const { prediction, pools } = requireOpen(market, predictionId);
  const { spec } = prediction;
  if (spec.kind !== "pickem") throw new AppError("INVALID_PICKS", "这一项要下注，不是挑选");
  const { advance, perfect, winless } = picks;
  const chosen = [...advance, ...perfect, ...winless];
  if (new Set(chosen).size !== chosen.length || !chosen.every((id) => pools.has(id)))
    throw new AppError("INVALID_PICKS", "同一方只能挑一次，也要是这个阶段里的");
  if (
    advance.length > spec.cut - spec.perfect ||
    perfect.length > spec.perfect ||
    winless.length > spec.winless
  )
    throw new AppError("INVALID_PICKS", "挑得太多了");
  const entry = chosen.length > 0 ? { predictionId, picks } : null;
  return { ...wallet, picks: replaceEntry(market, wallet.picks, predictionId, entry) };
}

export const canClaimCEETournament = ({ claimedOn }: CEETournamentWallet, now: number): boolean =>
  claimedOn !== beijingDay(now);
export function claimCEETournament(wallet: CEETournamentWallet, now: number): CEETournamentWallet {
  if (!canClaimCEETournament(wallet, now))
    throw new AppError("ALREADY_CLAIMED", "今天已经捡过了，明天再来");
  return { ...wallet, claims: wallet.claims + 1, claimedOn: beijingDay(now) };
}
