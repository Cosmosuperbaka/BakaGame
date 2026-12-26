import { describe, expect, test } from "bun:test";
import type { GameRoundRecord } from "../src/domain/GameRecord";
import {
  CEE_SPECTATE_APPROVAL_TIMEOUT_MS,
  CEE_SPECTATE_QUEUE_MAX,
} from "../src/application/CEERoomSpectate";
import { createDefaultCEESettings, parseCEESettings } from "../src/shared/CEE";
import {
  ceeTestHarness,
  character,
  type CEETestClient,
  type CEETestIdentity,
} from "./CEENativeFixtures";
import type { ClientChannelProof, PlayerAccount } from "../src/shared/Index";
import { CEEImageHints } from "../src/infrastructure/CEEImageHints";
import { deferred } from "./support/Deferred";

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

describe("CEE 局中重建席位", () => {
  const joinWithTab = async (h: ReturnType<typeof ceeTestHarness>) => {
    const guest = h.connect("玩家", trusted("u-guest"));
    guest.record.tabKey = "b".repeat(64);
    await h.send(guest, "cee.room.join", { userName: "玩家" });
    return guest;
  };
  const leaveAndJoin = async (h: ReturnType<typeof ceeTestHarness>, guest: CEETestClient) => {
    const { id, token } = guest;
    await h.send(guest, "cee.room.leave", {});
    await h.send(guest, "cee.room.join", { userName: "重进" });
    expect(guest.id).toBe(id!);
    expect(guest.token).not.toBe(token!);
  };
  const expectObserver = (h: ReturnType<typeof ceeTestHarness>, guest: CEETestClient) => {
    expect(h.snapshot(guest).players.find((p) => p.id === guest.id)).toMatchObject({
      status: "observing",
      attempts: 0,
      marks: "",
      syncCompleted: false,
    });
    expect(h.privateState(guest)).toMatchObject({
      answer: null,
      guesses: [],
      bannedCharacterIds: [],
      canGuess: false,
      canSurrender: false,
      imageHintAvailable: false,
      deadlineAt: null,
    });
  };

  for (const role of ["猜题人", "出题人"] as const) {
    test(`${role}退房后换号旁观，停机恢复也不转移得分和回放归属`, async () => {
      const records: GameRoundRecord[] = [];
      const gameRecorder = {
        record(round: GameRoundRecord) {
          records.push(round);
          return null;
        },
        finishRoom() {},
      };
      const h = ceeTestHarness({}, undefined, { gameRecorder });
      const host = await h.create("房主", trusted("u-host"), { bakaAntiCheat: true });
      const guest = await joinWithTab(h);
      if (role === "猜题人") {
        await h.ready(guest);
        await h.send(host, "cee.game.start", {});
        await h.guess(guest, 2);
      } else {
        await h.chooseSetter(host, guest.id!);
        await h.send(guest, "cee.game.setAnswer", { characterId: 1, hints: [] });
      }
      await h.send(guest, "cee.room.leave", {});
      const other = h.connect("新旁观", trusted("u-other"));
      other.record.tabKey = guest.record.tabKey;
      await h.send(other, "cee.room.join", { userName: "新旁观" });
      expect(other.id).toBe(guest.id!);
      // 旁观席也能再次离开，不能把原参赛者的信息覆盖掉。
      await leaveAndJoin(h, other);
      const restored = ceeTestHarness({}, undefined, { gameRecorder });
      expect(restored.service.restoreSnapshots(h.service.exportSnapshots(), h.now())).toBe(1);
      const owner = restored.connect("房主", trusted("u-host"));
      await restored.send(owner, "cee.room.reconnect", {
        roomId: "1234",
        sessionToken: host.token!,
      });
      await restored.guess(owner, 1);
      const snapshot = restored.snapshot(owner);
      expect(snapshot.phase).toBe("settled");
      expect(snapshot.players.find((p) => p.id === other.id)?.score).toBe(0);
      const detail = snapshot.roundSummary?.scores.find((s) => s.playerId === guest.id);
      expect(detail?.playerName).toBe("玩家");
      if (role === "猜题人") expect(detail?.partial).toBe(1);
      expect(records).toHaveLength(1);
      expect(records[0]!.players.find((p) => p.playerId === guest.id)).toMatchObject({
        name: "玩家",
        userId: "u-guest",
        score: detail!.score,
      });
      expect(records[0]!.players.some((p) => p.userId === "u-other")).toBe(false);
      if (role === "出题人") expect(records[0]!.summary.setter).toBe("玩家");
      expect(JSON.stringify(snapshot)).not.toContain("u-guest");
    });
  }

  for (const bakaAntiCheat of [false, true]) {
    test(`${bakaAntiCheat ? "反作弊房" : "普通房"}退房重进只有旁观权限，恢复快照保留旁观，下一局可正常参赛`, async () => {
      const h = ceeTestHarness();
      const host = await h.create("房主", trusted("u-host"), { bakaAntiCheat });
      const guest = await joinWithTab(h);
      await h.configure(host, { globalPick: true, spectatorsSeeAnswers: bakaAntiCheat });
      await h.ready(guest);
      await h.send(host, "cee.game.start", {});
      await h.guess(guest, 2);
      await h.guess(host, 3);
      expect(h.privateState(guest).bannedCharacterIds).toContain(3);
      await leaveAndJoin(h, guest);
      expectObserver(h, guest);
      await expect(h.guess(guest, 1)).rejects.toMatchObject({ code: "CANNOT_GUESS" });
      await expect(h.send(guest, "cee.game.surrender", {})).rejects.toMatchObject({
        code: "CANNOT_SURRENDER",
      });

      const restored = ceeTestHarness();
      expect(restored.service.restoreSnapshots(h.service.exportSnapshots(), h.now())).toBe(1);
      const back = restored.connect("恢复", trusted("u-guest"));
      await restored.send(back, "cee.room.reconnect", {
        roomId: "1234",
        sessionToken: guest.token!,
      });
      expectObserver(restored, back);
      const owner = restored.connect("房主", trusted("u-host"));
      await restored.send(owner, "cee.room.reconnect", {
        roomId: "1234",
        sessionToken: host.token!,
      });
      await restored.guess(owner, 1);
      expect(restored.privateState(back).answer?.id).toBe(1);
      expect(restored.snapshot(back).roundSummary?.guesses.map((g) => g.character.id)).toEqual([
        2, 3, 1,
      ]);
      expect(
        restored.snapshot(back).roundSummary?.scores.find((s) => s.playerId === back.id)?.partial
      ).toBe(1);
      await restored.send(owner, "cee.game.start", {});
      expect(restored.privateState(back)).toMatchObject({
        canGuess: true,
        answer: null,
        guesses: [],
      });
    });
  }

  test("队友后续猜测、胜出或认输均不改写重进者的旁观席", async () => {
    for (const won of [true, false]) {
      const { h, host } = await antiCheatRoom();
      const guest = await joinWithTab(h);
      const mate = await h.join("队友", trusted("u-mate"));
      await h.configure(host, { nonstopMode: true, globalPick: true });
      for (const member of [guest, mate]) await h.send(member, "cee.player.team", { team: 1 });
      await h.ready(guest, mate);
      await h.send(host, "cee.game.start", {});
      await leaveAndJoin(h, guest);
      await h.guess(mate, 3);
      expectObserver(h, guest);
      if (won) await h.guess(mate, 1);
      else await h.send(mate, "cee.game.surrender", {});
      expect(h.privateState(mate).answer?.id).toBe(1);
      expectObserver(h, guest);
    }
  });

  test("出题人退房重建席位后不继承出题权限，未离席的出题队友仍可观看", async () => {
    const { h, host } = await antiCheatRoom();
    const setter = await joinWithTab(h);
    const mate = await h.join("队友", trusted("u-mate"));
    for (const member of [setter, mate]) await h.send(member, "cee.player.team", { team: 1 });
    await h.chooseSetter(host, setter.id!);
    await h.send(setter, "cee.game.setAnswer", { characterId: 1, hints: [] });
    await leaveAndJoin(h, setter);
    await h.guess(host, 3);
    expectObserver(h, setter);
    expect(h.privateState(mate).answer?.id).toBe(1);
    expect(h.privateState(mate).guesses).toHaveLength(1);
  });
});

