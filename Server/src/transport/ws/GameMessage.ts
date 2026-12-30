import type { GameMessage } from "../GameEndpoints";
import { connectionIdOf, type GameSocketLike } from "./ConnectionRecord";
import type { CommandDeduplicator } from "./Dedup";
import type { GameUpgradeContext } from "./Handshake";

export interface GameSocketHandlers<TMessage extends GameMessage> {
  /** 只用于错误日志前缀，便于把异常定位到具体游戏。 */
  serviceName: string;
  execute: (connectionId: string, message: TMessage) => Promise<unknown>;
}

/**
 * 三个游戏共用幂等执行和回执。消息在统一入口由 endpoint.parse 校验，
 * 在旧路径由 Elysia 校验 body，此处只接收已校验的消息。
 */
export const handleGameMessage = async <TMessage extends GameMessage>(
  ws: GameSocketLike,
  parsed: TMessage,
  dedup: CommandDeduplicator,
  { serviceName, execute }: GameSocketHandlers<TMessage>
): Promise<void> => {
  const connectionId = connectionIdOf(ws);
  if (!connectionId) return;
  await dedup.run({
    ws,
    connectionId,
    client: (ws.data as GameUpgradeContext).telemetryClient,
    parsed,
    startTime: performance.now(),
    execute: () => execute(connectionId, parsed),
    serviceName,
  });
};
