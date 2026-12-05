import assert from "node:assert/strict";
import type {
  CEERoomEnterResult,
  CEERoomSnapshot,
  SonGuessrRoomEnterAck,
  SonGuessrRoomSnapshot,
  WhoIsFakerRoomEnterAck,
  WhoIsFakerRoomSnapshot,
} from "../../src/shared/Index";
import { GameSocket, type CommandResult } from "../loadtest/Socket";

const games = [
  { prefix: "", roomId: "1131" },
  { prefix: "song.", roomId: "1132" },
  { prefix: "cee.", roomId: "1133" },
] as const;
type Game = (typeof games)[number];
type Snapshot = WhoIsFakerRoomSnapshot | SonGuessrRoomSnapshot | CEERoomSnapshot;

function entered(result: CommandResult) {
  assert.ok(result.ok, result.ok ? undefined : result.code);
  const entry = result.payload as
    WhoIsFakerRoomEnterAck | SonGuessrRoomEnterAck | CEERoomEnterResult;
  const playerId = "playerId" in entry ? entry.playerId : entry.privateState.playerId;
  assert.ok(playerId);
  assert.ok(entry.sessionToken);
  return { roomId: entry.roomId, sessionToken: entry.sessionToken, playerId };
}

export class ShutdownRooms {
  private sockets: GameSocket[] = [];

  constructor(private readonly baseUrl: string) {}

  private async open(game: Game) {
    const event = game.prefix + "room.snapshot";
    const first = Promise.withResolvers<void>();
    const socket = new GameSocket({
      url: this.baseUrl.replace("http:", "ws:") + "/api/ws",
      syncCommand: game.prefix + "room.requestSync",
      stateEvents: [event],
      onEvent: (name) => {
        if (name === event && socket.state(event)) first.resolve();
      },
    });
    this.sockets.push(socket);
    await socket.open();
    return { socket, first: first.promise, event };
  }

  async create() {
    const rooms = [];
    for (const game of games) {
      const { socket } = await this.open(game);
      const { prefix, roomId } = game;
      const seat = entered(
        await socket.command(prefix + "room.create", {
          roomId,
          name: "恢复房" + roomId,
          userName: "房主",
          visibility: "public",
          allowSpectators: true,
          ...(prefix === "cee." ? { source: "native" } : {}),
        })
      );
      assert.equal(seat.roomId, roomId);
      const message = "停机前的消息" + roomId;
      const sent = await socket.command(
        prefix + "chat.send",
        { text: message },
        {
          roomId,
          sessionToken: seat.sessionToken,
        }
      );
      assert.ok(sent.ok, sent.ok ? undefined : sent.code);
      rooms.push({ game, seat, message });
    }
    return rooms;
  }

  async verifyRestored(rooms: Awaited<ReturnType<ShutdownRooms["create"]>>) {
    for (const { game, seat, message } of rooms) {
      const { socket, first, event } = await this.open(game);
      const result = await socket.command(game.prefix + "room.reconnect", {
        roomId: game.roomId,
        sessionToken: seat.sessionToken,
      });
      const restored = entered(result);
      assert.equal(restored.roomId, game.roomId);
      assert.equal(restored.playerId, seat.playerId);
      const sync = await socket.command(
        game.prefix + "room.requestSync",
        {},
        {
          roomId: game.roomId,
          sessionToken: restored.sessionToken,
        }
      );
      assert.ok(sync.ok, sync.ok ? undefined : sync.code);
      const signal = AbortSignal.timeout(3000);
      await Promise.race([
        first,
        new Promise<never>((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error(event + " 超时")), {
            once: true,
          });
        }),
      ]);
      const snapshot = socket.state<Snapshot>(event)!;
      assert.equal(snapshot.roomId, game.roomId);
      assert.equal(snapshot.hostPlayerId, seat.playerId);
      assert.equal("status" in snapshot ? snapshot.status.phase : snapshot.phase, "waiting");
      assert.ok(snapshot.players.some((player) => player.id === seat.playerId && player.online));
      assert.ok(
        snapshot.chat.some((item) => item.playerId === seat.playerId && item.text === message)
      );
    }
  }

  async verifyConsumed() {
    for (const game of games) {
      const { socket } = await this.open(game);
      const join = await socket.command(
        game.prefix + "room.join",
        { userName: "访客" },
        { roomId: game.roomId }
      );
      assert.ok(!join.ok);
      assert.equal(join.code, "ROOM_NOT_FOUND", game.roomId);
    }
  }

  async close() {
    await Promise.all(this.sockets.map((socket) => socket.close()));
    this.sockets = [];
  }
}
