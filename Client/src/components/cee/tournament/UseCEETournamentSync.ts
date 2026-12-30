import { useEffect } from "react";
import { RECONNECTING_TEXT } from "@/lib/ConnectionCopy";
import { haltedMatch, type LiveLoss } from "@/lib/tournament/Live";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";

/** 打开一个赛事并跟着推送更新；离开即关闭。 */
export function useCEETournament(tournamentId: string) {
  const watch = useCEETournamentStore((store) => store.watchTournament);
  const state = useCEETournamentStore((store) => store.tournament);
  const self = useCEETournamentStore((store) => store.self);
  const retry = useCEETournamentStore((store) => store.retryTournament);
  useEffect(() => watch(tournamentId), [watch, tournamentId]);
  // 换看另一份的那一刻，仓里还是上一份的内容；对局同理。
  return {
    ...state,
    view: state.view?.id === tournamentId ? state.view : null,
    self: self?.tournamentId === tournamentId ? self : null,
    retry,
  };
}

/**
 * 进入一场对局并跟着推送更新；离开即退出。
 * 不再更新时 `loss` 说明从哪一刻起、为什么，`view` 的计时也停在那一刻；打完的不会再变，不用说。
 */
export function useCEETournamentMatch(tournamentId: string, matchId: string) {
  const watch = useCEETournamentStore((store) => store.watchMatch);
  const state = useCEETournamentStore((store) => store.match);
  const retry = useCEETournamentStore((store) => store.retryMatch);
  const connected = useCEEStore((store) => store.connected);
  useEffect(() => watch({ tournamentId, matchId }), [watch, tournamentId, matchId]);
  const view =
    state.view?.id === matchId && state.view.tournamentId === tournamentId ? state.view : null;
  if (!view || view.result || state.lostAt === null) return { ...state, view, loss: null, retry };
  const loss: LiveLoss = {
    at: state.lostAt,
    text: connected && state.error ? "这一场没能重新打开" : RECONNECTING_TEXT,
  };
  return { ...state, view: haltedMatch(view, loss.at), loss, retry };
}
