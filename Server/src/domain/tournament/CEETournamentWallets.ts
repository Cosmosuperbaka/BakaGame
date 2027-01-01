// ==================== 赛事预测：钱包 ====================
// 库里只存一个人捡过几次钱、押了什么。余额、彩池、派彩与奖励都由预测此刻的结果推出来：
// 赛果改判、预测作废之后自动跟着重算，不用逐人冲正。
import { Type as t, type Static } from "@sinclair/typebox";
import {
  CEE_TOURNAMENT_PURSE as PURSE,
  CEETournamentBetChoiceSchema,
  CEETournamentIdSchema,
  CEETournamentPicksSchema,
  ceeTournamentBetLimitReason,
  ceeTournamentCombinationKey,
  ceeTournamentCombinationPayout,
  ceeTournamentPayout,
  tournamentStrict as strict,
  type CEETournamentBetChoice,
  type CEETournamentCoin,
  type CEETournamentCombinationPool,
  type CEETournamentPicks,
} from "../../shared/CEETournament";
import { beijingDay } from "../BeijingDay";
import {
  mintCEETournamentCoin,
  readCEETournamentCoinTiers,
  scoreCEETournamentPicks,
  type CEETournamentPickScore,
} from "./CEETournamentPickem";
import {
  isCEETournamentBetKept,
  readCEETournamentPrediction,
  type CEETournamentGambler,
  type CEETournamentPredictionState,
  type CEETournamentStatsByMatch,
} from "./CEETournamentPredictions";
import {
  ceeTournamentPhaseOf,
  ceeTournamentScheduleOf,
  type CEETournamentRecord,
} from "./CEETournamentRecord";
import { AppError } from "../Errors";

const text = t.String({ minLength: 1 });
const BetSchema = t.Object(
  {
    predictionId: CEETournamentIdSchema,
    option: CEETournamentBetChoiceSchema,
    stake: t.Integer({ minimum: 1 }),
  },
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
  /** 押在这个选项上的总额，含底池；赛事通行证不下注，恒为 0。 */
  amount: number;
  backers: number;
}
export interface CEETournamentMarketEntry extends CEETournamentPredictionState {
  /** 键是选项，次序同选项。 */
  readonly pools: ReadonlyMap<string, CEETournamentPool>;
  readonly combinations?: CEETournamentCombinationPool;
  /** 几个人参加了。 */
  backers: number;
}
export interface CEETournamentMarket {
  /** 全部预测此刻的状态与彩池，次序同记录。 */
  readonly entries: ReadonlyMap<string, CEETournamentMarketEntry>;
  /** 赛事通行证眼下的升级线；没开为 null。 */
  readonly tiers: readonly number[] | null;
}

const choices = (option: CEETournamentBetChoice): string[] =>
  Array.isArray(option) ? option : [option];
const validChoice = (
  { combinations, pools }: CEETournamentMarketEntry,
  option: CEETournamentBetChoice
): boolean => {
  if (!Array.isArray(option)) return !combinations && pools.has(option);
  return (
    !!combinations &&
    option.length > 0 &&
    new Set(option).size === option.length &&
    option.every((id) => pools.has(id))
  );
};
const sameChoice = (left: CEETournamentBetChoice, right: CEETournamentBetChoice): boolean =>
  Array.isArray(left) && Array.isArray(right)
    ? ceeTournamentCombinationKey(left) === ceeTournamentCombinationKey(right)
    : left === right;

function backBet(entry: CEETournamentMarketEntry | undefined, { option, stake }: Bet): void {
  if (!entry || !validChoice(entry, option)) return;
  entry.backers += 1;
  const { combinations, pools } = entry;
  if (combinations && Array.isArray(option)) {
    const key = ceeTournamentCombinationKey(option);
    combinations.total += stake;
    combinations.stakes[key] = (combinations.stakes[key] ?? 0) + stake;
  }
  for (const id of choices(option)) {
    const pool = pools.get(id)!;
    if (!combinations) pool.amount += stake;
    pool.backers += 1;
  }
}

