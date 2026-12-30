import { expect, test } from "bun:test";
import type { PlayerAccount } from "../src/shared/Model";
import { TAB_TOKEN_PATTERN } from "../src/shared/TabSessionValues";
import { SitePages } from "../src/transport/SitePages";
import { SitePresence } from "../src/transport/SitePresence";
import { TabSessions } from "../src/transport/TabSessions";
import { createSiteChannel } from "../src/transport/ws/SiteChannel";
import type { GameSocketLike } from "../src/transport/ws/ConnectionRecord";

const player = { userId: "sample", image: null };
const account = async () => player;
const noop = () => undefined;
const socket = (connectionId: string, extra: object = {}) => {
  const data = { connectionId, ...extra };
  const sent: unknown[] = [];
  const ws: GameSocketLike = { data, send: (frame) => sent.push(frame), close: noop };
  return { ws, data, sent };
};
const last = (sent: unknown[]) => (sent.at(-1) as { payload: Record<string, string> }).payload;
const fixture = (
  socketAccount: (headers: Headers) => Promise<PlayerAccount | undefined> = account
) => {
  const tabSessions = new TabSessions();
  const channel = createSiteChannel({
    tabSessions,
    sitePresence: new SitePresence(),
    sitePages: new SitePages(),
    socketAccount,
  });
  const send = (ws: GameSocketLike, type: string, payload: object = {}) =>
    channel.handleTabSessionCommand(ws, { id: "test", type: "site.session." + type, payload });
  return { send, tabSessions };
};
const identity = () => ({ account: player, request: new Request("https://example.com/api/ws") });

test("同一连接正在领取身份或已经登记游戏时，后来的绑定不会更换其身份", async () => {
  const { send } = fixture();
  const page = socket("page", identity());
  const pending = send(page.ws, "claim");
  await expect(send(page.ws, "attach", { token: "x".repeat(43) })).rejects.toThrow();
  await pending;
  expect(page.sent).toHaveLength(1);
  await expect(
    send(socket("late", { registeredGames: new Set(["cee"]) }).ws, "claim")
  ).rejects.toThrow();
});

test("只有在线持有者能签发，标签页身份本身不授予账号，凭据不串页且只用一次", async () => {
  const { send } = fixture();
  const page = socket("page", identity());
  const game = socket("game");
  const plain = socket("legacy");
  await send(page.ws, "claim");
  const { token } = last(page.sent);
  await send(plain.ws, "attach", { token });
  expect(plain.data).not.toHaveProperty("account");
  await expect(send(plain.ws, "route")).rejects.toThrow();
  await send(page.ws, "route");
  const { routeGrant } = last(page.sent);
  expect(routeGrant).toMatch(new RegExp(TAB_TOKEN_PATTERN));
  expect(routeGrant).not.toBe(token);
  await expect(send(game.ws, "attach", { token: "x".repeat(43), routeGrant })).rejects.toThrow();
  await send(game.ws, "attach", { token, routeGrant });
  expect(game.data).toMatchObject({ account: player });
  expect(last(game.sent)).toMatchObject({ attached: true });
  expect(last(game.sent)).not.toHaveProperty("account");
  expect(game.data).not.toHaveProperty("clientChannel");
  await expect(send(socket("replay").ws, "attach", { token, routeGrant })).rejects.toThrow();
  await expect(send(game.ws, "route")).rejects.toThrow();
});

test("重查登录会话，失效、被替换和断开后的结果均不签发", async () => {
  for (const current of [undefined, { ...player, userId: "other" }]) {
    const { send } = fixture(async () => current);
    const page = socket("page", identity());
    await send(page.ws, "claim");
    await expect(send(page.ws, "route")).rejects.toThrow();
    expect(page.sent).toHaveLength(1);
  }
  const gate = Promise.withResolvers<PlayerAccount>();
  const { send, tabSessions } = fixture(() => gate.promise);
  const page = socket("page", identity());
  await send(page.ws, "claim");
  const pending = send(page.ws, "route");
  tabSessions.release("page");
  gate.resolve(player);
  await expect(pending).rejects.toThrow();
  expect(page.sent).toHaveLength(1);
});

test("跨域的游客仍是游客，不得覆盖已有账号、Agent 或已登记的游戏连接", async () => {
  const { send } = fixture();
  const page = socket("page");
  await send(page.ws, "claim");
  const { token } = last(page.sent);
  await expect(send(page.ws, "route", { account: player })).rejects.toThrow();
  await send(page.ws, "route");
  const { routeGrant } = last(page.sent);
  for (const extra of [{ isAgent: true }, { registeredGames: new Set(["cee"]) }, identity()]) {
    await expect(
      send(socket("blocked", extra).ws, "attach", { token, routeGrant })
    ).rejects.toThrow();
  }
  await send(page.ws, "route");
  const game = socket("guest");
  await send(game.ws, "attach", { token, routeGrant: last(page.sent).routeGrant });
  expect(game.data).not.toHaveProperty("account");
  expect(last(game.sent)).toMatchObject({ attached: true });
});

test("签发额度有界，过期与持有者断开后旧凭据立即失效", async () => {
  const tabs = new TabSessions();
  const { token, key } = await tabs.claim("page", undefined, noop);
  const grants = await Promise.all(
    Array.from({ length: 6 }, () => tabs.issueRoute("page", account, () => 0))
  );
  await expect(tabs.issueRoute("page", account, () => 1)).rejects.toThrow("过于频繁");
  expect(() => tabs.consumeRoute(key, grants[0], 15_000)).toThrow();
  const other = await tabs.issueRoute("page", account, () => 15_001);
  tabs.release("page");
  await tabs.claim("replacement", token, noop);
  expect(() => tabs.consumeRoute(key, other, 15_002)).toThrow();
});
