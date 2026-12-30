import { expect, test } from "bun:test";
import type { GameServices } from "../src/application/GameRegistry";
import type { AppEnv } from "../src/config/Env";
import { AppError } from "../src/domain/Errors";
import { EventLogger } from "../src/infrastructure/EventLogger";
import type { GameId } from "../src/shared/Protocol";
import { createGameEndpoints } from "../src/transport/GameEndpoints";
import { SitePages } from "../src/transport/SitePages";
import { SitePresence } from "../src/transport/SitePresence";
import { TabSessions } from "../src/transport/TabSessions";
import type { WsHandshakeQuota } from "../src/transport/WsHandshakeQuota";
import type { GameSocketLike } from "../src/transport/ws/ConnectionRecord";
import { createCommandDeduplicator } from "../src/transport/ws/Dedup";
import { createSiteChannel } from "../src/transport/ws/SiteChannel";
import { createUnifiedSocketHandlers } from "../src/transport/ws/UnifiedChannel";

const frame = (type: string, id = type) => ({ type, id, payload: {} });

const socket = (connectionId: string) => {
  const sent: unknown[] = [];
  const ws: GameSocketLike = {
    data: { connectionId },
    send: (message) => sent.push(message),
    close: () => {},
  };
  return { ws, sent };
};

const fixture = (dispatch?: () => Promise<boolean>) => {
  const calls: string[] = [];
  const service = (game: GameId) => ({
    registerConnection: ({ id }: { id: string }) => calls.push(`+${game}:${id}`),
    unregisterConnection: async (id: string) => {
      calls.push(`-${game}:${id}`);
    },
    execute: async (id: string) => {
      calls.push(`${game}:${id}`);
      return {};
    },
  });
  const games = { faker: service("faker"), song: service("song"), cee: service("cee") };
  const site = {
    sitePresence: new SitePresence(),
    sitePages: new SitePages(),
    tabSessions: new TabSessions(),
  };
  const siteChannel = createSiteChannel(site);
  if (dispatch) siteChannel.handleTabSessionCommand = dispatch;
  const logger = new EventLogger();
  const handlers = createUnifiedSocketHandlers({
    ...site,
    siteChannel,
    logger,
    endpoints: createGameEndpoints(games as unknown as GameServices),
    dedup: createCommandDeduplicator({ logger, ackMax: 10, ackTtlMs: 1000, inFlightMax: 10 }),
    // 直接驱动消息和关闭钩子，不走升级握手。
    env: {} as AppEnv,
    handshakeQuota: {} as WsHandshakeQuota,
    account: undefined,
  });
  return { handlers, calls, sitePresence: site.sitePresence };
};

test("同轮关闭后，已进入分发的消息不能补登记游戏或重建站点订阅", async () => {
  const { handlers, calls, sitePresence } = fixture();
  const { ws, sent } = socket("closed");
  const game = handlers.message(ws, frame("cee.lobby.subscribeRooms"));
  const site = handlers.message(ws, frame("site.subscribe"));
  await handlers.close(ws);
  await Promise.all([game, site]);
  expect(calls).toEqual([]);
  expect(sitePresence.subscriberCount).toBe(0);
  expect(sent).toEqual([]);
});

test("异步分派期间关闭，迟到的结果和关闭后的新帧均被丢弃", async () => {
  const gate = Promise.withResolvers<boolean>();
  let dispatchCount = 0;
  const { handlers, calls } = fixture(() => {
    dispatchCount++;
    return gate.promise;
  });
  const { ws, sent } = socket("closed");
  const pending = handlers.message(ws, frame("song.lobby.subscribeRooms"));
  await Promise.resolve();
  await handlers.close(ws);
  gate.resolve(false);
  await pending;
  await handlers.message(ws, frame("site.session.claim"));
  expect(dispatchCount).toBe(1);
  expect(calls).toEqual([]);
  expect(sent).toEqual([]);
});

test("异步身份检查在关闭后失败时不向旧连接回包", async () => {
  const gate = Promise.withResolvers<boolean>();
  const { handlers } = fixture(() => gate.promise);
  const { ws, sent } = socket("closed");
  const pending = handlers.message(ws, frame("site.session.claim"));
  await handlers.close(ws);
  gate.reject(new AppError("TAB_SESSION_BOUND", "身份已绑定"));
  await pending;
  expect(sent).toEqual([]);
});

test("活跃连接按游戏首次使用顺序登记和注销，另一条连接继续接收回执", async () => {
  const { handlers, calls, sitePresence } = fixture();
  const first = socket("one");
  const other = socket("two");
  await handlers.message(first.ws, frame("site.subscribe"));
  expect(sitePresence.subscriberCount).toBe(1);
  await handlers.message(first.ws, frame("lobby.subscribeRooms"));
  await handlers.message(first.ws, frame("song.lobby.subscribeRooms"));
  await handlers.message(first.ws, frame("cee.lobby.subscribeRooms"));
  await handlers.message(first.ws, frame("lobby.subscribeRooms", "again"));
  await handlers.message(other.ws, frame("cee.lobby.subscribeRooms"));
  await handlers.close(first.ws);
  expect(sitePresence.subscriberCount).toBe(0);
  await handlers.message(other.ws, frame("cee.lobby.subscribeRooms", "still-open"));
  expect(other.sent.at(-1)).toMatchObject({ type: "ack", id: "still-open" });
  await handlers.close(other.ws);
  expect(calls).toEqual([
    "+faker:one",
    "faker:one",
    "+song:one",
    "song:one",
    "+cee:one",
    "cee:one",
    "faker:one",
    "+cee:two",
    "cee:two",
    "-faker:one",
    "-song:one",
    "-cee:one",
    "cee:two",
    "-cee:two",
  ]);
});
