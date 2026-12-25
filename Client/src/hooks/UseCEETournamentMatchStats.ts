import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { CEETournamentPackedStats } from "@bakagame/shared";
import { send } from "@/lib/CEEWs";
import { ensureQuery, readQuery, refreshQuery, subscribeQuery, type Query } from "@/lib/QueryCache";
import { ceeErrorMessage } from "@/stores/UseCEEStore";

/** `stats` 为空：一题都没结算就裁定了赛果。 */
type Reply = { stats: CEETournamentPackedStats | null };

/** 打完的一场各人的数据。有了赛果就不再变，取到一次一直用。 */
export const matchStatsQuery = (tournamentId: string, matchId: string): Query<Reply> => ({
  key: `cee-tournament/${tournamentId}/stats/${matchId}`,
  fetch: () => send("cee.tournament.matchStats", { tournamentId, matchId }),
  staleMs: Infinity,
});

/** 单看打完的一场时取它的数据；`reply` 和 `error` 都没有就是还在取。 */
export function useCEETournamentMatchStats(tournamentId: string, matchId: string) {
  const { key } = matchStatsQuery(tournamentId, matchId);
  const subscribe = useCallback((listener: () => void) => subscribeQuery(key, listener), [key]);
  const { data, error, fetching } = useSyncExternalStore(subscribe, () => readQuery<Reply>(key));
  // 换账号时整个缓存会清空，页面还开着就得自己再取。
  const missing = data === null && error === null && !fetching;
  useEffect(() => {
    if (missing) void ensureQuery(matchStatsQuery(tournamentId, matchId));
  }, [missing, tournamentId, matchId]);
  return {
    reply: data,
    error: error === null ? null : ceeErrorMessage(error),
    retry: () => refreshQuery(key),
  };
}
