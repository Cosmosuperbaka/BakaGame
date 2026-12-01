import { afterEach, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentGameClient } from "../src/mcp/GameClient";
import { TOOLS } from "../src/mcp/Tools";

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entry = resolve(serverRoot, "src/mcp/Index.ts");

const servers: Array<ReturnType<typeof Bun.serve>> = [];
afterEach(() => {
  for (const server of servers.splice(0)) void server.stop(true);
});

const spawnMcp = (env: Record<string, string>) =>
  Bun.spawn([process.execPath, "run", entry], {
    cwd: serverRoot,
    env: { ...process.env, ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });

const readLine = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  buffered: { text: string }
): Promise<string | undefined> => {
  const decoder = new TextDecoder();
  for (;;) {
    const newline = buffered.text.indexOf("\n");
    if (newline >= 0) {
      const line = buffered.text.slice(0, newline);
      buffered.text = buffered.text.slice(newline + 1);
      return line;
    }
    const result = await reader.read();
    if (result.done) return buffered.text || undefined;
    buffered.text += decoder.decode(result.value, { stream: true });
  }
};

test("MCP_ENABLED 关闭时进程拒绝启动", async () => {
  const process = spawnMcp({ MCP_ENABLED: "false" });
  const stderr = await new Response(process.stderr).text();
  const exitCode = await process.exited;
  expect(exitCode).toBe(1);
  expect(stderr).toContain("MCP_ENABLED");
}, 15_000);

