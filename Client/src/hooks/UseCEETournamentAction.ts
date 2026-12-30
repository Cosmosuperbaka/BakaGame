import { createContext, useContext } from "react";
import { CEE_COMMAND_POLICY, send, type CEECommandMap } from "@/lib/CEEWs";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { reportTournamentError } from "@/lib/tournament/Practice";
import { useCEETournamentStore, type CEETournamentStore } from "@/stores/UseCEETournamentStore";
import { useCommandRunner } from "./UseCommandRunner";

type Subscription = "lobby" | { tournamentId: string; matchId?: string };

/** 弹窗即使渲染到页面之外，也跟着原页面的订阅走。独立组件不代替页面选订阅。 */
export const CEETournamentWriteContext = createContext<Subscription | null>(null);
const RESYNC = "正在重新同步，请稍后再试";
function writable(scope: Subscription | null, { lobby, tournament, match }: CEETournamentStore) {
  if (scope === null) return true;
  if (scope === "lobby") return lobby.live && lobby.view !== null;
  if (scope.matchId === undefined)
    return tournament.live && tournament.view?.id === scope.tournamentId;
  return (
    match.live && match.view?.tournamentId === scope.tournamentId && match.view.id === scope.matchId
  );
}

export function useCEETournamentWriteProblem() {
  const scope = useContext(CEETournamentWriteContext);
  return useCEETournamentStore((store) => (writable(scope, store) ? null : RESYNC));
}

/**
 * 发一条赛事命令：按账号鉴权，直接走连接，不带房号与会话凭据。
 * 结果一律随订阅推来，这里只管防连点、在途状态与失败提示。
 */
export function useCEETournamentAction() {
  const scope = useContext(CEETournamentWriteContext);
  return useCommandRunner<CEECommandMap>({
    // 连接恢复不代表已拿到新全量。点击、热键和延迟回调都在真正发送前读一次。
    send: (type, payload, options) =>
      writable(scope, useCEETournamentStore.getState())
        ? send(type, payload as never, options)
        : rejectedProtocol({ code: "INVALID_STATE", message: RESYNC }),
    policy: CEE_COMMAND_POLICY,
    onError: reportTournamentError,
    lock: "key",
  });
}
