import { describe, expect, test } from "bun:test";
import {
  CEE_SPECTATE_APPROVAL_TIMEOUT_MS,
  CEE_SPECTATE_QUEUE_MAX,
} from "../src/application/CEERoomSpectate";
import { createDefaultCEESettings, parseCEESettings } from "../src/shared/CEE";
import { ceeTestHarness, type CEETestClient, type CEETestIdentity } from "./CEENativeFixtures";
import type { ClientChannelProof, PlayerAccount } from "../src/shared/Index";

const account = (id: string): PlayerAccount => ({ userId: id, image: null });
const channel = (clientType: ClientChannelProof["clientType"] = "desktop"): ClientChannelProof => ({
  clientId: `client-${clientType}-1`,
  clientType,
  clientVersion: "1.0.0",
  keyProtection: "hardware",
});
/** 反作弊房里的合法成员：既是客户端接入，又已登录。 */
const trusted = (id: string): CEETestIdentity => ({
  account: account(id),
  clientChannel: channel(),
});

/** 反作弊房只能在建房这一刻开启：房主自己也得是合法成员，否则连房都开不出来。 */
async function antiCheatRoom() {
  const h = ceeTestHarness();
  const host = await h.create("房主", trusted("u-host"), { bakaAntiCheat: true });
  return { h, host };
}

describe("CEE 反作弊房准入", () => {
  test("建房时开启：快照带出标记，供大厅卡片在进房前展示", async () => {
    const { h, host } = await antiCheatRoom();
    expect(h.snapshot(host).bakaAntiCheat).toBe(true);
    expect(h.snapshot(host).settings.bakaAntiCheat).toBe(true);
  });
  test("反作弊房改不回普通房：进房后的设置载荷改不动那一位", async () => {
    const { h, host } = await antiCheatRoom();
    await h.configure(host, { bakaAntiCheat: false, timeLimit: 60 });
    expect(h.snapshot(host).bakaAntiCheat).toBe(true);
    // 其余字段照常生效：锁定的是那一位，不是整份设置。
    expect(h.snapshot(host).settings.timeLimit).toBe(60);
  });
  test("普通房改不出反作弊", async () => {
    const h = ceeTestHarness();
    const host = await h.create("房主", trusted("u-host"));
    await h.configure(host, { bakaAntiCheat: true });
    expect(h.snapshot(host).settings.bakaAntiCheat).toBe(false);
  });
  test("浏览器接入开不出反作弊房", async () => {
    const h = ceeTestHarness();
    await expect(h.create("房主", {}, { bakaAntiCheat: true })).rejects.toMatchObject({
      code: "CLIENT_REQUIRED",
    });
  });
  test("客户端但未登录同样开不出反作弊房", async () => {
    const h = ceeTestHarness();
    await expect(
      h.create("房主", { clientChannel: channel() }, { bakaAntiCheat: true })
    ).rejects.toMatchObject({ code: "LOGIN_REQUIRED" });
  });
  test("浏览器接入被拒：没有通道证明就进不了反作弊房", async () => {
    const { h } = await antiCheatRoom();
    const web = h.connect("浏览器");
    await expect(h.send(web, "cee.room.join", { userName: "浏览器" })).rejects.toMatchObject({
      code: "CLIENT_REQUIRED",
    });
  });
  test("有通道证明但未登录仍被拒：旁观者也要可追溯", async () => {
    const { h } = await antiCheatRoom();
    const guest = h.connect("游客客户端", { clientChannel: channel("mobile") });
    await expect(h.send(guest, "cee.room.join", { userName: "游客" })).rejects.toMatchObject({
      code: "LOGIN_REQUIRED",
    });
  });
  test("客户端且已登录可加入，移动端与桌面端同权", async () => {
    const { h } = await antiCheatRoom();
    const mate = await h.join("玩家二", {
      account: account("u-two"),
      clientChannel: channel("mobile"),
    });
    expect(h.snapshot(mate).players.map((p) => p.name)).toContain("玩家二");
  });
  test("断线重连走同一道准入：证明丢失后旧凭据也进不来", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    const web = h.connect("玩家二-浏览器重连");
    const refused = h.send(web, "cee.room.reconnect", {
      roomId: "1234",
      sessionToken: mate.token!,
    });
    await expect(refused).rejects.toMatchObject({ code: "CLIENT_REQUIRED" });
    const restored = h.connect("玩家二-客户端重连", trusted("u-two"));
    const entry = await h.send(restored, "cee.room.reconnect", {
      roomId: "1234",
      sessionToken: mate.token!,
    });
    expect((entry as { privateState: { playerId: string } }).privateState.playerId).toBe(mate.id!);
    expect(h.snapshot(host).spectateRequests).toEqual([]);
  });
  test("普通房间完全不读通道证明：Web 未登录照常游玩与观战", async () => {
    const h = ceeTestHarness();
    const host = await h.create("房主");
    const mate = await h.join("玩家二");
    const result = (await h.send(mate, "cee.player.spectate", { spectator: true })) as {
      pending: boolean;
      membership: string;
    };
    expect(result).toEqual({ pending: false, membership: "spectator" });
    expect(h.snapshot(host).spectateRequests).toEqual([]);
    expect(h.privateState(mate).spectatePending).toBe(false);
  });
});