test("stdio MCP 可列房间、进房并按公开快照读取状态，审计日志可追溯", async () => {
  const roomSnapshot = {
    roomId: "1234",
    name: "Agent 测试房",
    phase: "waiting",
    allowSpectators: true,
    settings: { allowAgents: true },
    players: [
      {
        id: "player-1",
        name: "TestAgent",
        score: 0,
        online: true,
        isReady: false,
        isBot: false,
        isAgent: true,
        isHost: false,
        roundStatus: "waiting",
      },
    ],
    chat: [],
  };
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request)) return;
      return new Response("upgrade required", { status: 400 });
    },
    websocket: {
      message(ws, raw) {
        const message = JSON.parse(String(raw)) as {
          id: string;
          type: string;
          payload?: unknown;
        };
        const ack = (payload: unknown) =>
          ws.send(
            JSON.stringify({ type: "ack", id: message.id, requestType: message.type, payload })
          );
        if (message.type === "lobby.subscribeRooms") {
          ack({ subscribed: true });
          ws.send(
            JSON.stringify({
              type: "event",
              event: "lobby.rooms",
              payload: [
                {
                  roomId: "1234",
                  name: "Agent 测试房",
                  phase: "waiting",
                  playerCount: 1,
                  visibility: "public",
                  allowSpectators: true,
                },
              ],
            })
          );
          return;
        }
        if (message.type === "room.join") {
          ack({ roomId: "1234", playerId: "player-1", sessionToken: "agent-token" });
          ws.send(
            JSON.stringify({
              type: "event",
              event: "room.snapshot",
              payload: { mode: "full", revision: 1, state: roomSnapshot },
            })
          );
          return;
        }
        ack({});
      },
    },
  });
  servers.push(server);
  const port = server.port;
  const process = spawnMcp({
    MCP_ENABLED: "true",
    SERVER_URL: `http://127.0.0.1:${port}`,
    MCP_AGENT_NAME: "TestAgent",
  });
  const stdoutReader = process.stdout.getReader();
  const stderrPromise = new Response(process.stderr).text();
  const buffered = { text: "" };
  const send = async (message: Record<string, unknown>) => {
    await process.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const call = async (id: number, method: string, params?: unknown) => {
    await send({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    const line = await readLine(stdoutReader, buffered);
    expect(line).toBeDefined();
    return JSON.parse(line!) as Record<string, unknown>;
  };

  try {
    const initialized = await call(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(initialized.result).toMatchObject({
      protocolVersion: "2025-11-25",
      serverInfo: { name: "bakagame-mcp" },
    });
    // 不认识的版本不原样回显，而是回服务端支持的默认版本，由客户端决定是否继续。
    const unknown = await call(6, "initialize", { protocolVersion: "1999-01-01" });
    expect(unknown.result).toMatchObject({ protocolVersion: "2025-06-18" });

    const tools = await call(2, "tools/list");
    const names = (tools.result as { tools: Array<{ name: string }> }).tools.map(
      (tool) => tool.name
    );
    expect(names).toEqual(
      expect.arrayContaining(["list_rooms", "join_room", "get_screen", "ui_run"])
    );

    const joined = await call(3, "tools/call", {
      name: "join_room",
      arguments: { game: "faker", roomId: "1234" },
    });
    expect(joined.result).toMatchObject({ isError: false });
    const joinedText = (joined.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(joinedText).toContain('"isAgent":true');
    expect(joinedText).toContain('"playerId":"player-1"');

    const state = await call(4, "tools/call", {
      name: "get_screen",
      arguments: { game: "faker" },
    });
    const stateText = (state.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(stateText).toContain("Agent 测试房");
    expect(stateText).toContain('"players"');
    expect(stateText).toContain('"chat"');
    expect(stateText).not.toContain("agent-token");
    expect(stateText).not.toContain("privateState");

    const rooms = await call(5, "tools/call", {
      name: "list_rooms",
      arguments: { game: "faker" },
    });
    const roomsText = (rooms.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(roomsText).toContain('"roomId":"1234"');
  } finally {
    await process.stdin.end();
    await process.exited;
    const stderr = await stderrPromise;
    expect(stderr).toContain('"msg":"mcp.tool"');
    expect(stderr).toContain('"agent":"TestAgent"');
    expect(stderr).toContain('"tool":"join_room"');
    expect(stderr).toContain('"roomId":"1234"');
  }
}, 20_000);

test("stdio 写限流按 Agent 与游戏计数：每次换房号拿不到新额度", async () => {
  const server = Bun.serve({
    port: 0,
    fetch(request, srv) {
      if (srv.upgrade(request)) return;
      return new Response("upgrade required", { status: 400 });
    },
    websocket: {
      message(ws, raw) {
        const message = JSON.parse(String(raw)) as { id: string; type: string };
        ws.send(
          JSON.stringify({ type: "ack", id: message.id, requestType: message.type, payload: {} })
        );
      },
    },
  });
  servers.push(server);
  const process = spawnMcp({
    MCP_ENABLED: "true",
    SERVER_URL: `http://127.0.0.1:${server.port}`,
    MCP_AGENT_NAME: "RateAgent",
  });
  const stdoutReader = process.stdout.getReader();
  const stderrPromise = new Response(process.stderr).text();
  const buffered = { text: "" };
  try {
    const texts: string[] = [];
    for (let index = 0; index < 31; index += 1) {
      // control_page 是写工具，stdio 没有页面端口时立刻失败，只数额度；每次换一个房号。
      await process.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: index + 1,
          method: "tools/call",
          params: {
            name: "control_page",
            arguments: { code: "ABCD2345", game: "faker", roomId: `r${index}` },
          },
        })}
`
      );
      const line = await readLine(stdoutReader, buffered);
      texts.push(
        (JSON.parse(line!) as { result: { content: Array<{ text: string }> } }).result.content[0]!
          .text
      );
    }
    expect(texts.slice(0, 30).every((text) => text.includes("页面接管只能经站内远程"))).toBe(true);
    expect(texts[30]).toContain("Agent 操作过于频繁");
  } finally {
    await process.stdin.end();
    await process.exited;
    void stderrPromise;
  }
}, 30_000);

test("stdio 多个工具同时到达时按请求 ID 回忙，ping 仍立即响应", async () => {
  const child = spawnMcp({ MCP_ENABLED: "true" });
  const reader = child.stdout.getReader();
  const buffer = { text: "" };
  const stderr = new Response(child.stderr).text();
  try {
    const calls = Array.from({ length: 9 }, (_, id) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "get_mcp_policy" },
    }));
    const ping = { jsonrpc: "2.0", id: "ping", method: "ping" };
    await child.stdin.write(
      [...calls, ping].map((request) => JSON.stringify(request)).join("\n") + "\n"
    );
    const replies = [];
    for (let i = 0; i < 10; i++) replies.push(JSON.parse((await readLine(reader, buffer))!));
    expect(replies.find((r) => r.id === 8)?.result.content[0].text).toContain("BUSY");
    expect(replies.find((r) => r.id === "ping")?.result).toEqual({});
    expect(replies.filter((r) => r.result.isError === true)).toHaveLength(1);
  } finally {
    await child.stdin.end();
    await child.exited;
    await stderr;
  }
});

test("create_room 把房主规则参数交给游戏客户端", async () => {
  const calls: unknown[] = [];
  const fake = {
    create: async (...args: unknown[]) => {
      calls.push(args);
      return { game: "faker", roomId: "7777", playerId: "agent-1", snapshot: null };
    },
    currentRoom: () => undefined,
    currentPlayerId: () => undefined,
    currentSnapshot: () => undefined,
    ui: { screen: async () => ({ game: "faker", roomId: "7777" }) },
  } as unknown as AgentGameClient;
  const tool = TOOLS.find((entry) => entry.name === "create_room")!;
  const result = await tool.handler(
    {
      game: "faker",
      roomId: "7777",
      name: "Agent 房",
      allowAgents: true,
      allowSpectators: false,
    },
    { client: fake, agentName: "TestAgent" }
  );

  expect(calls[0]).toEqual([
    "faker",
    "7777",
    {
      name: "Agent 房",
      userName: "TestAgent",
      visibility: "public",
      allowSpectators: false,
      allowAgents: true,
    },
  ]);
  expect(result).toMatchObject({ game: "faker", roomId: "7777", isAgent: true });
});