describe("CEE 异步操作的原连接归属", () => {
  test("同标签页并发入房复用已落座的席位，不重置会话和昵称", async () => {
    const { h, host } = await antiCheatRoom();
    const first = h.connect("首次", trusted("u-guest"));
    const second = h.connect("刷新", trusted("u-guest"));
    first.record.tabKey = second.record.tabKey = "c".repeat(64);
    await Promise.all([
      h.send(first, "cee.room.join", { userName: "首次" }),
      h.send(second, "cee.room.join", { userName: "刷新" }),
    ]);
    expect(second.token).toBe(first.token!);
    expect(h.snapshot(host).players.map((p) => p.name)).toEqual(["房主", "首次"]);
    expect(first.closed).toHaveLength(1);
    await h.ready(second);
  });

  test("更改口令期间房主换连接，旧请求不能再改房间设置", async () => {
    const { h, host } = await antiCheatRoom();
    const pending = h.send(host, "cee.room.update", {
      name: "改名",
      visibility: "private",
      password: "测试口令",
      allowSpectators: false,
    });
    const back = h.connect("重连", trusted("u-host"));
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    await expect(pending).rejects.toMatchObject({ code: "SESSION_INVALID" });
    expect(h.snapshot(back)).toMatchObject({
      name: "测试房间",
      visibility: "public",
      allowSpectators: true,
    });
  });

  test("入房等待期间口令被更换，旧口令不能落座，使用新口令可加入", async () => {
    const { h, host } = await antiCheatRoom();
    await h.send(host, "cee.room.update", {
      name: "私密房",
      visibility: "private",
      allowSpectators: true,
      password: "原口令",
    });
    const newDigest = await Bun.password.hash("新口令");
    const guest = h.connect("玩家", trusted("u-guest"));
    const pending = h.send(guest, "cee.room.join", { userName: "玩家", password: "原口令" });
    // 固定另一次改密在口令校验返回之前完成，避免依赖两次异步计算的快慢。
    h.service.state.rooms.get("1234")!.passwordHash = newDigest;
    await expect(pending).rejects.toMatchObject({ code: "PASSWORD_INCORRECT" });
    expect(guest.record.roomId).toBeUndefined();
    await h.send(guest, "cee.room.join", { userName: "玩家", password: "新口令" });
    expect(h.snapshot(host).players).toHaveLength(2);
  });

  test("随机出题等待期间房主换连接，旧准备任务结束后仍可正常开局", async () => {
    const load = deferred<ReturnType<typeof character>>();
    const h = ceeTestHarness({ chooseRandomCharacter: () => load.promise });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, {});
    await h.ready(guest);
    const pending = h.send(host, "cee.game.start", {});
    const back = h.connect("重连");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    load.resolve(character(1));
    await expect(pending).rejects.toMatchObject({ code: "ROUND_CANCELLED" });
    expect(h.snapshot(back).phase).toBe("waiting");
    await h.ready(guest);
    await h.send(back, "cee.game.start", {});
    expect(h.privateState(back).canGuess).toBe(true);
  });

  test("等待私密房口令期间接管页面，建房或加入均不落座，解除接管后可以重试", async () => {
    const h = ceeTestHarness();
    const host = h.connect("房主", trusted("u-host"));
    const guest = h.connect("玩家", trusted("u-guest"));
    let driven = false;
    host.record.agentDriven = guest.record.agentDriven = () => driven;
    const create = () =>
      h.send(host, "cee.room.create", {
        source: "native",
        roomId: "1234",
        name: "私密房",
        userName: "房主",
        visibility: "private",
        password: "测试口令",
        bakaAntiCheat: true,
        allowSpectators: true,
        allowAgents: true,
      });
    const creating = create();
    driven = true;
    await expect(creating).rejects.toMatchObject({ code: "AGENTS_NOT_ALLOWED" });
    expect(h.service.state.isRoomIdTaken("1234")).toBe(false);
    expect(host.record.roomId).toBeUndefined();
    driven = false;
    await create();
    const join = () => h.send(guest, "cee.room.join", { userName: "玩家", password: "测试口令" });
    const joining = join();
    driven = true;
    await expect(joining).rejects.toMatchObject({ code: "AGENTS_NOT_ALLOWED" });
    expect(guest.record.roomId).toBeUndefined();
    expect(h.snapshot(host).players).toHaveLength(1);
    expect(guest.sent).toEqual([]);
    driven = false;
    await join();
    expect(h.snapshot(host).players).toHaveLength(2);
  });

  test("猜测查询期间换连接，旧结果不扣次，新连接保留原猜测并继续行动", async () => {
    const load = deferred<ReturnType<typeof character>>();
    const h = ceeTestHarness({
      getCharacter: async (id) => (id === 4 ? load.promise : character(id)),
    });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, {});
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(guest, 3);
    const pending = h.guess(guest, 4);
    const back = h.connect("重连");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    load.resolve(character(4));
    await expect(pending).rejects.toMatchObject({ code: "ROUND_CANCELLED" });
    expect(h.privateState(back).guesses.map((g) => g.character.id)).toEqual([3]);
    await h.guess(back, 1);
    expect(h.snapshot(back).roundSummary?.winners[0].playerId).toBe(guest.id!);
  });

  test("重连后可以立即重新猜测，旧查询收尾不能清掉新猜测的占位", async () => {
    const oldLoad = deferred<ReturnType<typeof character>>();
    const newLoad = deferred<ReturnType<typeof character>>();
    const h = ceeTestHarness({
      getCharacter: (id) => (id === 3 ? oldLoad.promise : newLoad.promise),
    });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, {});
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    const oldGuess = h.guess(guest, 3);
    const back = h.connect("重连");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    const newGuess = h.guess(back, 4).then(
      () => "accepted",
      (error) => error.code as string
    );
    oldLoad.resolve(character(3));
    await expect(oldGuess).rejects.toMatchObject({ code: "ROUND_CANCELLED" });
    await expect(h.guess(back, 1)).rejects.toMatchObject({ code: "ACTION_PENDING" });
    newLoad.resolve(character(4));
    expect(await newGuess).toBe("accepted");
    expect(h.privateState(back).guesses.map((guess) => guess.character.id)).toEqual([4]);
  });

  test("手动答案查询期间换连接，旧连接不能提交，回座者仍可出题", async () => {
    const load = deferred<ReturnType<typeof character>>();
    const h = ceeTestHarness({ getCharacter: () => load.promise });
    const host = await h.create();
    const setter = await h.join("出题人");
    await h.chooseSetter(host, setter.id!);
    const pending = h.send(setter, "cee.game.setAnswer", { characterId: 1, hints: [] });
    const back = h.connect("重连");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: setter.token! });
    load.resolve(character(1));
    await expect(pending).rejects.toMatchObject({ code: "ROUND_CANCELLED" });
    expect(h.privateState(back).canSetAnswer).toBe(true);
    await h.send(back, "cee.game.setAnswer", { characterId: 1, hints: [] });
    expect(h.snapshot(host).phase).toBe("guessing");
  });

  test("提示地址返回前退房，旧席位不能再发起图片处理", async () => {
    const image = deferred<string>();
    let renders = 0;
    const hints = new CEEImageHints();
    hints.render = async () => {
      renders++;
      return "测试图片";
    };
    const h = ceeTestHarness({ resolveCharacterImage: () => image.promise }, hints);
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { maxAttempts: 2, useImageHint: 2 });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    const pending = h.send(guest, "cee.game.imageHint", {});
    await h.send(guest, "cee.room.leave", {});
    image.resolve("https://example.com/image");
    await expect(pending).rejects.toMatchObject({ code: "HINT_LOCKED" });
    expect(renders).toBe(0);
  });

  test("提示生成中换连接，旧请求拿不到结果，原席位重连后仍可获取", async () => {
    const rendering = deferred<string>();
    const started = deferred();
    const hints = new CEEImageHints();
    hints.render = () => {
      started.resolve();
      return rendering.promise;
    };
    const h = ceeTestHarness({}, hints);
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { maxAttempts: 2, useImageHint: 2 });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    const pending = h.send(guest, "cee.game.imageHint", {});
    await started.promise;
    const back = h.connect("重连");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    rendering.resolve("测试图片");
    await expect(pending).rejects.toMatchObject({ code: "HINT_LOCKED" });
    expect(await h.send(back, "cee.game.imageHint", {})).toEqual({ dataUrl: "测试图片" });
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
