import { Value } from "@sinclair/typebox/value";

import { AppError } from "../../domain/Errors";
import {
  SITE_FOCUS_COMMAND,
  SITE_LEAVE_COMMAND,
  SITE_PAGE_CLOSE_COMMAND,
  SITE_PAGE_COMMAND_SET,
  SITE_PAGE_OPEN_COMMAND,
  SITE_PAGE_RESULT_COMMAND,
  SITE_SUBSCRIBE_COMMAND,
  SITE_SUBSCRIBE_COMMAND_SET,
  SiteFocusPayloadSchema,
  SitePageResultSchema,
  type SitePageResult,
  type SiteSubscription,
} from "../../shared/AgentActivity";
import { isRecord } from "../../shared/Json";
import type { PlayerAccount } from "../../shared/Model";
import {
  SITE_SESSION_ALIVE_COMMAND,
  SITE_SESSION_ATTACH_COMMAND,
  SITE_SESSION_CLAIM_COMMAND,
  SITE_SESSION_PROBE_EVENT,
  SITE_SESSION_ROUTE_COMMAND,
  TabSessionAliveSchema,
  TabSessionAttachSchema,
  TabSessionClaimSchema,
  TabSessionRouteSchema,
} from "../../shared/TabSession";
import { createAck, createEvent } from "../Packets";
import type { SitePages } from "../SitePages";
import type { SitePresence } from "../SitePresence";
import { tabKeyOf, type TabSessions } from "../TabSessions";
import { connectionIdFor, sendPacket, type GameSocketLike } from "./ConnectionRecord";

export interface SiteChannelDependencies {
  sitePresence: SitePresence;
  sitePages: SitePages;
  tabSessions: TabSessions;
  bangumiImages?: SiteSubscription["bangumiImages"];
  socketAccount?: (headers: Headers) => Promise<PlayerAccount | undefined>;
}

interface TabSocketData {
  isAgent?: boolean;
  tabKey?: string;
  tabClaimPending?: boolean;
  socketClosed?: boolean;
  registeredGames?: ReadonlySet<string>;
  account?: PlayerAccount;
  request?: Request;
}

/**
 * 站点通道：订阅、标签页接管、标签页身份。这些命令由统一入口直接处理，不进任何游戏服务。
 * 三个子系统的实例归应用实例，这里只持有引用。
 */
