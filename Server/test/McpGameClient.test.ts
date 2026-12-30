import { afterEach, describe, expect, test } from "bun:test";

import { AgentGameClient, gameOfEvent } from "../src/mcp/GameClient";
import { until } from "./support/Until";

interface Inbound {
  id?: string;
  type?: string;
  game?: string;
  roomId?: string;
  sessionToken?: string;
  payload?: Record<string, unknown>;
}

interface Outbound {
  /** 回给这条命令的 ack / error；返回 undefined 表示不回话，用于测超时。 */
  reply?: { type: "ack"; payload?: unknown } | { type: "error"; error: Record<string, unknown> };
  /** 回执之后顺带推给客户端的事件帧。 */
  events?: Array<{ event: string; payload?: unknown }>;
}

interface MockSocket {
  origin: string;
  inbound: Inbound[];
  /** 换掉命令应答；返回 undefined 即让命令悬着。 */
  route(handler: (message: Inbound) => Outbound | undefined): void;
  /** 服务端主动推一帧事件。 */
  push(event: string, payload?: unknown): void;
  /** 服务端掐断连接，模拟掉线。 */
  drop(): void;
  stop(): void;
}

const startMockSocket = async (): Promise<MockSocket> => {
  const inbound: Inbound[] = [];
  let clients: Array<{ send(data: string): void; close(): void }> = [];
  let handler: (message: Inbound) => Outbound | undefined = () => ({
    reply: { type: "ack", payload: { ok: true, ...roomAck() } },
  });

  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      const path = new URL(request.url).pathname;
      if (path !== "/api/ws") return new Response("not found", { status: 404 });
      if (new URL(request.url).searchParams.get("agent") !== "1")
        return new Response("upgrade denied", { status: 426 });
      const ok = server.upgrade(request);
      return ok ? undefined : new Response("upgrade failed", { status: 426 });
    },
    websocket: {
      open(socket) {
        clients = [...clients, socket as never];
      },
      message(socket, raw) {
        const message = JSON.parse(String(raw)) as Inbound;
        inbound.push(message);
        const outcome = handler(message);
        if (!outcome) return;
        if (outcome.reply && message.id)
          socket.send(JSON.stringify({ ...outcome.reply, id: message.id }));
        for (const event of outcome.events ?? [])
          socket.send(
            JSON.stringify({ type: "event", event: event.event, payload: event.payload })
          );
      },
      close(socket) {
        clients = clients.filter((entry) => entry !== socket);
      },
    },
  });

  return {
    origin: `http://127.0.0.1:${server.port}`,
    inbound,
    route: (next) => {
      handler = next;
    },
    push: (event, payload) => {
      for (const client of clients) client.send(JSON.stringify({ type: "event", event, payload }));
    },
    drop: () => {
      for (const client of clients) client.close();
      clients = [];
    },
    stop: () => {
      void server.stop(true);
    },
  };
};

const untilValue = <T>(label: string, probe: () => Promise<T | undefined>) =>
  until(label, probe, { intervalMs: 20 });

/**
 * 掉线后的第一条命令可能落在客户端还没察觉的旧连接上，因此按短超时重试，
 * 直到服务端看到接回座位的 `room.reconnect` 为止；返回那一次的结果。
 */
const sendAfterDrop = async (client: AgentGameClient, socket: MockSocket) =>
  await untilValue("掉线后始终没有发起接回", async () => {
    socket.inbound.length = 0;
    const outcome = await client
      .sendInRoom("faker", "game.advancePhase", {}, { timeoutMs: 300 })
      .then(
        () => ({ ok: true as const }),
        (error: unknown) => ({
          ok: false as const,
          message: (error as Error).message,
        })
      );
    return socket.inbound.some((message) => message.type === "room.reconnect")
      ? outcome
      : undefined;
  });

const clients: AgentGameClient[] = [];
const sockets: MockSocket[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) client.close();
  for (const socket of sockets.splice(0)) socket.stop();
});

const harness = async () => {
  const socket = await startMockSocket();
  sockets.push(socket);
  const client = new AgentGameClient({ serverUrl: socket.origin, agentName: "TestAgent" });
  clients.push(client);
  return { socket, client };
};