describe("CEE 反作弊房旁观审批", () => {
  test("反作弊房切旁观只登记请求，待批准期间不下发答案", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    const viewer = await h.join("观众三", trusted("u-view"));

    const result = (await h.send(viewer, "cee.player.spectate", { spectator: true })) as {
      pending: boolean;
      membership: string;
    };
    expect(result).toEqual({ pending: true, membership: "pendingSpectator" });
    expect(h.snapshot(host).spectateRequests).toEqual([
      { playerId: viewer.id as string, name: "观众三", requestedAt: h.now() },
    ]);
    const pending = h.privateState(viewer);
    expect(pending.spectatePending).toBe(true);
    expect(pending.answer).toBeNull();

    // 待批准不算参与态：既不挡开局，也不被当成玩家。
    await h.ready(mate);
    await h.send(host, "cee.game.start", {});
    expect(h.snapshot(host).spectateRequests).toHaveLength(1);
    expect(h.privateState(viewer).spectatePending).toBe(true);
  });
  test("中途加入者不经批准：即使房间开着旁观可见答案，局中也拿不到答案，揭晓后才公开", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    // 反作弊房里这道门是旁观审批，房间开关不参与：开着也不放行没被批准的人。
    await h.configure(host, { spectatorsSeeAnswers: true });
    await h.ready(mate);
    await h.send(host, "cee.game.start", {});
    const late = await h.join("迟到四", trusted("u-late"));
    expect(h.privateState(late).spectatePending).toBe(false);
    expect(h.privateState(late).answer).toBeNull();
    expect(h.privateState(late).guesses).toEqual([]);
    await h.guess(host, 1);
    expect(h.snapshot(host).phase).toBe("settled");
    expect(h.privateState(late).answer?.id).toBe(1);
  });
  test("开局后批准，旁观者拿到出题人视角：批准就是这道门，不看房间的旁观可见答案开关", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    const viewer = await h.join("观众三", trusted("u-view"));
    expect(h.snapshot(host).settings.spectatorsSeeAnswers ?? false).toBe(false);
    await h.send(viewer, "cee.player.spectate", { spectator: true });
    await h.ready(mate);
    await h.send(host, "cee.game.start", {});

    await h.send(host, "cee.player.approveSpectate", {
      playerId: viewer.id as string,
      approved: true,
    });
    expect(h.snapshot(host).spectateRequests).toEqual([]);
    expect(h.privateState(viewer).spectatePending).toBe(false);
    expect(h.privateState(viewer).answer).not.toBeNull();
    expect(viewer.sent).toContainEqual({
      type: "event",
      event: "cee.player.spectateResult",
      payload: { approved: true },
    });
  });
  test("房主拒绝立即退回参与态，不等超时，且拒绝可归因", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    await h.send(mate, "cee.player.spectate", { spectator: true });

    await h.send(host, "cee.player.approveSpectate", {
      playerId: mate.id as string,
      approved: false,
    });
    expect(h.snapshot(mate).players.find((p) => p.id === mate.id)?.membership).toBe("active");
    expect(h.latest(mate, "cee.player.spectateResult")).toEqual({ approved: false });
  });
  test("超时 120 秒自动转为拒绝，房主挂机不会让请求悬空", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    await h.send(mate, "cee.player.spectate", { spectator: true });

    h.advance(CEE_SPECTATE_APPROVAL_TIMEOUT_MS - 1);
    expect(h.snapshot(host).spectateRequests).toHaveLength(1);
    h.advance(2);
    expect(h.snapshot(host).spectateRequests).toEqual([]);
    expect(h.snapshot(mate).players.find((p) => p.id === mate.id)?.membership).toBe("active");
  });
  test("待批准队列有上限，刷请求骚扰房主会被挡", async () => {
    const { h, host } = await antiCheatRoom();
    const clients: CEETestClient[] = [];
    for (let i = 0; i < CEE_SPECTATE_QUEUE_MAX; i++) {
      const client = await h.join(`观众${i}`, trusted(`u-watch-${i}`));
      await h.send(client, "cee.player.spectate", { spectator: true });
      clients.push(client);
    }
    expect(h.snapshot(host).spectateRequests).toHaveLength(CEE_SPECTATE_QUEUE_MAX);
    const extra = await h.join("观众X", trusted("u-watch-x"));
    await expect(h.send(extra, "cee.player.spectate", { spectator: true })).rejects.toMatchObject({
      code: "SPECTATE_QUEUE_FULL",
    });
    h.passTime(CEE_SPECTATE_APPROVAL_TIMEOUT_MS);
    await h.send(extra, "cee.player.spectate", { spectator: true });
    expect(h.snapshot(host).spectateRequests.map((request) => request.playerId)).toEqual([
      extra.id!,
    ]);
    expect(h.privateState(clients[0]).spectatePending).toBe(false);
  });
  test("重复批准同一请求可归因报错，不由房主误操作二次改身份", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    await h.send(mate, "cee.player.spectate", { spectator: true });
    await h.send(host, "cee.player.approveSpectate", {
      playerId: mate.id as string,
      approved: true,
    });
    await expect(
      h.send(host, "cee.player.approveSpectate", { playerId: mate.id as string, approved: true })
    ).rejects.toMatchObject({ code: "SPECTATE_NOT_PENDING" });
  });
  test("非反作弊房调用审批被拒：这套流程不该在普通房出现", async () => {
    const h = ceeTestHarness();
    const host = await h.create("房主");
    await expect(
      h.send(host, "cee.player.approveSpectate", { playerId: "x", approved: true })
    ).rejects.toMatchObject({ code: "SPECTATE_NOT_PENDING" });
  });
  test("退房即撤销申请，同标签页重进也不能批准旧申请", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = h.connect("玩家二", trusted("u-two"));
    mate.record.tabKey = "a".repeat(64);
    await h.send(mate, "cee.room.join", { userName: "玩家二" });
    const id = mate.id!;
    await h.send(mate, "cee.player.spectate", { spectator: true });
    expect(h.snapshot(host).spectateRequests).toHaveLength(1);

    await h.send(mate, "cee.room.leave", {});
    await h.send(mate, "cee.room.join", { userName: "重进" });
    expect(mate.id).toBe(id);
    expect(h.snapshot(host).spectateRequests).toEqual([]);
    await expect(
      h.send(host, "cee.player.approveSpectate", { playerId: id, approved: true })
    ).rejects.toMatchObject({ code: "SPECTATE_NOT_PENDING" });
    expect(h.snapshot(host).players.find((p) => p.id === id)?.membership).toBe("active");
  });
  test("断线回座保留原申请，重复申请不延长时限，截止时无须等巡检就拒绝审批", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    const requestedAt = h.now();
    await h.send(mate, "cee.player.spectate", { spectator: true });
    h.service.unregisterConnection(mate.record.id);
    h.passTime(CEE_SPECTATE_APPROVAL_TIMEOUT_MS - 1);
    const back = h.connect("回座", trusted("u-two"));
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: mate.token! });
    expect(h.privateState(back).spectatePending).toBe(true);
    await h.send(back, "cee.player.spectate", { spectator: true });
    expect(h.snapshot(host).spectateRequests[0]?.requestedAt).toBe(requestedAt);
    h.passTime(1);
    await expect(
      h.send(host, "cee.player.approveSpectate", { playerId: back.id!, approved: true })
    ).rejects.toMatchObject({ code: "SPECTATE_NOT_PENDING" });
    expect(h.snapshot(host).spectateRequests).toEqual([]);
    expect(h.privateState(back).spectatePending).toBe(false);
  });
  test("开局后只能撤回待审申请，不会变成当局选手，也不能临时切换旁观", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    const viewer = await h.join("观众", trusted("u-view"));
    await h.send(viewer, "cee.player.spectate", { spectator: true });
    await h.ready(mate);
    await h.send(host, "cee.game.start", {});
    await h.send(viewer, "cee.player.spectate", { spectator: false });
    expect(h.snapshot(host).spectateRequests).toEqual([]);
    expect(h.privateState(viewer)).toMatchObject({
      spectatePending: false,
      answer: null,
      guesses: [],
      canGuess: false,
    });
    await expect(h.guess(viewer, 1)).rejects.toMatchObject({ code: "CANNOT_GUESS" });
    await expect(h.send(mate, "cee.player.spectate", { spectator: true })).rejects.toMatchObject({
      code: "INVALID_PHASE",
    });
  });
  test("关闭旁观后清理待批准申请，重新开放时必须重新申请", async () => {
    const { h, host } = await antiCheatRoom();
    const viewer = await h.join("观众", trusted("u-view"));
    await h.send(viewer, "cee.player.spectate", { spectator: true });
    for (const allowSpectators of [false, true]) {
      await h.send(host, "cee.room.update", {
        name: "房间",
        visibility: "public",
        allowSpectators,
      });
      expect(h.snapshot(host).spectateRequests).toEqual([]);
      expect(h.privateState(viewer).spectatePending).toBe(false);
    }
    await expect(
      h.send(host, "cee.player.approveSpectate", { playerId: viewer.id!, approved: true })
    ).rejects.toMatchObject({ code: "SPECTATE_NOT_PENDING" });
    await h.send(viewer, "cee.player.spectate", { spectator: true });
    expect(h.privateState(viewer).spectatePending).toBe(true);
  });
  test("待批准者主动取消旁观即撤回请求", async () => {
    const { h, host } = await antiCheatRoom();
    const mate = await h.join("玩家二", trusted("u-two"));
    await h.send(mate, "cee.player.spectate", { spectator: true });
    await h.send(mate, "cee.player.spectate", { spectator: false });
    expect(h.snapshot(host).spectateRequests).toEqual([]);
    expect(h.snapshot(mate).players.find((p) => p.id === mate.id)?.membership).toBe("active");
  });
});

describe("CEE 反作弊设置的文件兼容", () => {
  test("旧设置文件缺 bakaAntiCheat 时补关，不把老文件判为非法", () => {
    const { bakaAntiCheat: _omitted, ...legacy } = createDefaultCEESettings(2026);
    expect(parseCEESettings(legacy).bakaAntiCheat).toBe(false);
    expect(parseCEESettings({ ...legacy, bakaAntiCheat: true }).bakaAntiCheat).toBe(true);
  });
  test("旧文件同时缺出题方式时两项一起补齐", () => {
    const { bakaAntiCheat: _a, answerMode: _b, ...legacy } = createDefaultCEESettings(2026);
    const restored = parseCEESettings(legacy);
    expect(restored).toMatchObject({ bakaAntiCheat: false, answerMode: "random" });
  });
});
