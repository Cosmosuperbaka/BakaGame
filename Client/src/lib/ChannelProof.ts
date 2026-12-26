import { bakaChannel, lastHandshakeHadTicket, waitForChannelTicket } from "@/lib/BakaChannel";
import { captureClientLog, countClientMetric } from "@/lib/Sentry";
import type { WebSocketClient } from "@/lib/WebsocketClient";

/** 等壳签票的上限：等不到就不建带票连接，给可重试错误，不白跑一次注定被拒的握手。 */
const CHANNEL_TICKET_WAIT_MS = 6_000;
/** 换票重连的等待上限：要覆盖 1 秒退避加一次握手，不能用普通请求的 10 秒语义。 */
const CHANNEL_RECONNECT_WAIT_MS = 8_000;

type ProofClient = Pick<WebSocketClient, "refreshIdentity" | "waitForConnection">;
const renewals = new WeakMap<ProofClient, Promise<ChannelFailure | undefined>>();

/** 换票重连卡在哪一步；页面上看到的是同一句提示，只有日志分得开。 */
export type ChannelFailure =
  /** 壳一直没签出票：自检没过、注册失败或离线，具体原因在服务端的完整性日志里。 */
  | "no_ticket"
  /** 有票，但新连接没能按时建起来。 */
  | "reconnect_failed"
  /** 连接建起来了，这次握手却没带上票。 */
  | "handshake_without_ticket"
  /** 带着票重连后，服务端仍说没有通道证明。 */
  | "refused_after_retry";

/**
 * 通道没就绪时请求在本地就被拦下，服务端什么都收不到，所以这里必须留记录，
 * 否则玩家进不去排位、反作弊房或作答时两边日志都是空的。
 */
export function reportChannelFailure(reason: ChannelFailure, command: string): void {
  const shell = bakaChannel();
  captureClientLog("客户端通道未就绪", "warning", {
    reason,
    command,
    clientType: shell?.clientType,
    clientVersion: shell?.clientVersion,
    platform: shell?.platform,
  });
  countClientMetric("bakagame.channel.not_ready", 1, { reason });
}

/**
 * 用一张新票重新握手，并确认这次握手确实带上了票。
 *
 * 服务端的通道证明挂在**连接**上，同一连接上重发命令补不上证明；票是一次性的，
 * 所以只能重新建连。成功返回 `undefined`，不成返回卡在哪一步。
 */
export function renewChannelProof(client: ProofClient): Promise<ChannelFailure | undefined> {
  // 准入命令和赛事页共用连接。并发换票只重连一次，各调用方仍各自处理原命令。
  const pending = renewals.get(client);
  if (pending) return pending;
  const renewal = renewOnce(client).finally(() => renewals.delete(client));
  renewals.set(client, renewal);
  return renewal;
}

async function renewOnce(client: ProofClient): Promise<ChannelFailure | undefined> {
  if (!(await waitForChannelTicket(CHANNEL_TICKET_WAIT_MS))) return "no_ticket";
  try {
    client.refreshIdentity();
    await client.waitForConnection(CHANNEL_RECONNECT_WAIT_MS);
  } catch {
    return "reconnect_failed";
  }
  return lastHandshakeHadTicket() ? undefined : "handshake_without_ticket";
}