export function openCEETournamentMarket(
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  wallets: ReadonlyMap<string, CEETournamentWallet>,
  now: number
): CEETournamentMarket {
  const entries = new Map(
    record.predictions.map((prediction): [string, CEETournamentMarketEntry] => {
      const state = readCEETournamentPrediction(record, stats, prediction, now);
      const { spec } = prediction;
      const multiple = spec.kind === "custom" && spec.selection === "multiple";
      const amount = multiple || spec.kind === "pickem" ? 0 : PURSE.seed;
      const pools = new Map(state.options.map((option) => [option, { amount, backers: 0 }]));
      const entry: CEETournamentMarketEntry = { ...state, pools, backers: 0 };
      return [
        prediction.id,
        multiple
          ? { ...entry, combinations: { total: PURSE.seed * pools.size, stakes: {} } }
          : entry,
      ];
    })
  );
  const backPick = (predictionId: string, options: readonly string[]) => {
    const entry = entries.get(predictionId);
    const pools = options.flatMap((option) => entry?.pools.get(option) ?? []);
    if (!entry || pools.length === 0) return;
    entry.backers += 1;
    for (const pool of pools) pool.backers += 1;
  };
  for (const { bets, picks } of wallets.values()) {
    for (const bet of bets) backBet(entries.get(bet.predictionId), bet);
    for (const { predictionId, picks: chosen } of picks)
      backPick(predictionId, [...chosen.advance, ...chosen.perfect]);
  }
  return { entries, tiers: readCEETournamentCoinTiers(record, [...entries.values()]) };
}

/**
 * 这一注派回多少：押错为 0，作废或选项没了退回本金，还没有结果为 null。
 */
function payoutOf(entry: CEETournamentMarketEntry, { option, stake }: Bet): number | null {
  const { outcome, pools, combinations } = entry;
  if (!validChoice(entry, option) || outcome?.status === "void") return stake;
  if (!outcome) return null;
  if (Array.isArray(option)) {
    return ceeTournamentCombinationKey(option) === ceeTournamentCombinationKey(outcome.winners)
      ? ceeTournamentCombinationPayout(stake, option, combinations!)
      : 0;
  }
  const own = pools.get(option)!;
  if (!outcome.winners.includes(option)) return 0;
  const winners = outcome.winners.filter((winner) => pools.has(winner)).length;
  const total = [...pools.values()].reduce((sum, { amount }) => sum + amount, 0);
  return ceeTournamentPayout(stake, { total, own: own.amount, winners });
}

// ---------- 余额 ----------

