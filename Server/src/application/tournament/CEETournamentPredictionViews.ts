// ==================== 赛事：「立刻捡钱」视图 ====================
// 预测与财富榜大家看到的是同一份；余额、还能选哪几项因人而异，只推给本人。
import {
  CEE_TOURNAMENT_LIMITS,
  type CEETournamentPredictionsView,
  type CEETournamentWalletView,
} from "../../shared/CEETournament";
import { limitCEETournamentPrediction } from "../../domain/tournament/CEETournamentPredictions";
import {
  ceeTournamentPhaseOf,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import {
  blankCEETournamentWallet,
  canClaimCEETournament,
  readCEETournamentKillLine,
  readCEETournamentPurse,
  type CEETournamentMarket,
  type CEETournamentRankedPurse,
} from "../../domain/tournament/CEETournamentWallets";
import { ceeTournamentGamblerOf, type CEETournamentVisitor } from "./CEETournamentAccess";
import type { CEETournamentRuntime } from "./CEETournamentRuntime";

export const ceeTournamentPredictionsView = (
  record: CEETournamentRecord,
  market: CEETournamentMarket,
  ranked: ReadonlyMap<string, CEETournamentRankedPurse>,
  now: number
): CEETournamentPredictionsView => ({
  tournamentId: record.id,
  revision: record.revision,
  coin: record.coin ?? null,
  predictions: [...market.entries.values()].map(
    ({ prediction, status, closesAt, pools, combinations, backers, outcome }) => ({
      id: prediction.id,
      spec: prediction.spec,
      createdAt: prediction.createdAt,
      status,
      closesAt,
      ...(combinations && { combinations }),
      options: [...pools].map(([option, pool]) => ({
        id: option,
        pool: pool.amount,
        backers: pool.backers,
      })),
      backers,
      winners: [...(outcome?.winners ?? [])],
      perfect: [...(outcome?.perfect ?? [])],
      winless: [...(outcome?.winless ?? [])],
      note: outcome?.note ?? null,
      cancelled: prediction.cancelled && {
        place: prediction.cancelled.place,
        names: prediction.cancelled.names,
      },
    })
  ),
  board: [...ranked.values()]
    .slice(0, CEE_TOURNAMENT_LIMITS.purseBoard)
    .map(({ name, rank, worth, purse: { won, settled, coin } }) => ({
      name,
      rank,
      worth,
      won,
      settled,
      coin,
    })),
  killLine: readCEETournamentKillLine(record, now),
  gamblers: ranked.size,
});

export function ceeTournamentWalletView(
  { record, wallets }: CEETournamentRuntime,
  market: CEETournamentMarket,
  ranked: ReadonlyMap<string, CEETournamentRankedPurse>,
  visitor: CEETournamentVisitor & { readonly accountId: string },
  now: number
): CEETournamentWalletView {
  const own = ranked.get(visitor.accountId);
  // 还没参加过的人手里也有起手的钱，只是没上榜。
  const wallet = wallets.get(visitor.accountId) ?? blankCEETournamentWallet("");
  const { balance, staked, bets, coin, picks } =
    own?.purse ?? readCEETournamentPurse(market, wallet);
  const gambler = ceeTournamentGamblerOf(record, visitor);
  return {
    tournamentId: record.id,
    balance,
    staked,
    claimable:
      canClaimCEETournament(wallet, now) && ceeTournamentPhaseOf(record, now) === "running",
    rank: own?.rank ?? null,
    name: own?.name ?? null,
    bets: [...bets],
    coin,
    picks: [...picks],
    limits: Object.fromEntries(
      [...market.entries].flatMap(([id, state]) => {
        const allowed = limitCEETournamentPrediction(record, state, gambler);
        return allowed === null ? [] : [[id, allowed]];
      })
    ),
  };
}
