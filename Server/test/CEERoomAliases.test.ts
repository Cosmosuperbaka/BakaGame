import { afterEach, describe, expect, test } from "bun:test";
import { CEEOriginalService } from "../src/application/CEEOriginalService";
import { CEEService } from "../src/application/CEEService";
import {
  CEE_ORIGINAL_ENTER_MAX_PER_WINDOW,
  CEE_ORIGINAL_ENTER_WINDOW_MS,
} from "../src/config/Constants";
import { AppError } from "../src/domain/Errors";
import {
  ROOM_ID_TEST_MODE,
  type CEEClientMessage,
  type CEECommand,
  type CEEPayload,
  type CEERoomEnterResult,
  type CEERoomSnapshot,
  type CEERoomSummary,
} from "../src/shared/Index";
import { FixtureRoom, originalData } from "./CEEOriginalFixtures";
import { TEST_ROOMS_ON } from "./TestRoomPolicy";
import { createTestConnection } from "./support/Connection";

const UUID_PUBLIC = "6b0d3c1e-2f4a-4e5b-9c7d-8e9f0a1b2c3d";
const UUID_PRIVATE = "c4d5e6f7-0819-4a2b-8c3d-4e5f60718293";

const services: CEEService[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
});

function setup(beforeFetch?: (attempt: number) => Promise<void>) {
  let clock = 1_000_000;
  let fetches = 0;
  let failSockets = false;
  const upstream = new FixtureRoom();
  const upstreamRooms = [
    {
      id: "4321",
      isPublic: true,
      playerCount: 2,
      hostName: "原版房主",
      displayRoomName: "原版四位房",
    },
    {
      id: UUID_PUBLIC,
      isPublic: true,
      playerCount: 3,
      hostName: "原版玩家",
      displayRoomName: "原版公开房",
    },
    {
      id: UUID_PRIVATE,
      isPublic: false,
      playerCount: 1,
      hostName: "原版好友",
      displayRoomName: "原版私密房",
    },
  ];
  const original = new CEEOriginalService({
    data: originalData,
    serverUrl: "https://aliases.invalid",
    aesSecret: "alias-key",
    now: () => clock,
    socketFactory: () => {
      if (failSockets) throw new AppError("CEE_ORIGINAL_UNAVAILABLE", "暂时无法连接原版服务器");
      return upstream.factory();
    },
    fetcher: async () => {
      fetches++;
      if (beforeFetch) await beforeFetch(fetches);
      return Response.json(upstreamRooms);
    },
  });
  const service = new CEEService({
    data: originalData,
    now: () => clock,
    originalService: original,
    testRooms: TEST_ROOMS_ON,
  });
  services.push(service);
  const tokens = new Map<string, string>();
  const outbox = new Map<string, unknown[]>();
  const connect = (id: string, onSend?: (packet: unknown) => void) => {
    const sent: unknown[] = [];
    outbox.set(id, sent);
    service.registerConnection(
      createTestConnection(id, {
        send: (packet) => {
          sent.push(structuredClone(packet));
          onSend?.(packet);
        },
      })
    );
  };
  const send = async <T extends CEECommand>(
    id: string,
    type: T,
    payload: CEEPayload<T>,
    roomId?: string
  ) => {
    const result = await service.execute(id, {
      id: crypto.randomUUID(),
      type,
      payload,
      roomId,
      sessionToken: tokens.get(id),
    } as CEEClientMessage);
    if (result && typeof result === "object" && "sessionToken" in result)
      tokens.set(id, String(result.sessionToken));
    return result;
  };
  const snapshot = (id: string) =>
    [...outbox.get(id)!]
      .reverse()
      .map((packet) => packet as { event?: string; payload?: CEERoomSnapshot })
      .find((packet) => packet.event === "cee.room.snapshot")!.payload!;
  return {
    service,
    upstream,
    lobbies: (id: string) =>
      outbox
        .get(id)!
        .map((packet) => packet as { event?: string; payload: CEERoomSummary[] })
        .filter((packet) => packet.event === "cee.lobby.rooms")
        .map((packet) => packet.payload),
    connect,
    send,
    snapshot,
    fetches: () => fetches,
    advance: (ms: number) => {
      clock += ms;
    },
    failSockets: (value: boolean) => {
      failSockets = value;
    },
  };
}

