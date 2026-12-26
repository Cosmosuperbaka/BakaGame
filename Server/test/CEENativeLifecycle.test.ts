import { afterEach, describe, expect, test } from "bun:test";
import { ceeTestHarness, character } from "./CEENativeFixtures";
import { countingHasher } from "./room/RoomKernelFixtures";
import { deferred } from "./support/Deferred";
import { ROOM_ID_TEST_MODE, type CEECharacterView } from "../src/shared/Index";
import type { CEEDataProvider } from "../src/infrastructure/CEEData";
import {
  HOST_RECONNECT_TIMEOUT_MS,
  JOIN_PASSWORD_MAX_ATTEMPTS,
  JOIN_PASSWORD_ROOM_MAX_ATTEMPTS,
  JOIN_PASSWORD_WINDOW_MS,
  PLAYER_OFFLINE_CLEANUP_TIMEOUT_MS,
  ROOM_EMPTY_GRACE_PERIOD_MS,
  ROOM_IDLE_TIMEOUT_MS,
} from "../src/config/Constants";

const active: ReturnType<typeof ceeTestHarness>[] = [];
const harness = (
  data: Partial<CEEDataProvider> = {},
  options?: Parameters<typeof ceeTestHarness>[2]
) => {
  const result = ceeTestHarness(data, undefined, options);
  active.push(result);
  return result;
};
/** 房主一人开局的用例放在测试房里。 */
const solo = (data: Partial<CEEDataProvider> = {}) => {
  const result = ceeTestHarness(data, undefined, { roomId: ROOM_ID_TEST_MODE });
  active.push(result);
  return result;
};
afterEach(() => {
  active.splice(0).forEach((test) => test.service.close());
});

