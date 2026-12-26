import type { CEETournamentPackedStats } from "@bakagame/shared";
import { resetRoomSidebarLayout } from "@/components/common/room/RoomPanelLayout";
import { matchStatsQuery } from "@/hooks/UseCEETournamentMatchStats";
import { clearQueries, dropQuery, ensureQuery } from "@/lib/QueryCache";
import type { StateWatchView } from "@/lib/StateWatch";
import { useCEEStore, type CEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { useCEETournamentStore, type CEETournamentStore } from "@/stores/UseCEETournamentStore";
import { useSonGuessrStore, type SonGuessrStore } from "@/stores/UseSonGuessrStore";
import { useWhoIsFakerStore, type WhoIsFakerGameState } from "@/stores/UseWhoIsFakerStore";

// 连 Store 的组件在故事里只消费预置状态，不建立 WebSocket 连接。
// 每次都先回到初始状态再合并补丁：Store 是模块单例，不重置会把上一个故事的状态带进来。

type DataOf<T> = { [K in keyof T as T[K] extends (...args: never[]) => unknown ? never : K]: T[K] };

export function presetWhoIsFaker(patch: Partial<DataOf<WhoIsFakerGameState>> = {}) {
  useWhoIsFakerStore.setState({ ...useWhoIsFakerStore.getInitialState(), ...patch }, true);
}

export function presetSonGuessr(patch: Partial<DataOf<SonGuessrStore>> = {}) {
  useSonGuessrStore.setState({ ...useSonGuessrStore.getInitialState(), ...patch }, true);
}

export function presetCEE(patch: Partial<DataOf<CEEStore>> = {}) {
  useCEEStore.setState({ ...useCEEStore.getInitialState(), ...patch }, true);
}

/** 赛事或对局已经打开、正跟着推送更新的样子；给 null 即还在打开。 */
export const watched = <T>(
  view: T | null,
  patch: Partial<StateWatchView<T>> = {}
): StateWatchView<T> => ({
  view,
  live: view !== null,
  lostAt: null,
  error: null,
  gone: false,
  ...patch,
});

/** 看着看着和服务器断开了：内容停在几秒之前。 */
export function dropped<T>(sceneAt: (at: number) => T): StateWatchView<T> {
  const lostAt = Date.now() - 4_000;
  return watched(sceneAt(lostAt), { live: false, lostAt });
}

/** 赛事页一挂载就去订阅；故事里没有服务端，订阅与取列表都换成空操作，免得把预置的状态清掉。 */
export function presetCEETournament(patch: Partial<DataOf<CEETournamentStore>> = {}) {
  useCEETournamentStore.setState(
    {
      ...useCEETournamentStore.getInitialState(),
      watchLobby: () => () => {},
      watchTournament: () => () => {},
      watchPanel: () => () => {},
      watchMatch: () => () => {},
      loadArchive: async () => {},
      ...patch,
    },
    true
  );
}

/** 单看一场时要取的数据先放好，弹窗打开就有；放过的换成这一份。 */
export function presetFinishedStats(
  tournamentId: string,
  stats: Record<string, CEETournamentPackedStats>
) {
  for (const [matchId, entry] of Object.entries(stats)) {
    const query = matchStatsQuery(tournamentId, matchId);
    dropQuery(query.key);
    void ensureQuery({ ...query, fetch: async () => ({ stats: entry }) });
  }
}

/** 预览层在每个故事前调用，保证未显式预置的故事也从干净状态开始。 */
export function resetAllStores() {
  presetWhoIsFaker();
  presetSonGuessr();
  presetCEE();
  presetCEETournament();
  useCEETournamentDraftStore.setState({ drafts: {} });
  resetRoomSidebarLayout();
  clearQueries();
}