const createNative = (roomId: string, name = "增强房") => ({
  source: "native" as const,
  roomId,
  name,
  userName: "房主",
  visibility: "public" as const,
  allowSpectators: true,
});
const createOriginal = (roomId: string, name = "原版新房") => ({
  source: "original" as const,
  roomId,
  name,
  userName: "房主",
  visibility: "public" as const,
  allowSpectators: true,
});

describe("CEE 统一房号路由", () => {
  test("原版列表挂起时先展示增强房，重复订阅只补一次，断线换连接不补发", async () => {
    const gate = Promise.withResolvers<void>();
    const h = setup(async (attempt) => {
      if (attempt === 2) await gate.promise;
    });
    for (const id of ["host", "watching", "gone"]) h.connect(id);
    const filled = Promise.withResolvers<void>();
    h.connect("new", () => {
      if (h.lobbies("new").length === 3) filled.resolve();
    });
    await h.send("host", "cee.room.create", createNative("1234"));
    await h.send("watching", "cee.lobby.subscribeRooms", {});
    h.advance(5_001);
    const previews = await Promise.all(
      ["new", "gone", "new"].map((id) => h.send(id, "cee.lobby.subscribeRooms", {}))
    );
    for (const preview of previews)
      expect(preview).toMatchObject({ rooms: [{ roomId: "1234" }], originalAvailable: true });
    expect(h.fetches()).toBe(2);
    expect(h.lobbies("new").map((rooms) => rooms.length)).toEqual([1, 1]);
    await h.service.unregisterConnection("gone");
    h.connect("gone");
    gate.resolve();
    await filled.promise;
    expect(h.lobbies("new").map((rooms) => rooms.length)).toEqual([1, 1, 3]);
    expect(h.lobbies("new").at(-1)).toEqual(h.lobbies("watching")[0]);
    expect(h.lobbies("watching")).toHaveLength(1);
    expect(h.lobbies("gone")).toHaveLength(0);
  });

  test("首屏等候补发时仍更新增强房，不随大厅广播带回过期的原版列表", async () => {
    const gate = Promise.withResolvers<void>();
    const h = setup(async (attempt) => {
      if (attempt === 2) await gate.promise;
    });
    for (const id of ["host", "watching", "new"]) h.connect(id);
    await h.send("watching", "cee.lobby.subscribeRooms", {});
    h.advance(5_001);
    await h.send("new", "cee.lobby.subscribeRooms", {});
    try {
      await h.send("host", "cee.room.create", createNative("1234"));
      expect(h.lobbies("new").map((rooms) => rooms.map((room) => room.roomId))).toEqual([
        [],
        ["1234"],
      ]);
      expect(h.lobbies("watching").at(-1)).toHaveLength(3);
    } finally {
      gate.resolve();
    }
    await h.service.runHousekeeping();
    expect(h.lobbies("new").at(-1)).toEqual(h.lobbies("watching").at(-1));
    expect(h.fetches()).toBe(2);
  });

  test("首屏返回后仍可直接解析原版房号，已入增强房的连接不再接收补发", async () => {
    const gate = Promise.withResolvers<void>();
    const h = setup(() => gate.promise);
    h.connect("host");
    h.connect("friend");
    await h.send("host", "cee.lobby.subscribeRooms", {});
    await h.send("host", "cee.room.create", createNative("1234"));
    const joining = h.send("friend", "cee.room.join", { userName: "好友" }, "4321");
    expect(h.fetches()).toBe(1);
    gate.resolve();
    expect(await joining).toMatchObject({ roomId: "4321", source: "original" });
    expect(h.lobbies("host")).toEqual([[]]);
  });

  test("大厅合并增强房与原版公开房，UUID 房显示 4 位别名，非公开房不进大厅，确认包不含服务器标识", async () => {
    const h = setup();
    h.connect("host");
    h.connect("lobby");
    await h.send("host", "cee.room.create", createNative("1234"));
    const lobby = (await h.send("lobby", "cee.lobby.subscribeRooms", {})) as {
      rooms: CEERoomSummary[];
      originalAvailable: boolean;
    };
    const alias = h.service.directory.aliasOf(UUID_PUBLIC)!;
    expect(alias).toMatch(/^\d{4}$/);
    expect(lobby).toEqual({
      originalAvailable: true,
      rooms: [
        {
          roomId: "1234",
          source: "native",
          name: "增强房",
          phase: "waiting",
          playerCount: 1,
          spectatorCount: 0,
          hasPassword: false,
          allowSpectators: true,
          bakaAntiCheat: false,
          allowAgents: false,
        },
        {
          roomId: "4321",
          source: "original",
          name: "原版四位房",
          phase: "waiting",
          playerCount: 2,
          spectatorCount: null,
          hasPassword: false,
          allowSpectators: true,
          bakaAntiCheat: false,
          allowAgents: false,
        },
        {
          roomId: alias,
          source: "original",
          name: "原版公开房",
          phase: "waiting",
          playerCount: 3,
          spectatorCount: null,
          hasPassword: false,
          allowSpectators: true,
          bakaAntiCheat: false,
          allowAgents: false,
        },
      ],
    });
    expect(h.service.directory.aliasOf(UUID_PRIVATE)).toMatch(/^\d{4}$/);
  });

  test("凭别名进入原版 UUID 房：上游收到真实房号，客户端只见到别名，信封用上游房号会被拒绝", async () => {
    const h = setup();
    h.connect("lobby");
    h.connect("player");
    await h.send("lobby", "cee.lobby.subscribeRooms", {});
    const alias = h.service.directory.aliasOf(UUID_PUBLIC)!;
    const entered = (await h.send(
      "player",
      "cee.room.join",
      { userName: "玩家" },
      alias
    )) as CEERoomEnterResult;
    expect(entered).toMatchObject({ roomId: alias, source: "original" });
    expect(entered.snapshot.roomId).toBe(alias);
    expect(h.upstream.sockets[0].sent[0]).toEqual({
      event: "joinRoom",
      payload: { roomId: UUID_PUBLIC, username: "玩家" },
    });
    await h.send("player", "cee.chat.send", { text: "你好" }, alias);
    expect(h.snapshot("player")).toMatchObject({ roomId: alias, chat: [{ text: "你好" }] });
    await expect(
      h.send("player", "cee.chat.send", { text: "错号" }, UUID_PUBLIC)
    ).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
  });

  test("原版非公开房不进大厅，但可凭分享的别名进入", async () => {
    const h = setup();
    h.connect("lobby");
    h.connect("friend");
    const lobby = (await h.send("lobby", "cee.lobby.subscribeRooms", {})) as {
      rooms: CEERoomSummary[];
    };
    const alias = h.service.directory.aliasOf(UUID_PRIVATE)!;
    expect(lobby.rooms.map((room) => room.roomId)).not.toContain(alias);
    const entered = (await h.send(
      "friend",
      "cee.room.join",
      { userName: "好友" },
      alias
    )) as CEERoomEnterResult;
    expect(entered.roomId).toBe(alias);
    expect(h.upstream.sockets[0].sent[0].payload).toEqual({
      roomId: UUID_PRIVATE,
      username: "好友",
    });
  });

  test("服务重启后首个分享链接回源一次即可解析，缓存期内未知房号不重复回源", async () => {
    const warm = setup();
    warm.connect("lobby");
    await warm.send("lobby", "cee.lobby.subscribeRooms", {});
    const alias = warm.service.directory.aliasOf(UUID_PUBLIC)!;
    const h = setup();
    h.connect("player");
    h.connect("stranger");
    expect(
      ((await h.send("player", "cee.room.join", { userName: "玩家" }, alias)) as CEERoomEnterResult)
        .roomId
    ).toBe(alias);
    h.advance(5_001);
    const before = h.fetches();
    await expect(
      h.send("stranger", "cee.room.join", { userName: "路人" }, "9999")
    ).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
    await expect(
      h.send("stranger", "cee.room.join", { userName: "路人" }, "9998")
    ).rejects.toMatchObject({ code: "ROOM_NOT_FOUND" });
    expect(h.fetches() - before).toBe(1);
  });

  test("增强房与原版房互不占号，原版建房失败时释放占号", async () => {
    const h = setup();
    for (const id of ["lobby", "a", "b", "c"]) h.connect(id);
    await h.send("lobby", "cee.lobby.subscribeRooms", {});
    const alias = h.service.directory.aliasOf(UUID_PUBLIC)!;
    await expect(h.send("a", "cee.room.create", createNative(alias))).rejects.toMatchObject({
      code: "ROOM_EXISTS",
    });
    await h.send("a", "cee.room.create", createNative("2468"));
    await expect(h.send("b", "cee.room.create", createOriginal("2468"))).rejects.toMatchObject({
      code: "ROOM_EXISTS",
    });
    await expect(h.send("b", "cee.room.create", createOriginal("4321"))).rejects.toMatchObject({
      code: "ROOM_EXISTS",
    });
    h.failSockets(true);
    await expect(h.send("b", "cee.room.create", createOriginal("1357"))).rejects.toMatchObject({
      code: "CEE_ORIGINAL_UNAVAILABLE",
    });
    expect(h.service.directory.resolve("1357")).toBeNull();
    await h.send("c", "cee.room.create", createNative("1357"));
    expect(h.service.directory.resolve("1357")).toEqual({ source: "native", roomId: "1357" });
  });

  test("原版房入房有专属限额：超限当场拒绝不再开上游连接，窗口过后恢复", async () => {
    const h = setup();
    h.connect("spammer");
    h.failSockets(true);
    for (let attempt = 0; attempt < CEE_ORIGINAL_ENTER_MAX_PER_WINDOW; attempt++)
      await expect(
        h.send("spammer", "cee.room.create", createOriginal("1357"))
      ).rejects.toMatchObject({ code: "CEE_ORIGINAL_UNAVAILABLE" });
    await expect(
      h.send("spammer", "cee.room.create", createOriginal("1357"))
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    // 增强房建房不受原版额度影响。
    await h.send("spammer", "cee.room.create", createNative("2468"));

    h.advance(CEE_ORIGINAL_ENTER_WINDOW_MS + 1);
    h.connect("another");
    await expect(
      h.send("another", "cee.room.create", createOriginal("1357"))
    ).rejects.toMatchObject({ code: "CEE_ORIGINAL_UNAVAILABLE" });
  });

  test("本站新建的原版房在上游列表出现前保留房号，全员离开且上游无此房后释放", async () => {
    const h = setup();
    h.connect("host");
    h.connect("lobby");
    const entered = (await h.send(
      "host",
      "cee.room.create",
      createOriginal("1357")
    )) as CEERoomEnterResult;
    expect(entered).toMatchObject({ roomId: "1357", source: "original" });
    h.advance(5_001);
    await h.send("lobby", "cee.lobby.subscribeRooms", {});
    expect(h.service.directory.resolve("1357")).toEqual({
      source: "original",
      roomId: "1357",
      upstreamRoomId: "1357",
    });
    await h.send("host", "cee.room.leave", {}, "1357");
    h.advance(5_001);
    await h.send("lobby", "cee.lobby.subscribeRooms", {});
    expect(h.service.directory.resolve("1357")).toBeNull();
  });

  test("原版会话凭别名恢复，继续使用同一条上游连接", async () => {
    const h = setup();
    h.connect("lobby");
    h.connect("player");
    await h.send("lobby", "cee.lobby.subscribeRooms", {});
    const alias = h.service.directory.aliasOf(UUID_PUBLIC)!;
    const entered = (await h.send(
      "player",
      "cee.room.join",
      { userName: "玩家" },
      alias
    )) as CEERoomEnterResult;
    await h.service.unregisterConnection("player");
    h.connect("replacement");
    const resumed = (await h.send("replacement", "cee.room.reconnect", {
      roomId: alias,
      sessionToken: entered.sessionToken,
    })) as CEERoomEnterResult;
    expect(resumed).toMatchObject({ roomId: alias, source: "original" });
    expect(resumed.privateState.playerId).toBe(entered.privateState.playerId);
    expect(h.upstream.sockets).toHaveLength(1);
  });

  test("测试房号大小写不敏感地解析为增强房", async () => {
    const h = setup();
    h.connect("host");
    h.connect("guest");
    await h.send("host", "cee.room.create", createNative(ROOM_ID_TEST_MODE, "测试房"));
    const entered = (await h.send(
      "guest",
      "cee.room.join",
      { userName: "访客" },
      ROOM_ID_TEST_MODE.toLowerCase()
    )) as CEERoomEnterResult;
    expect(entered).toMatchObject({ roomId: ROOM_ID_TEST_MODE, source: "native" });
  });
});