describe("CEE 会话与异步边界", () => {
  test("同队异步提交期间拒绝第二份猜测，数据库完成后只消耗一次机会", async () => {
    const load = deferred<CEECharacterView>();
    const h = harness({ getCharacter: async () => load.promise });
    const host = await h.create();
    const mate = await h.join("队友");
    await h.configure(host, {});
    await h.send(host, "cee.player.team", { team: 1 });
    await h.send(mate, "cee.player.team", { team: 1 });
    await h.ready(mate);
    await h.send(host, "cee.game.start", {});
    const first = h.guess(host, 3);
    await expect(h.guess(mate, 4)).rejects.toMatchObject({ code: "ACTION_PENDING" });
    load.resolve(character(3));
    await first;
    expect(h.snapshot(host).players.map((player) => player.attempts)).toEqual([1, 1]);
    expect(h.privateState(host).guesses).toHaveLength(1);
  });

  test("独立玩家可并发查询，先返回的赢家结束普通局，另一份迟到查询不能改写结算", async () => {
    const load = deferred<CEECharacterView>();
    const h = harness({ getCharacter: async () => load.promise });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, {});
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    const late = h.guess(guest, 3);
    await h.guess(host, 1);
    load.resolve(character(3));
    await expect(late).rejects.toMatchObject({ code: "INVALID_PHASE" });
    expect(h.snapshot(host).roundSummary!.guesses).toHaveLength(1);
    expect(h.snapshot(host).roundSummary!.winners[0].playerId).toBe(host.id!);
  });

  test("查询期间最后一次时限到期会耗尽机会，迟到资料不能重新获胜", async () => {
    const load = deferred<CEECharacterView>();
    const h = harness({ getCharacter: async () => load.promise });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { timeLimit: 15, maxAttempts: 1, nonstopMode: true });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    const late = h.guess(host, 3);
    h.advance(15_000);
    load.resolve(character(3));
    await expect(late).rejects.toMatchObject({ code: "INVALID_PHASE" });
    expect(h.snapshot(host).roundSummary!.winners).toEqual([]);
    expect(h.snapshot(host).players.map((player) => player.attempts)).toEqual([1, 1]);
  });

  test("同局首次读取角色后冻结反馈，随后资料更新不改变重复猜测结果", async () => {
    let calls = 0;
    const h = solo({
      getCharacter: async (id) => ({ ...character(id), popularity: ++calls === 1 ? 10 : 10000 }),
    });
    const host = await h.create();
    await h.configure(host, {});
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 3);
    await h.guess(host, 3);
    expect(calls).toBe(1);
    expect(h.privateState(host).guesses.map((guess) => guess.feedback.popularity.value)).toEqual([
      10, 10,
    ]);
  });

  test("房主重连宽限内保留权限和会话，宽限后转移给在线玩家", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, {});
    h.service.unregisterConnection(host.record.id);
    h.advance(HOST_RECONNECT_TIMEOUT_MS - 1);
    expect(h.snapshot(guest).hostPlayerId).toBe(host.id!);
    const recovered = h.connect("恢复房主");
    await h.send(recovered, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    expect(h.snapshot(recovered).hostPlayerId).toBe(host.id!);
    expect(recovered.id).toBe(host.id!);
    h.service.unregisterConnection(recovered.record.id);
    h.advance(HOST_RECONNECT_TIMEOUT_MS);
    expect(h.snapshot(guest).hostPlayerId).toBe(guest.id!);
    const oldHost = h.connect("旧房主");
    await h.send(oldHost, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    expect(h.snapshot(oldHost).hostPlayerId).toBe(guest.id!);
    await expect(
      h.send(oldHost, "cee.room.transferHost", { playerId: host.id! })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("连接替换只允许最新会话操作，凭据不会出现在公共快照", async () => {
    const h = harness();
    const host = await h.create();
    const replacement = h.connect("替换");
    await h.send(replacement, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    expect(host.closed[0].code).toBe(4001);
    expect(h.snapshot(replacement).players[0].online).toBe(true);
    expect(JSON.stringify(h.snapshot(replacement))).not.toContain(host.token!);
    expect(h.service.getHealthSnapshot().onlinePlayerCount).toBe(1);
  });

  test("同步局未行动者断线后立即推进，重连恢复自己的次数与下一轮", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { syncMode: true, nonstopMode: true });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 3);
    expect(h.privateState(host).canGuess).toBe(false);
    h.service.unregisterConnection(guest.record.id);
    expect(h.snapshot(host).syncRound).toBe(2);
    expect(h.privateState(host).canGuess).toBe(true);
    const recovered = h.connect("恢复");
    await h.send(recovered, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    expect(h.privateState(recovered).canGuess).toBe(true);
    expect(h.snapshot(recovered).players.find((player) => player.id === guest.id)?.attempts).toBe(
      0
    );
  });

  test("后台控制口：移走房主后重选房主并推进同步局，关房通知全员", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    const third = await h.join("第三人");
    await h.configure(host, { syncMode: true, nonstopMode: true });
    await h.ready(guest, third);
    await h.send(host, "cee.game.start", {});
    await h.guess(guest, 3);
    await h.guess(third, 3);
    const [room] = h.service.adminListRooms();
    expect(room).toMatchObject({ game: "cee", roomId: "1234", phase: "guessing", hidden: false });
    expect(room!.players.filter((player) => player.host).map((player) => player.name)).toEqual([
      "房主",
    ]);

    h.service.adminKickPlayer("1234", host.id!);
    expect(host.sent.find((packet) => packet.event === "cee.player.kicked")?.payload).toEqual({
      reason: "你已被管理员移出房间",
    });
    expect(h.snapshot(guest).hostPlayerId).toBe(guest.id!);
    expect(h.snapshot(guest).syncRound).toBe(2);
    expect(() => h.service.adminKickPlayer("1234", host.id!)).toThrow(
      expect.objectContaining({ code: "PLAYER_NOT_FOUND" })
    );

    h.service.adminCloseRoom("1234");
    expect(third.sent.find((packet) => packet.event === "cee.room.closed")?.payload).toEqual({
      reason: "房间已被管理员关闭",
    });
    expect(h.service.adminListRooms()).toEqual([]);
    expect(() => h.service.adminCloseRoom("1234")).toThrow(
      expect.objectContaining({ code: "ROOM_NOT_FOUND" })
    );
  });

  test("踢出等待者解除同步阻塞，旧令牌失效且被踢者不能继续猜测", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { syncMode: true, nonstopMode: true });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 3);
    await h.send(host, "cee.room.kick", { playerId: guest.id! });
    expect(h.snapshot(host).syncRound).toBe(2);
    expect(h.privateState(host).canGuess).toBe(true);
    expect(guest.sent.some((packet) => packet.event === "cee.player.kicked")).toBe(true);
    const recovered = h.connect("尝试恢复");
    await expect(
      h.send(recovered, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! })
    ).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
  });

  test("中途加入只观战，下局准备后参加，关闭观战的房间拒绝中途加入", async () => {
    const h = solo();
    const host = await h.create();
    await h.configure(host, {});
    await h.send(host, "cee.game.start", {});
    const late = await h.join("迟到");
    expect(h.privateState(late).canGuess).toBe(false);
    // 中途加入是零门槛的旁观位：局中不给答案，揭晓后才公开。
    expect(h.privateState(late).answer).toBeNull();
    await h.guess(host, 1);
    expect(h.privateState(late).answer?.id).toBe(1);
    await h.send(host, "cee.game.next", {});
    await h.ready(late);
    await h.send(host, "cee.game.start", {});
    expect(h.privateState(late).canGuess).toBe(true);
    await h.guess(host, 1);
    await h.send(host, "cee.game.next", {});
    await h.send(host, "cee.room.update", {
      name: "关闭观战",
      visibility: "public",
      allowSpectators: false,
    });
    await h.ready(late);
    await h.send(host, "cee.game.start", {});
    await expect(h.join("禁止迟到")).rejects.toMatchObject({ code: "SPECTATING_DISABLED" });
  });

  test("作品搜索禁用只约束正在猜题者，观战者仍可浏览", async () => {
    const h = solo();
    const host = await h.create();
    const observer = await h.join("观战者");
    await h.configure(host, { subjectSearch: false });
    await h.send(observer, "cee.player.spectate", { spectator: true });
    await h.send(host, "cee.game.start", {});
    await expect(h.send(host, "cee.subject.search", { keyword: "作品" })).rejects.toMatchObject({
      code: "SUBJECT_SEARCH_DISABLED",
    });
    await expect(h.send(host, "cee.subject.characters", { subjectId: 100 })).rejects.toMatchObject({
      code: "SUBJECT_SEARCH_DISABLED",
    });
    expect(await h.send(observer, "cee.subject.characters", { subjectId: 100 })).toHaveProperty(
      "results"
    );
  });

  test("手动出题人断线自动取消，重新选人后可继续开局", async () => {
    const h = solo();
    const host = await h.create();
    const setter = await h.join("出题人");
    await h.chooseSetter(host, setter.id!);
    h.service.unregisterConnection(setter.record.id);
    expect(h.snapshot(host).phase).toBe("waiting");
    expect(h.snapshot(host).setterPlayerId).toBeNull();
    await h.configure(host, {});
    await h.send(host, "cee.game.start", {});
    expect(h.snapshot(host).phase).toBe("guessing");
  });

  test("唯一猜题人刷新不会判负，恢复后继续同局并可猜中", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("猜题人");
    await h.configure(host, {});
    await h.chooseSetter(host, host.id!);
    await h.send(host, "cee.game.setAnswer", { characterId: 1, hints: [] });
    await h.guess(guest, 3);
    h.service.unregisterConnection(guest.record.id);
    expect(h.snapshot(host).phase).toBe("guessing");
    expect(h.snapshot(host).roundSummary).toBeNull();
    const restored = h.connect("恢复连接");
    await h.send(restored, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    expect(h.privateState(restored).guesses).toHaveLength(1);
    await h.guess(restored, 1);
    expect(h.snapshot(host).roundSummary!.winners[0].playerId).toBe(guest.id!);
    expect(h.snapshot(host).roundNumber).toBe(1);
  });

  test("最后一个离线猜题人过期清除后结束对局", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("猜题人");
    await h.configure(host, {});
    await h.chooseSetter(host, host.id!);
    await h.send(host, "cee.game.setAnswer", { characterId: 1, hints: [] });
    h.service.unregisterConnection(guest.record.id);
    h.advance(180_000);
    expect(h.snapshot(host).phase).toBe("settled");
    expect(h.snapshot(host).roundSummary!.winners).toEqual([]);
  });

  test("取消后同一时刻重开，不接受之前自动出题任务的迟到答案", async () => {
    const first = deferred<CEECharacterView>(),
      second = deferred<CEECharacterView>();
    let calls = 0;
    const h = solo({
      chooseRandomCharacter: async () => (++calls === 1 ? first.promise : second.promise),
    });
    const host = await h.create();
    await h.configure(host, {});
    const previous = h.send(host, "cee.game.start", {});
    await h.send(host, "cee.game.cancel", {});
    const current = h.send(host, "cee.game.start", {});
    first.resolve(character(3));
    const outcome = await previous.then(
      () => "accepted",
      (error) => error.code as string
    );
    second.resolve(character(1));
    const currentOutcome = await current.then(
      () => "accepted",
      (error) => error.code as string
    );
    expect(outcome).toBe("ROUND_CANCELLED");
    expect(currentOutcome).toBe("accepted");
    await h.guess(host, 1);
    expect(h.snapshot(host).roundSummary!.answer.id).toBe(1);
  });

  test("同步同轮都选过的角色可以由原猜测者再次使用", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { syncMode: true, nonstopMode: true, globalPick: true });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 3);
    await h.guess(guest, 3);
    expect(h.privateState(host).bannedCharacterIds).not.toContain(3);
    await h.guess(host, 3);
    expect(h.snapshot(host).players.find((player) => player.id === host.id)?.attempts).toBe(2);
  });

  test("同步猜测查询跨过超时换轮后拒绝旧动作，不替玩家在新一轮提前猜测", async () => {
    const load = deferred<CEECharacterView>();
    const h = harness({ getCharacter: async () => load.promise });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { syncMode: true, nonstopMode: true, timeLimit: 15 });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    const previousRound = h.guess(host, 3);
    h.advance(15_000);
    expect(h.snapshot(host).syncRound).toBe(2);
    load.resolve(character(3));
    await expect(previousRound).rejects.toMatchObject({ code: "ROUND_CANCELLED" });
    expect(h.snapshot(host).players.find((player) => player.id === host.id)?.attempts).toBe(1);
    expect(h.privateState(host).guesses).toHaveLength(0);
    expect(h.privateState(host).canGuess).toBe(true);
  });

  test("同一角色并发读取期间资料变化，全局冻结首次已接受版本用于整局所有玩家", async () => {
    const first = deferred<CEECharacterView>(),
      second = deferred<CEECharacterView>();
    let calls = 0;
    const h = harness({
      getCharacter: async () => (++calls === 1 ? first.promise : second.promise),
    });
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { nonstopMode: true });
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    const firstGuess = h.guess(host, 3),
      secondGuess = h.guess(guest, 3);
    first.resolve({ ...character(3), popularity: 10 });
    await firstGuess;
    second.resolve({ ...character(3), popularity: 10000 });
    await secondGuess;
    expect(h.privateState(host).guesses[0].feedback.popularity.value).toBe(10);
    expect(h.privateState(guest).guesses[0].feedback.popularity.value).toBe(10);
    await h.guess(host, 3);
    expect(h.privateState(host).guesses[1].feedback.popularity.value).toBe(10);
  });

  test("私密房必须有密码，缺密码与错密码分别给出可提示的错误码", async () => {
    const h = harness();
    const host = h.connect("房主");
    await expect(
      h.send(host, "cee.room.create", {
        source: "native",
        roomId: "1234",
        name: "加密房",
        userName: "房主",
        visibility: "private",
        allowSpectators: true,
        password: "  ",
      })
    ).rejects.toMatchObject({ code: "PASSWORD_REQUIRED" });
    await h.send(host, "cee.room.create", {
      source: "native",
      roomId: "1234",
      name: "加密房",
      userName: "房主",
      visibility: "private",
      allowSpectators: true,
      password: " 正确密码 ",
    });
    const guest = h.connect("玩家");
    await expect(h.send(guest, "cee.room.join", { userName: "玩家" })).rejects.toMatchObject({
      code: "PASSWORD_REQUIRED",
    });
    await expect(
      h.send(guest, "cee.room.join", { userName: "玩家", password: "错误" })
    ).rejects.toMatchObject({ code: "PASSWORD_INCORRECT" });
    await h.send(guest, "cee.room.join", { userName: "玩家", password: "正确密码" });
    expect(h.snapshot(host).players).toHaveLength(2);
  });

  test("密码尝试超过上限后连正确密码也拒绝，其它连接不受影响，窗口过后恢复", async () => {
    const h = harness();
    const host = h.connect("房主");
    await h.send(host, "cee.room.create", {
      source: "native",
      roomId: "1234",
      name: "加密房",
      userName: "房主",
      visibility: "private",
      allowSpectators: true,
      password: "正确密码",
    });
    const attacker = h.connect("尝试者");
    for (let attempt = 0; attempt < JOIN_PASSWORD_MAX_ATTEMPTS; attempt++) {
      await expect(
        h.send(attacker, "cee.room.join", { userName: "尝试者", password: `猜测${attempt}` })
      ).rejects.toMatchObject({ code: "PASSWORD_INCORRECT" });
    }
    await expect(
      h.send(attacker, "cee.room.join", { userName: "尝试者", password: "正确密码" })
    ).rejects.toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
    const friend = h.connect("朋友");
    await h.send(friend, "cee.room.join", { userName: "朋友", password: "正确密码" });
    h.advance(60_001);
    await h.send(attacker, "cee.room.join", { userName: "尝试者", password: "正确密码" });
    expect(h.snapshot(host).players.map((player) => player.name)).toEqual([
      "房主",
      "朋友",
      "尝试者",
    ]);
  });

  test("同一房间的密码尝试有聚合额度：多开连接换不来更多爆破次数", async () => {
    const passwordHasher = countingHasher();
    const h = harness({}, { passwordHasher });
    const host = h.connect("房主");
    await h.send(host, "cee.room.create", {
      source: "native",
      roomId: "1234",
      name: "加密房",
      userName: "房主",
      visibility: "private",
      allowSpectators: true,
      password: "正确密码",
    });
    const sockets = Array.from(
      { length: JOIN_PASSWORD_ROOM_MAX_ATTEMPTS / JOIN_PASSWORD_MAX_ATTEMPTS + 1 },
      (_, index) => h.connect(`尝试者${index}`)
    );
    const burst = sockets.slice(0, -1);
    for (const socket of burst) {
      for (let attempt = 0; attempt < JOIN_PASSWORD_MAX_ATTEMPTS; attempt++) {
        await expect(
          h.send(socket, "cee.room.join", { userName: "尝试者", password: `猜测${attempt}` })
        ).rejects.toMatchObject({ code: "PASSWORD_INCORRECT" });
      }
    }

    // 最后一条连接自己一次都没试过，房间聚合额度已被前面的连接用光。
    const overflow = sockets[sockets.length - 1]!;
    await expect(
      h.send(overflow, "cee.room.join", { userName: "溢出者", password: "错误" })
    ).rejects.toMatchObject({ code: "TOO_MANY_ATTEMPTS" });
    // 先计数再校验：正确密码同样被拒，攻击者分不清是额度用完还是口令猜中。
    await expect(
      h.send(overflow, "cee.room.join", { userName: "溢出者", password: "正确密码" })
    ).rejects.toMatchObject({ code: "TOO_MANY_ATTEMPTS" });

    expect(passwordHasher.calls.verify).toBe(JOIN_PASSWORD_ROOM_MAX_ATTEMPTS);
    h.advance(JOIN_PASSWORD_WINDOW_MS + 1);
    await h.send(overflow, "cee.room.join", { userName: "溢出者", password: "正确密码" });
    expect(passwordHasher.calls.verify).toBe(JOIN_PASSWORD_ROOM_MAX_ATTEMPTS + 1);
    expect(h.snapshot(host).players.map((player) => player.name)).toEqual(["房主", "溢出者"]);
  });

  test("私密房创建途中并发加入：房间尚不可见，无口令与带口令都被拒，创建完成后仍只有房主", async () => {
    const h = harness();
    const host = h.connect("房主");
    const intruder = h.connect("闯入者");
    // 不 await：建房在算口令摘要期间让出事件循环，闯入者的请求恰在这段窗口里到达。
    const creating = h.send(host, "cee.room.create", {
      source: "native",
      roomId: "1234",
      name: "加密房",
      userName: "房主",
      visibility: "private",
      allowSpectators: true,
      password: "正确密码",
    });
    // 窗口里房间还没登记：大厅与后台看不到，入房无论带不带口令都找不到房间。
    expect(h.service.state.listRooms()).toHaveLength(0);
    expect(h.service.state.adminListRooms()).toHaveLength(0);
    await expect(h.send(intruder, "cee.room.join", { userName: "闯入者" })).rejects.toMatchObject({
      code: "ROOM_NOT_FOUND",
    });
    await expect(
      h.send(intruder, "cee.room.join", { userName: "闯入者", password: "正确密码" })
    ).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
    await creating;

    await expect(h.send(intruder, "cee.room.join", { userName: "闯入者" })).rejects.toMatchObject({
      code: "PASSWORD_REQUIRED",
    });
    expect(h.snapshot(host).players).toHaveLength(1);
    // 房主自己的创建不受影响，口令正确的人事后照常能进。
    await h.send(intruder, "cee.room.join", { userName: "闯入者", password: "正确密码" });
    expect(h.snapshot(host).players).toHaveLength(2);
  });

  test("建房途中同号再建被拒，统一房号目录也不会把该号分给原版房", async () => {
    const h = harness();
    const host = h.connect("房主");
    const rival = h.connect("对手");
    const creating = h.send(host, "cee.room.create", {
      source: "native",
      roomId: "1234",
      name: "加密房",
      userName: "房主",
      visibility: "private",
      allowSpectators: true,
      password: "正确密码",
    });
    expect(h.service.state.isRoomIdTaken("1234")).toBe(true);
    await expect(
      h.send(rival, "cee.room.create", {
        source: "native",
        roomId: "1234",
        name: "抢号",
        userName: "对手",
        visibility: "public",
        allowSpectators: true,
      })
    ).rejects.toMatchObject({ code: "ROOM_EXISTS" });
    await creating;
    expect(h.service.state.rooms.get("1234")?.name).toBe("加密房");
  });

  test("建房失败（摘要期间连接已断开）后占号释放，同号可重新创建", async () => {
    const h = harness();
    const ghost = h.connect("幽灵");
    const creating = h.send(ghost, "cee.room.create", {
      source: "native",
      roomId: "1234",
      name: "加密房",
      userName: "幽灵",
      visibility: "private",
      allowSpectators: true,
      password: "正确密码",
    });
    h.service.unregisterConnection(ghost.record.id);
    await expect(creating).rejects.toMatchObject({ code: "SESSION_INVALID" });
    expect(h.service.state.isRoomIdTaken("1234")).toBe(false);
    expect(h.service.state.rooms.has("1234")).toBe(false);
    const host = await h.create();
    expect(h.snapshot(host).players).toHaveLength(1);
  });

  test("房主离开而其余成员全部离线：房主进入待选而不是指向已离开的人，巡检照常运行", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("客人");
    h.service.unregisterConnection(guest.record.id);
    await h.send(host, "cee.room.leave", {});

    expect(h.service.state.rooms.get("1234")?.hostPlayerId).toBe("");
    h.advance(1_000);
    expect(h.service.state.rooms.get("1234")?.hostPlayerId).toBe("");
  });

  test("房主掉线且宽限已过：回来的人不一定当选，在线的正式玩家优先", async () => {
    const h = harness();
    const host = await h.create();
    const first = await h.join("先来的");
    h.passTime(1);
    const second = await h.join("后来的");
    h.service.unregisterConnection(second.record.id);
    h.service.unregisterConnection(host.record.id);
    // 只拨时钟不跑巡检：改选由「有人上线」这条路径当场完成。
    h.passTime(HOST_RECONNECT_TIMEOUT_MS + 1);

    const back = h.connect("后来的回来");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: second.token! });
    expect(h.snapshot(back).hostPlayerId).toBe(first.id!);
  });

  test("房主掉线但宽限未过：其他成员上线不抢房主，房主回来仍是房主", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("客人");
    h.service.unregisterConnection(guest.record.id);
    h.service.unregisterConnection(host.record.id);
    h.passTime(HOST_RECONNECT_TIMEOUT_MS - 1);

    const guestBack = h.connect("客人回来");
    await h.send(guestBack, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    expect(h.snapshot(guestBack).hostPlayerId).toBe(host.id!);
    const hostBack = h.connect("房主回来");
    await h.send(hostBack, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    expect(h.snapshot(hostBack).hostPlayerId).toBe(host.id!);
  });

  test("房主离开而其余成员全部离线保留座位：回来的人当场成为房主并能改设置", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("客人");
    h.service.unregisterConnection(guest.record.id);
    await h.send(host, "cee.room.leave", {});

    const back = h.connect("客人回来");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });

    expect(h.snapshot(back).hostPlayerId).toBe(guest.id!);
    await h.send(back, "cee.room.update", {
      name: "新房名",
      visibility: "public",
      allowSpectators: true,
    });
    expect(h.snapshot(back).name).toBe("新房名");
  });

  test("房主悬空期间巡检不让房间崩坏，之后上线的成员同样接任", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("客人");
    h.service.unregisterConnection(guest.record.id);
    await h.send(host, "cee.room.leave", {});
    // 悬空期间多跳巡检：没有候选时不得抛错，也不得把房间当成已有主。
    h.advance(1);
    h.advance(1);

    const back = h.connect("客人回来");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    h.advance(1);
    expect(h.snapshot(back).hostPlayerId).toBe(guest.id!);
  });

  test("密码校验期间连接断开，不创建幽灵在线成员", async () => {
    const h = harness();
    const host = h.connect("房主");
    await h.send(host, "cee.room.create", {
      source: "native",
      roomId: "1234",
      name: "加密房",
      userName: "房主",
      visibility: "private",
      allowSpectators: true,
      password: "正确密码",
    });
    const guest = h.connect("玩家");
    const joining = h.send(guest, "cee.room.join", { userName: "玩家", password: "正确密码" });
    h.service.unregisterConnection(guest.record.id);
    await expect(joining).rejects.toMatchObject({ code: "SESSION_INVALID" });
    expect(h.snapshot(host).players).toHaveLength(1);
    expect(h.service.getHealthSnapshot().onlinePlayerCount).toBe(1);
  });

  test("结算阶段房主可直接发起再来一轮开局，无需退回等待房间", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.ready(guest);
    await h.send(host, "cee.game.start", {});
    await h.guess(host, 1);
    expect(h.snapshot(host).phase).toBe("settled");
    expect(h.privateState(host).canStart).toBe(true);
    expect(h.privateState(guest).canStart).toBe(false);
    await expect(h.send(guest, "cee.game.start", {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await h.send(host, "cee.game.start", {});
    expect(h.snapshot(host).phase).toBe("guessing");
    expect(h.snapshot(host).roundNumber).toBe(2);
    expect(h.snapshot(host).roundSummary).toBeNull();
  });

  test("结算阶段手动出题模式再来一轮进入指定出题人阶段", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("玩家");
    await h.configure(host, { answerMode: "manual" });
    await h.send(host, "cee.game.start", {});
    expect(h.snapshot(host).phase).toBe("choosingSetter");
    await h.send(host, "cee.game.chooseSetter", { playerId: host.id! });
    await h.send(host, "cee.game.setAnswer", { characterId: 1, hints: [] });
    await h.guess(guest, 1);
    expect(h.snapshot(host).phase).toBe("settled");
    expect(h.privateState(host).canStart).toBe(true);
    await h.send(host, "cee.game.start", {});
    expect(h.snapshot(host).phase).toBe("choosingSetter");
    expect(h.snapshot(host).roundSummary).toBeNull();
  });
});

