import { CEE_COMMAND_POLICY, send, type CEECommandMap } from "@/lib/CEEWs";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCommandRunner } from "./UseCommandRunner";

/**
 * 发一条赛事命令：按账号鉴权，直接走连接，不带房号与会话凭据。
 * 结果一律随订阅推来，这里只管防连点、在途状态与失败提示。
 */
export function useCEETournamentAction() {
  return useCommandRunner<CEECommandMap>({
    send: (type, payload, options) => send(type, payload as never, options),
    policy: CEE_COMMAND_POLICY,
    onError: (error) => useCEEStore.getState().reportError(error),
    lock: "key",
  });
}
