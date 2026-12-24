import { randomUUID } from "node:crypto";
import { LRUCache } from "lru-cache";
import { AppError } from "../domain/Errors";
import { toOriginalMessage } from "../infrastructure/CEEOriginalProtocol";
import { containsSensitiveText } from "../infrastructure/SensitiveText";
import type { CEEPayload } from "../shared/CEE";
import type { ChatMessage } from "../shared/Model";
import { publish, selfOf, type CEEOriginalContext } from "./CEEOriginalContext";
import type { CEEOriginalChatRoom, CEEOriginalSession } from "./CEEOriginalModel";

const CHAT_HISTORY = 100;

/** 同房的本站玩家共用一份聊天，头一个用到的负责建。 */
export function chatRoomOf(ctx: CEEOriginalContext, roomId: string): CEEOriginalChatRoom {
  const known = ctx.chats.get(roomId);
  if (known) return known;
  const room: CEEOriginalChatRoom = {
    generation: randomUUID(),
    chat: [],
    notes: new Map(),
    seenRoundKeys: new LRUCache({ max: 256 }),
  };
  ctx.chats.set(roomId, room);
  return room;
}

const peersOf = (ctx: CEEOriginalContext, roomId: string): CEEOriginalSession[] =>
  [...ctx.sessions.values()].filter((peer) => peer.confirmed && peer.roomId === roomId);

function post(
  ctx: CEEOriginalContext,
  room: CEEOriginalChatRoom,
  author: { id: string; name: string },
  text: string
): ChatMessage {
  const message = {
    id: `cee_chat_${randomUUID()}`,
    playerId: author.id,
    playerName: author.name,
    text,
    createdAt: ctx.now(),
    system: false,
  };
  room.chat = [...room.chat, message].slice(-CHAT_HISTORY);
  return message;
}

export function sendChat(
  ctx: CEEOriginalContext,
  session: CEEOriginalSession,
  { text, sticker }: CEEPayload<"cee.chat.send">
): { message: ChatMessage } {
  const me = selfOf(session);
  const said = text.trim();
  if (!said) throw new AppError("CHAT_EMPTY", "消息不能为空");
  const room = chatRoomOf(ctx, session.roomId);
  const message = post(ctx, room, me, said);
  // 原版没有聊天栏，只有玩家名后面的一句留言；与原版网页一样只管发，不等回执。
  const note = toOriginalMessage(said, sticker);
  room.notes.set(me.name, note);
  session.socket.emit("updatePlayerMessage", { roomId: session.roomId, message: note });
  for (const peer of peersOf(ctx, session.roomId)) publish(ctx, peer);
  return { message };
}

/**
 * 原版玩家说话只能改自己名字后面的留言：改一次算说了一句，进房时已经写着的也算。
 *
 * 留言随玩家列表反复推给同房的每条连接，到得有先有后：只听最早进来的那一条，与上次不同才算。
 */
export function hearNotes(ctx: CEEOriginalContext, session: CEEOriginalSession): void {
  const peers = peersOf(ctx, session.roomId);
  if (peers[0] !== session) return;
  const room = chatRoomOf(ctx, session.roomId);
  const ours = new Set(peers.map(({ socket }) => socket.id));
  let heard = false;
  for (const player of session.players) {
    // 本站玩家的留言就是他刚发的那条聊天。
    if (ours.has(player.id) || player.note === (room.notes.get(player.name) ?? "")) continue;
    room.notes.set(player.name, player.note);
    // 人已经断线，留下的那句不是新说的；聊天里不许说的话也不转进来。
    if (!player.note || !player.online || containsSensitiveText(player.note)) continue;
    post(ctx, room, player, player.note);
    heard = true;
  }
  if (heard) for (const peer of peers) publish(ctx, peer);
}

/** 同一张标签页换了上游 socket 后，本地聊天记录仍算它发的；没有标签页身份的连接不做关联。 */
export function adoptChatHistory(
  room: CEEOriginalChatRoom,
  tabKey: string | undefined,
  playerId: string | undefined
): void {
  if (!tabKey || !playerId) return;
  const authors = (room.chatAuthors ??= new Map());
  const previous = authors.get(tabKey);
  authors.set(tabKey, playerId);
  if (!previous || previous === playerId) return;
  room.chat = room.chat.map((message) =>
    message.playerId === previous ? { ...message, playerId } : message
  );
}