/** 由钱包与市场推出来的一份账。 */
export interface CEETournamentPurse {
  readonly balance: number;
  /** 押出去还没有结果的。 */
  readonly staked: number;
  readonly bets: ReadonlyArray<Bet & { readonly payout: number | null }>;
  readonly picks: ReadonlyArray<CEETournamentWallet["picks"][number] & CEETournamentPickScore>;
  /** 手里的硬币；没参加赛事通行证为 null。 */
  readonly coin: CEETournamentCoin | null;
  /** 有结果的下注里押中了几注；退回的不算。 */
  readonly won: number;
  readonly settled: number;
}
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function readCEETournamentPurse(
  { entries, tiers }: CEETournamentMarket,
  wallet: CEETournamentWallet
): CEETournamentPurse {
  // 预测删掉之后，押在上面的就当没有过。
  const bets = wallet.bets.flatMap((bet) => {
    const entry = entries.get(bet.predictionId);
    if (!entry) return [];
    const decided = entry.outcome?.status === "settled" && validChoice(entry, bet.option);
    return [{ bet: { ...bet, payout: payoutOf(entry, bet) }, decided }];
  });
  const picks = wallet.picks.flatMap((pick) => {
    const entry = entries.get(pick.predictionId);
    return entry ? [{ ...pick, ...scoreCEETournamentPicks(entry, pick.picks) }] : [];
  });
  const minted =
    tiers && picks.length > 0
      ? mintCEETournamentCoin(tiers, picks.filter(({ passed }) => passed).length)
      : null;
  const decided = bets.filter((entry) => entry.decided);
  return {
    balance:
      PURSE.start +
      PURSE.daily * wallet.claims +
      sum(bets.map(({ bet }) => (bet.payout ?? 0) - bet.stake)) +
      (minted?.reward ?? 0),
    staked: sum(bets.map(({ bet }) => (bet.payout === null ? bet.stake : 0))),
    bets: bets.map(({ bet }) => bet),
    picks,
    coin: minted?.coin ?? null,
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

const DAY = 24 * 60 * 60 * 1000;
/** 开赛的时刻：约好的日子，或更早就开打、裁定了的那一场。还没开赛为 null。 */
function openedAt(record: CEETournamentRecord, now: number): number | null {
  if (ceeTournamentPhaseOf(record, now) === "upcoming") return null;
  const begun = record.matches.flatMap(({ draft, frozen, result }) => [
    ...(frozen ? [draft.startAt] : []),
    ...(result ? [result.endedAt] : []),
  ]);
  return Math.min(record.info.startAt, ...begun, now);
}
/** 保底最晚领到什么时候：名次全部决出的那一场，或约好的结束时间。拖过了日子还在打的，那几天未必都领得到。 */
function finishedAt(record: CEETournamentRecord): number {
  const ends = record.matches.flatMap(({ draft, result }) =>
    draft.contest.mode === "node" && result ? [result.endedAt] : []
  );
  return ceeTournamentScheduleOf(record).finished && ends.length > 0
    ? Math.min(record.info.endAt, Math.max(...ends))
    : record.info.endAt;
}
/**
 * 斩杀线：从开赛起天天捡钱、一注不押，到昨天为止攒下多少。今天的不算在内，
 * 不然还没来得及捡的人一早就掉到线下。赛事结束后停在最后一天。
 */
export function readCEETournamentKillLine(record: CEETournamentRecord, now: number): number {
  const opened = openedAt(record, now);
  if (opened === null) return PURSE.start;
  const until = Math.min(now, finishedAt(record));
  const days = (Date.parse(beijingDay(until)) - Date.parse(beijingDay(opened))) / DAY;
  return PURSE.start + PURSE.daily * Math.max(0, days);
}

// ---------- 下注、竞猜与捡钱 ----------

/** 只有保留预测的单场换人会改现有候选。高低盘押的是高低，无需换选项。 */
function transferredChoices(before: CEETournamentRecord, after: CEETournamentRecord) {
  const transfers = new Map<string, { from: string; to: string }>();
  if (before.predictions === after.predictions) return transfers;
  const previous = new Map(before.predictions.map(({ id, spec }) => [id, spec]));
  for (const { id, spec, cancelled } of after.predictions) {
    if (cancelled || spec.kind !== "statTop") continue;
    const old = previous.get(id);
    if (old === spec || old?.kind !== "statTop" || old.matchId !== spec.matchId) continue;
    const from = old.memberIds.find((member) => !spec.memberIds.includes(member));
    const to = spec.memberIds.find((member) => !old.memberIds.includes(member));
    if (from && to) transfers.set(id, { from, to });
  }
  return transfers;
}

/** 先让本席的注跟随换人，再按新名单撤掉违规下注。普通观众的钱包也要一起换。 */
export function reconcileCEETournamentBets(
  before: CEETournamentRecord,
  record: CEETournamentRecord,
  stats: CEETournamentStatsByMatch,
  wallets: ReadonlyMap<string, CEETournamentWallet>,
  gamblerOf: (accountId: string) => CEETournamentGambler,
  now: number
): Map<string, CEETournamentWallet> {
  const transfers = transferredChoices(before, record);
  const transferBet = (bet: Bet): Bet => {
    const move = transfers.get(bet.predictionId);
    return move && move.from === bet.option ? { ...bet, option: move.to } : bet;
  };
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
    const restricted = gambler.memberId !== null || gambler.manage;
    if (!restricted && !transfers.size) continue;
    const current = transfers.size ? wallet.bets.map(transferBet) : wallet.bets;
    const bets = restricted
      ? current.filter(({ predictionId, option }) => {
          const state = stateOf(predictionId);
          return (
            !state ||
            choices(option).every((id) => isCEETournamentBetKept(record, state, gambler, id))
          );
        })
      : current;
    if (
      bets.length !== wallet.bets.length ||
      (transfers.size && bets.some((bet, index) => bet !== wallet.bets[index]))
    )
      changed.set(accountId, { ...wallet, bets });
  }
  return changed;
}

function requireOpen(market: CEETournamentMarket, predictionId: string): CEETournamentMarketEntry {
  const entry = market.entries.get(predictionId);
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
    (known) => known.predictionId !== predictionId && market.entries.has(known.predictionId)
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
  const entry = requireOpen(market, predictionId);
  if (entry.prediction.spec.kind === "pickem" || !validChoice(entry, option))
    throw new AppError("INVALID_BET", "没有这个选项，请重新选择");
  if (!Number.isSafeInteger(stake) || stake < PURSE.minStake)
    throw new AppError("INVALID_BET", "下注金额无效");
  if (allowed && choices(option).some((id) => !allowed.includes(id)))
    throw new AppError(
      "BET_NOT_ALLOWED",
      ceeTournamentBetLimitReason(entry.prediction.spec.kind, allowed)
    );
  const placed = wallet.bets.find((bet) => bet.predictionId === predictionId);
  // 原来押的选项已经不在了，那一注算退回，可以重新押。
  const kept = placed && validChoice(entry, placed.option) ? placed : null;
  if (kept && !sameChoice(kept.option, option))
    throw new AppError("BET_PLACED", "这一项已经押了别的，只能加注，不能改押");
  if (stake > readCEETournamentPurse(market, wallet).balance)
    throw new AppError("BALANCE_SHORT", "余额不够，明天再来捡点钱");
  const selected = Array.isArray(option)
    ? entry.options.filter((id) => option.includes(id))
    : option;
  const bet = { predictionId, option: selected, stake: (kept?.stake ?? 0) + stake };
  return { ...wallet, bets: replaceEntry(market, wallet.bets, predictionId, bet) };
}

/** 保存赛事通行证里一个阶段的选择；一个都没挑就等于不参加。 */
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