describe("房主改选后的准备态与上线副作用", () => {
  type Harness = ReturnType<typeof harness>;
  type Client = ReturnType<Harness["connect"]>;
  /** 公开快照里某位玩家的准备态：房主没有准备按钮，新当选的房主必须已是准备。 */
  const readyOf = (h: Harness, viewer: Client, playerId: string) =>
    h.snapshot(viewer).players.find((player) => player.id === playerId)?.ready;

  test("房主空缺后成员回来当选：新房主已准备", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("客人");
    expect(readyOf(h, host, guest.id!)).toBe(false);
    h.service.unregisterConnection(guest.record.id);
    await h.send(host, "cee.room.leave", {});

    const back = h.connect("客人回来");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    expect(h.snapshot(back).hostPlayerId).toBe(guest.id!);
    expect(readyOf(h, back, guest.id!)).toBe(true);
  });

  test("回来的人不是当选者：当选的在线玩家同样已准备", async () => {
    const h = harness();
    const host = await h.create();
    const first = await h.join("先来的");
    h.passTime(1);
    const second = await h.join("后来的");
    expect(readyOf(h, first, first.id!)).toBe(false);
    h.service.unregisterConnection(second.record.id);
    h.service.unregisterConnection(host.record.id);
    h.passTime(HOST_RECONNECT_TIMEOUT_MS + 1);

    const back = h.connect("后来的回来");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: second.token! });
    expect(h.snapshot(back).hostPlayerId).toBe(first.id!);
    expect(readyOf(h, back, first.id!)).toBe(true);
  });

  test("房主离线宽限到期，巡检改选出的新房主已准备", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("客人");
    expect(readyOf(h, guest, guest.id!)).toBe(false);
    h.service.unregisterConnection(host.record.id);
    h.advance(HOST_RECONNECT_TIMEOUT_MS + 1);

    expect(h.snapshot(guest).hostPlayerId).toBe(guest.id!);
    expect(readyOf(h, guest, guest.id!)).toBe(true);
  });

  test("房主主动离开或被后台移出：改选出的新房主已准备，其余人都准备后可直接开局", async () => {
    for (const remove of ["leave", "kick"] as const) {
      const h = harness();
      const host = await h.create();
      const next = await h.join("接任者");
      const other = await h.join("队友");
      await h.ready(other);
      if (remove === "leave") await h.send(host, "cee.room.leave", {});
      else h.service.adminKickPlayer("1234", host.id!);

      expect(h.snapshot(next).hostPlayerId).toBe(next.id!);
      expect(readyOf(h, next, next.id!)).toBe(true);
      await h.send(next, "cee.game.start", {});
      expect(h.snapshot(next).phase).not.toBe("waiting");
    }
  });

  test("上线路径的其余副作用：顶号通知、空房计时清除、活动时刻刷新", async () => {
    const h = harness();
    const host = await h.create();
    // 顶号：旧连接收到带原因的通知并以 4001 关闭。
    const replacement = h.connect("替换");
    await h.send(replacement, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    const notice = host.sent.find((packet) => packet.event === "session.replaced");
    expect(notice?.payload).toEqual({
      game: "cee",
      roomId: "1234",
      reason: "此身份已在另一连接恢复",
    });
    expect(host.closed).toEqual([{ code: 4001, reason: "session replaced" }]);

    // 空房计时：全员离线后在宽限内回来，计时被清掉，房间不会按旧起点被回收。
    h.service.unregisterConnection(replacement.record.id);
    h.advance(ROOM_EMPTY_GRACE_PERIOD_MS - 1000);
    const back = h.connect("回来");
    back.record.lobbySubscribed = true;
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: host.token! });
    // 入座后不再是大厅订阅者：房间事件与大厅推送不能同时落到一条连接上。
    expect(back.record.lobbySubscribed).toBe(false);
    h.advance(2000);
    expect(h.service.getHealthSnapshot().roomCount).toBe(1);

    // 活动时刻：回来那一刻起算闲置，不按建房时刻回收。
    h.advance(ROOM_IDLE_TIMEOUT_MS - 3000);
    expect(h.service.getHealthSnapshot().roomCount).toBe(1);
  });

  test("上线后离线保留座位的清理起点是最近一次离线", async () => {
    const h = harness();
    const host = await h.create();
    const guest = await h.join("客人");
    h.service.unregisterConnection(guest.record.id);
    h.advance(PLAYER_OFFLINE_CLEANUP_TIMEOUT_MS - 1000);
    const back = h.connect("客人回来");
    await h.send(back, "cee.room.reconnect", { roomId: "1234", sessionToken: guest.token! });
    h.service.unregisterConnection(back.record.id);
    h.advance(PLAYER_OFFLINE_CLEANUP_TIMEOUT_MS - 1000);
    expect(h.snapshot(host).players).toHaveLength(2);
    h.advance(1001);
    expect(h.snapshot(host).players).toHaveLength(1);
  });
});