const roomAck = (overrides: Record<string, unknown> = {}) => ({
  roomId: "1234",
  sessionToken: "seat-token",
  playerId: "p1",
  privateState: { playerId: "p1", word: "苹果" },
  snapshot: { roomId: "1234", phase: "waiting" },
  ...overrides,
});

describe("MCP 游戏客户端（真实 WebSocket）", () => {
  test("显式关闭会话会清掉席位和等待，后续操作不能重建连接", async () => {
    const { socket, client } = await harness();
    await client.join("faker", "1234");
    const change = client.waitForStateChange("faker", client.stateVersion("faker"));
    socket.inbound.length = 0;
    client.close();
    client.close();
    expect(client.holdsSeat()).toBe(false);
    expect(client.currentSnapshot("faker")).toBeUndefined();
    expect(await change).toBe(false);
    await expect(client.join("song", "2345")).rejects.toThrow("会话已结束");
    await client.publishSiteFocus({ page: "/", kind: "page" } as never);
    expect(socket.inbound).toEqual([]);
  });

  test("建房回执已到但还在等首帧时关闭会话，旧操作不得报成功", async () => {
    const { socket, client } = await harness();
    socket.route(() => ({ reply: { type: "ack", payload: roomAck({ snapshot: undefined }) } }));
    const joining = client.join("faker", "1234");
    await until("未收到入房回执", () => client.currentRoom("faker") === "1234");
    client.close();
    await expect(joining).rejects.toThrow("会话已结束");
    expect(client.holdsSeat()).toBe(false);
  });

  test("大厅列表先订阅再读取，事件帧落到对应游戏的会话上", async () => {
    const { socket, client } = await harness();
    socket.route((message) =>
      message.type === "song.lobby.subscribeRooms"
        ? {
            reply: { type: "ack", payload: { ok: true } },
            events: [
              {
                event: "song.lobby.rooms",
                payload: [
                  { roomId: "1234", name: "开放房", allowAgents: true },
                  { roomId: "5678", name: "人类房", allowAgents: false },
                ],
              },
            ],
          }
        : { reply: { type: "ack", payload: {} } }
    );

    const rooms = await client.listRooms("song");
    expect(rooms).toHaveLength(2);
    expect(socket.inbound[0]).toMatchObject({ type: "song.lobby.subscribeRooms", game: "song" });
    expect(socket.inbound[0]?.id).toEqual(expect.any(String));
    expect(socket.inbound[0]?.payload).toEqual({});
  });

  test("建房带上房间号与座位凭据，公开快照随后作为事件补上", async () => {
    const { socket, client } = await harness();
    socket.route((message) =>
      message.type === "song.room.create"
        ? {
            reply: { type: "ack", payload: roomAck({ snapshot: undefined }) },
            events: [
              { event: "song.room.snapshot", payload: { roomId: "1234", phase: "waiting" } },
            ],
          }
        : { reply: { type: "ack", payload: {} } }
    );

    const joined = await client.create("song", "1234", {
      name: "测试房",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
      solo: true,
      password: "pw",
    });
    expect(joined).toMatchObject({ game: "song", roomId: "1234", playerId: "p1" });
    expect(client.currentRoom("song")).toBe("1234");
    expect(client.currentSnapshot("song")).toMatchObject({ phase: "waiting" });
    expect(client.currentPrivateState("song")).toMatchObject({ word: "苹果" });

    const payload = socket.inbound[0]?.payload;
    expect(payload).toMatchObject({ solo: true, password: "pw", roomId: "1234" });
  });

  test("猜角色建房固定走原生题库来源，卧底建房才带角色配置", async () => {
    const { socket, client } = await harness();
    await client.create("cee", "1234", {
      name: "c",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    expect(socket.inbound[0]?.payload).toMatchObject({ source: "native" });
    expect(socket.inbound[0]?.type).toBe("cee.room.create");

    socket.inbound.length = 0;
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
      roleConfig: { undercoverCount: 2 },
    });
    expect(socket.inbound[0]?.payload).toMatchObject({ roleConfig: { undercoverCount: 2 } });
    expect(socket.inbound[0]?.payload).not.toMatchObject({ solo: true });
  });

  test("同一房间重复加入直接复用座位，换房先离开", async () => {
    const { socket, client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    const again = await client.join("faker", "1234");
    expect(again.roomId).toBe("1234");
    expect(socket.inbound.map((message) => message.type)).toEqual(["room.create"]);

    await client.join("faker", "5678", { name: "改名", password: "pw" });
    expect(socket.inbound.map((message) => message.type)).toEqual([
      "room.create",
      "room.leave",
      "room.join",
    ]);
    expect(socket.inbound[2]?.payload).toMatchObject({ userName: "改名", password: "pw" });
    expect(socket.inbound[2]?.roomId).toBe("5678");
  });

  test("离开房间清掉座位，未进房时离开是空操作", async () => {
    const { client } = await harness();
    expect(await client.leave("faker")).toBe(false);

    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    expect(await client.leave("faker")).toBe(true);
    expect(client.currentRoom("faker")).toBeUndefined();
    expect(client.currentSnapshot("faker")).toBeUndefined();
  });

  test("进房回执缺少凭据时报错，不把无座位的连接当已加入", async () => {
    const { socket, client } = await harness();
    socket.route(() => ({ reply: { type: "ack", payload: null } }));
    await expect(
      client.create("faker", "1234", {
        name: "f",
        visibility: "public",
        allowSpectators: true,
        allowAgents: true,
        userName: "TestAgent",
      })
    ).rejects.toThrow("进入房间没有返回会话凭据");
  });

  test("游戏命令带座位信封，未进房时拒绝发送", async () => {
    const { socket, client } = await harness();
    await expect(client.sendInRoom("song", "song.game.start")).rejects.toThrow(
      "尚未加入该游戏的房间"
    );

    await client.create("song", "1234", {
      name: "s",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.inbound.length = 0;
    await client.sendInRoom("song", "song.game.guess", { songId: "netease:1" });
    expect(socket.inbound[0]).toMatchObject({
      type: "song.game.guess",
      game: "song",
      roomId: "1234",
      sessionToken: "seat-token",
    });
  });

  test("服务端拒绝命令时把错误码带到异常上", async () => {
    const { socket, client } = await harness();
    socket.route(() => ({
      reply: { type: "error", error: { code: "ROOM_CLOSED", message: "房间已关闭" } },
    }));
    const failure = await client
      .create("faker", "1234", {
        name: "f",
        visibility: "public",
        allowSpectators: true,
        allowAgents: true,
        userName: "TestAgent",
      })
      .catch((error: unknown) => error as Error & { code?: string });
    if (!(failure instanceof Error)) throw new Error("进房应当以异常失败");
    expect(failure.message).toBe("房间已关闭");
    expect(failure.code).toBe("ROOM_CLOSED");
  });

  test("拒绝帧没有可读消息时退回统一文案", async () => {
    const { socket, client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.route(() => ({ reply: { type: "error", error: { code: "NOPE" } } }));
    await expect(client.sendInRoom("faker", "game.advancePhase")).rejects.toThrow(
      "游戏服务拒绝了命令"
    );
  });

  test("命令悬空时按超时失败，不留下待回执登记", async () => {
    const { socket, client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.route(() => undefined);
    const started = client.stateVersion("faker");
    await expect(client.waitForStateChange("faker", started, 40)).resolves.toBe(false);
    // 悬空命令不会把后续操作一起拖死：换一条仍然能正常回执。
    socket.route(() => ({ reply: { type: "ack", payload: { ok: true } } }));
    await expect(client.sendInRoom("faker", "game.advancePhase")).resolves.toMatchObject({
      ok: true,
    });
  });

  test("主动同步会等到本人私有状态再返回", async () => {
    const { socket, client } = await harness();
    await client.create("song", "1234", {
      name: "s",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.route((message) =>
      message.type === "song.room.requestSync"
        ? {
            reply: { type: "ack", payload: { synced: true } },
            events: [
              { event: "song.game.privateState", payload: { roomId: "1234", canGuess: true } },
            ],
          }
        : { reply: { type: "ack", payload: {} } }
    );
    expect(await client.requestSync("song")).toEqual({ synced: true });
    expect(client.currentPrivateState("song")).toMatchObject({ canGuess: true });
  });

  test("掉线后靠座位凭据接回原位", async () => {
    const { socket, client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.route((message) =>
      message.type === "room.reconnect"
        ? {
            reply: {
              type: "ack",
              payload: { roomId: "1234", sessionToken: "t2", privateState: { playerId: "p7" } },
            },
          }
        : { reply: { type: "ack", payload: { ok: true } } }
    );
    socket.drop();
    await sendAfterDrop(client, socket);
    expect(socket.inbound[0]?.payload).toMatchObject({ sessionToken: "seat-token" });
    expect(client.currentPlayerId("faker")).toBe("p7");
  });

  // SESSION_NOT_FOUND 是控制器令牌对应的座位已不在时服务端实际回的码。
  test.each(["SESSION_INVALID", "SESSION_NOT_FOUND"])(
    "凭据失效（%s）时丢弃座位，下一次连接不再尝试接回",
    async (code) => {
      const { socket, client } = await harness();
      await client.create("faker", "1234", {
        name: "f",
        visibility: "public",
        allowSpectators: true,
        allowAgents: true,
        userName: "TestAgent",
      });
      socket.route((message) =>
        message.type === "room.reconnect"
          ? { reply: { type: "error", error: { code, message: "凭据失效" } } }
          : { reply: { type: "ack", payload: { ok: true } } }
      );
      socket.drop();
      const failure = await sendAfterDrop(client, socket);
      expect(failure).toMatchObject({ ok: false, message: "凭据失效" });
      // 座位已被丢弃：下一次调用不再尝试接回，也不会拿失效凭据发命令，而是如实报未入房。
      socket.inbound.length = 0;
      await expect(client.sendInRoom("faker", "game.advancePhase")).rejects.toThrow("尚未加入");
      expect(socket.inbound.map((message) => message.type)).not.toContain("room.reconnect");
    }
  );

  // 回归走完整链路：座位被服务端判永久失效 → 会话态复位 → 重新加入、建房、离开都不再被旧房间卡住。
  test.each(["SESSION_INVALID", "SESSION_NOT_FOUND"])(
    "凭据失效（%s）后会话态完整复位，Agent 能重新加入与建房",
    async (code) => {
      const { socket, client } = await harness();
      const options = {
        name: "f",
        visibility: "public" as const,
        allowSpectators: true,
        allowAgents: true,
        userName: "TestAgent",
      };
      await client.create("faker", "1234", options);
      socket.route((message) => {
        if (message.type === "room.reconnect")
          return { reply: { type: "error", error: { code, message: "凭据失效" } } };
        // 失效的座位凭据携带到旧房间的离开命令同样会被服务端拒绝。
        if (message.type === "room.leave" && message.payload?.sessionToken === "seat-token")
          return { reply: { type: "error", error: { code, message: "凭据失效" } } };
        if (message.type === "room.join")
          return {
            reply: { type: "ack", payload: roomAck({ roomId: "5678", sessionToken: "t2" }) },
          };
        if (message.type === "room.create")
          return {
            reply: { type: "ack", payload: roomAck({ roomId: "9999", sessionToken: "t3" }) },
          };
        return { reply: { type: "ack", payload: { ok: true } } };
      });
      socket.drop();
      expect(await sendAfterDrop(client, socket)).toMatchObject({ ok: false });

      // 失效后旧房间的会话态必须一并清掉：不再显示「已在房间」。
      expect(client.currentRoom("faker")).toBeUndefined();
      expect(client.currentPlayerId("faker")).toBeUndefined();
      expect(client.currentSnapshot("faker")).toBeUndefined();
      expect(await client.leave("faker")).toBe(false);

      const joined = await client.join("faker", "1234");
      expect(joined.roomId).toBe("5678");
      const created = await client.create("faker", "9999", options);
      expect(created.roomId).toBe("9999");
      expect(client.currentRoom("faker")).toBe("9999");
    }
  );

  test("离开房间时服务端判座位已失效，也算已离开并清掉本地状态", async () => {
    const { socket, client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.route((message) =>
      message.type === "room.leave"
        ? { reply: { type: "error", error: { code: "SESSION_NOT_FOUND", message: "座位不存在" } } }
        : { reply: { type: "ack", payload: { ok: true } } }
    );
    expect(await client.leave("faker")).toBe(true);
    expect(client.currentRoom("faker")).toBeUndefined();
  });

  test("网络抖动不算凭据失效，座位留给下一次重试", async () => {
    const { socket, client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.route((message) =>
      message.type === "room.reconnect"
        ? { reply: { type: "error", error: { code: "UPSTREAM_BUSY", message: "上游繁忙" } } }
        : { reply: { type: "ack", payload: { ok: true, ...roomAck() } } }
    );
    socket.drop();
    expect(await sendAfterDrop(client, socket)).toMatchObject({ ok: false, message: "上游繁忙" });

    socket.inbound.length = 0;
    // 座位还在：下一次调用仍先尝试接回原位，而不是直接以无座位状态发命令。
    await expect(client.sendInRoom("faker", "game.advancePhase")).rejects.toThrow("上游繁忙");
    expect(socket.inbound[0]?.type).toBe("room.reconnect");
  });

  test("房间关闭事件清掉座位状态并推进版本", async () => {
    const { socket, client } = await harness();
    await client.create("song", "1234", {
      name: "s",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    const before = client.stateVersion("song");
    socket.push("song.room.closed", { roomId: "1234" });
    await until("关闭帧没有清掉座位", () => client.currentRoom("song") === undefined);
    expect(client.stateVersion("song")).toBe(before + 1);
  });

  test.each([
    ["cee", "session.replaced", { game: "cee", roomId: "1234" }],
    ["cee", "cee.player.kicked", { reason: "已移出" }],
    ["song", "song.room.kicked", { roomId: "1234" }],
    ["song", "song.session.replaced", { roomId: "1234" }],
  ] as const)("终止事件仅清理所属席位 %s %s", async (game, event, payload) => {
    const { socket, client } = await harness();
    await client.join("faker", "1234");
    await client.join(game, "1234");
    socket.push(event, payload);
    await until("席位没有清理", () => client.currentRoom(game) === undefined);
    expect(client.currentRoom("faker")).toBe("1234");
    expect(client.currentSnapshot(game)).toBeUndefined();
    await client.join(game, "1234");
    expect(socket.inbound.filter((m) => m.type === game + ".room.join")).toHaveLength(2);
  });

  test("同号重进后草稿和音频就绪仅在新席位重置", async () => {
    const { client } = await harness();
    await client.join("song", "1234");
    const previous = client.ui.state("song");
    previous.drafts["chat.input"] = "旧席位草稿";
    previous.audioReadyRound = 1;
    const other = client.ui.state("faker");
    await client.leave("song");
    await client.join("song", "1234");
    expect(client.ui.state("song").drafts).toEqual({});
    expect(client.ui.state("song").audioReadyRound).toBeUndefined();
    expect(client.ui.state("faker")).toBe(other);
  });

  test("聊天增量按 id 合并并截断到窗口上限", async () => {
    const { socket, client } = await harness();
    await client.create("song", "1234", {
      name: "s",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.push("song.room.snapshot", {
      mode: "full",
      revision: 1,
      state: { roomId: "1234", chat: [] },
    });
    await until("整帧快照没有落到会话上", () =>
      Array.isArray(client.currentSnapshot("song")?.chat)
    );
    for (let index = 0; index < 205; index++)
      socket.push("song.chat.message", {
        message: { id: `m${index}`, text: `消息${index}`, createdAt: index },
      });
    const chatOf = () =>
      (client.currentSnapshot("song")?.chat ?? []) as Array<{ id: string; text: string }>;
    socket.push("song.chat.message", {
      message: { id: "m204", text: "改写最后一条", createdAt: 204 },
    });
    await until("聊天增量没有合并到窗口上限", () => chatOf().at(-1)?.text === "改写最后一条");

    const chat = chatOf();
    expect(chat).toHaveLength(200);
    expect(chat.at(-1)).toMatchObject({ id: "m204", text: "改写最后一条" });
    expect(chat[0]).toMatchObject({ id: "m5" });
    socket.push("song.room.snapshot", {
      mode: "patch",
      revision: 2,
      baseRevision: 1,
      operations: [
        { op: "add", path: "/chat/0", value: { id: "m204", text: "快照校准", createdAt: 204 } },
      ],
    });
    await until("带版本快照没有更新同一条消息", () => chatOf().at(-1)?.text === "快照校准");
    expect(chatOf()).toHaveLength(200);
  });

  test("没有快照时收到房间关闭帧不会凭空造出快照", async () => {
    const { socket, client } = await harness();
    socket.route((message) =>
      message.type === "cee.lobby.subscribeRooms"
        ? {
            reply: { type: "ack", payload: { ok: true } },
            events: [{ event: "cee.lobby.rooms", payload: [] }],
          }
        : { reply: { type: "ack", payload: { ok: true } } }
    );
    await client.listRooms("cee");
    expect(client.currentSnapshot("cee")).toBeUndefined();
    const before = client.stateVersion("cee");
    socket.push("cee.room.closed", { roomId: "1234" });
    await until("关闭帧没有推进版本", () => client.stateVersion("cee") === before + 1);
    expect(client.currentSnapshot("cee")).toBeUndefined();
  });

  test("状态版本等待在超时后如实回报未变化", async () => {
    const { client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    expect(await client.waitForStateChange("cee", 0, 40)).toBe(false);
    expect(await client.waitForStateChange("faker", client.stateVersion("faker"), 40)).toBe(false);
    expect(client.stateVersion("cee")).toBe(0);
  });

  test("连接被服务端拒绝时报错指向 MCP 开关", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("no", { status: 500 }) });
    try {
      const client = new AgentGameClient({
        serverUrl: `http://127.0.0.1:${server.port}`,
        agentName: "TestAgent",
      });
      clients.push(client);
      await expect(client.listRooms("faker")).rejects.toThrow(/MCP_ENABLED|连接已关闭|无法连接/);
    } finally {
      void server.stop(true);
    }
  });

  test("站点地址与游戏事件归属按前缀判定", () => {
    const client = new AgentGameClient({ serverUrl: "https://example.com/", agentName: "A" });
    clients.push(client);
    expect(client.siteOrigin).toBe("https://example.com");
    expect(client.name).toBe("A");
    expect(gameOfEvent("song.game.start")).toBe("song");
    expect(gameOfEvent("cee.room.snapshot")).toBe("cee");
    expect(gameOfEvent("room.snapshot")).toBe("faker");
    expect(client.currentRoom("faker")).toBeUndefined();
    expect(client.currentPrivateState("faker")).toBeUndefined();
  });

  test("未连接时关闭连接与焦点上报都是安全的空操作", async () => {
    const client = new AgentGameClient({ agentName: "A" });
    clients.push(client);
    expect(() => client.close()).not.toThrow();
    await expect(
      client.publishSiteFocus({ page: "/", kind: "page" } as never)
    ).resolves.toBeUndefined();
  });
});

describe("快照合并", () => {
  test("差量打不上时发起一次全量同步，同步回来的整帧替换旧快照", async () => {
    const { socket, client } = await harness();
    await client.create("faker", "1234", {
      name: "f",
      visibility: "public",
      allowSpectators: true,
      allowAgents: true,
      userName: "TestAgent",
    });
    socket.route((message) =>
      message.type === "room.requestSync"
        ? {
            reply: { type: "ack", payload: { ok: true } },
            events: [
              {
                event: "room.snapshot",
                payload: { mode: "full", revision: 1, state: { roomId: "1234", phase: "playing" } },
              },
              {
                event: "game.privateState",
                payload: { mode: "full", revision: 1, state: { playerId: "p1" } },
              },
            ],
          }
        : { reply: { type: "ack", payload: { ok: true } } }
    );
    socket.inbound.length = 0;
    socket.push("room.snapshot", {
      mode: "full",
      revision: 4,
      state: { roomId: "1234", phase: "waiting" },
    });
    socket.push("game.privateState", { mode: "full", revision: 3, state: { playerId: "p1" } });
    socket.push("room.snapshot", {
      mode: "patch",
      baseRevision: 3,
      revision: 5,
      operations: [{ op: "replace", path: "/phase", value: "wrong" }],
    });
    await until("没有发起全量同步", () =>
      socket.inbound.some((message) => message.type === "room.requestSync")
    );
    await until("整帧没有替换旧快照", () => client.currentSnapshot("faker")?.phase === "playing");
  });
});