export const createSiteChannel = ({
  sitePresence,
  sitePages,
  tabSessions,
  bangumiImages,
  socketAccount,
}: SiteChannelDependencies) => {
  /** 只凭主站握手的 Cookie 重新确认账号。长期挂着的站点连接不能续用已失效的会话。 */
  const refreshAccount = async (data: TabSocketData) => {
    if (!data.account) return undefined;
    const account = data.request && (await socketAccount?.(data.request.headers));
    if (!account || data.account.userId !== account.userId)
      throw new AppError("ROUTE_GRANT_INVALID", "登录状态已变化，请重新连接");
    return account;
  };

  const attach = (data: TabSocketData, payload: unknown) => {
    if (!Value.Check(TabSessionAttachSchema, payload))
      throw new AppError("INVALID_MESSAGE", "标签页身份不合法");
    const key = tabKeyOf(payload.token);
    if (payload.routeGrant) {
      const account = tabSessions.consumeRoute(key, payload.routeGrant);
      if (data.account && data.account.userId !== account?.userId)
        throw new AppError("ROUTE_GRANT_INVALID", "线路登录状态不一致");
      if (account) data.account = account;
    }
    data.tabKey = key;
    return { attached: true, serverEpoch: tabSessions.serverEpoch };
  };

  const claim = async (ws: GameSocketLike, data: TabSocketData, payload: unknown) => {
    if (!Value.Check(TabSessionClaimSchema, payload))
      throw new AppError("INVALID_MESSAGE", "标签页身份不合法");
    const connectionId = connectionIdFor(ws);
    data.tabClaimPending = true;
    try {
      const { key, ...result } = await tabSessions.claim(connectionId, payload.token, (nonce) => {
        sendPacket(ws, createEvent(SITE_SESSION_PROBE_EVENT, { nonce }));
      });
      // 探测期间可能已经关闭或登记过游戏，迟到的身份不能覆盖现有连接。
      if (data.socketClosed || data.registeredGames?.size) {
        tabSessions.release(connectionId);
        throw new AppError("TAB_SESSION_BOUND", "本连接已经绑定身份");
      }
      data.tabKey = key;
      return result;
    } finally {
      data.tabClaimPending = false;
    }
  };

  /**
   * 标签页接管的人类侧命令：开/关租约、回报指令结果。
   *
   * 谁都能开自己的页面，但只有拿到一次性配对码的 Agent 能驱动它 —— 配对码只在这里换发，
   * 租约按站点连接领到的标签页身份记账，结果只认持有这份身份的连接，这些命令都不进任何游戏服务。
   * 未绑定身份的旧页面退回按连接记账，刷新后不续接。
   */
  const handleSitePageCommand = (
    ws: GameSocketLike,
    type: string,
    message: Record<string, unknown>,
    connectionId: string,
    envelope: { id: string; type: string; traceId?: string }
  ): void => {
    const data = ws.data as { isAgent?: boolean; tabKey?: string };
    if (data.isAgent === true) throw new AppError("PAGE_FORBIDDEN", "Agent 连接不能开启接管");
    if (type === SITE_PAGE_OPEN_COMMAND) {
      sendPacket(
        ws,
        createAck(
          envelope,
          sitePages.open(data.tabKey ?? `connection:${connectionId}`, connectionId, (payload) =>
            sendPacket(ws, payload)
          )
        )
      );
      return;
    }
    if (type === SITE_PAGE_CLOSE_COMMAND) {
      sendPacket(ws, createAck(envelope, { closed: sitePages.close(connectionId) }));
      return;
    }
    if (!isRecord(message.payload))
      throw new AppError("INVALID_MESSAGE", "消息载荷 payload 必须为对象");
    if (type !== SITE_PAGE_RESULT_COMMAND)
      throw new AppError("UNKNOWN_MESSAGE_TYPE", `未知的页面命令：${type}`);
    if (!Value.Check(SitePageResultSchema, message.payload))
      throw new AppError("INVALID_MESSAGE", "指令结果不合法");
    sitePages.recordResult(connectionId, message.payload as SitePageResult);
    sendPacket(ws, createAck(envelope, { ok: true }));
  };

  /**
   * 标签页身份命令：站点连接领取、游戏连接挂上、持有者应答探测。
   *
   * 身份在首帧确定，之后这条连接上的席位都归它，所以一条连接只绑定一次：连接中途改绑，
   * 等于让已入座的连接换了主人。Agent 不持有标签页身份：放它绑定等于让它
   * 直接拿到人类的座位，绕开页面配对。
   */
  const handleTabSessionCommand = async (
    ws: GameSocketLike,
    message: Record<string, unknown>
  ): Promise<boolean> => {
    const type = message.type as string;
    if (
      type !== SITE_SESSION_CLAIM_COMMAND &&
      type !== SITE_SESSION_ATTACH_COMMAND &&
      type !== SITE_SESSION_ROUTE_COMMAND &&
      type !== SITE_SESSION_ALIVE_COMMAND
    )
      return false;
    const data = ws.data as TabSocketData;
    if (data.isAgent === true)
      throw new AppError("TAB_SESSION_FORBIDDEN", "Agent 连接不持有标签页身份");
    const envelope = message as { id: string; type: string; traceId?: string };
    const connectionId = connectionIdFor(ws);
    if (type === SITE_SESSION_ALIVE_COMMAND) {
      if (!Value.Check(TabSessionAliveSchema, message.payload))
        throw new AppError("INVALID_MESSAGE", "探测应答不合法");
      tabSessions.confirmAlive(connectionId, message.payload.nonce);
      sendPacket(ws, createAck(envelope, { ok: true }));
      return true;
    }
    if (type === SITE_SESSION_ROUTE_COMMAND) {
      if (!Value.Check(TabSessionRouteSchema, message.payload))
        throw new AppError("INVALID_MESSAGE", "线路申请不合法");
      const routeGrant = await tabSessions.issueRoute(connectionId, () => refreshAccount(data));
      if (!data.socketClosed) sendPacket(ws, createAck(envelope, { routeGrant }));
      return true;
    }
    if (data.tabKey || data.tabClaimPending || data.registeredGames?.size)
      throw new AppError("TAB_SESSION_BOUND", "本连接已经绑定身份");
    const result =
      type === SITE_SESSION_ATTACH_COMMAND
        ? attach(data, message.payload)
        : await claim(ws, data, message.payload);
    if (!data.socketClosed) sendPacket(ws, createAck(envelope, result));
    return true;
  };

  /** 站点通道：订阅、标签页接管、焦点上报、离开。这些命令由统一入口直接处理，不进任何游戏服务。 */
  const handleSiteCommand = (ws: GameSocketLike, message: Record<string, unknown>): boolean => {
    const type = message.type as string;
    const isPageCommand = SITE_PAGE_COMMAND_SET.has(type);
    if (!SITE_SUBSCRIBE_COMMAND_SET.has(type) && !isPageCommand) return false;
    const connectionId = connectionIdFor(ws);
    const envelope = message as { id: string; type: string; traceId?: string };
    if (isPageCommand) {
      handleSitePageCommand(ws, type, message, connectionId, envelope);
      return true;
    }
    if (type === SITE_SUBSCRIBE_COMMAND) {
      sitePresence.subscribe(connectionId, (payload) => sendPacket(ws, payload));
      // 订阅是页面连上后的第一条业务命令：身份已经绑定，刷新前的接管在这里续上。
      // 回执带上结果：页面据此判断断线期间接管是否已经结束，不必等到超时。
      const { tabKey } = ws.data as { tabKey?: string };
      const controlled =
        tabKey !== undefined &&
        sitePages.attach(tabKey, connectionId, (payload) => sendPacket(ws, payload));
      const subscription: SiteSubscription = { subscribed: true, controlled, bangumiImages };
      sendPacket(ws, createAck(envelope, subscription));
      return true;
    }
    if ((ws.data as { isAgent?: boolean }).isAgent !== true)
      throw new AppError("AGENT_REQUIRED", "只有 Agent 连接可以上报站点活动");
    if (!isRecord(message.payload))
      throw new AppError("INVALID_MESSAGE", "消息载荷 payload 必须为对象");
    // 封闭 schema：房间内的控件焦点与逐字输入进度带不进来，首页广播只含界面位置。
    if (!Value.Check(SiteFocusPayloadSchema, message.payload))
      throw new AppError("INVALID_MESSAGE", "站点活动参数不合法");
    if (type === SITE_FOCUS_COMMAND)
      sitePresence.publish(connectionId, message.payload as Parameters<SitePresence["publish"]>[1]);
    else if (type === SITE_LEAVE_COMMAND) sitePresence.leave(connectionId);
    sendPacket(ws, createAck(envelope, { ok: true }));
    return true;
  };

  return { handleTabSessionCommand, handleSiteCommand };
};
