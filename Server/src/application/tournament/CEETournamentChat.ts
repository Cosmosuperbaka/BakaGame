import { CHAT_LIMIT } from "../../config/Constants";
import { AppError } from "../../domain/Errors";
import { ceeTournamentLineupOf } from "../../domain/tournament/CEETournamentArrangement";
import {
  CEE_TOURNAMENT_LIMITS,
  type CEETournamentChatMessage,
  type CEETournamentMatchView,
  type CEETournamentPayload,
} from "../../shared/CEETournament";
import { acceptChatText } from "../room/ChatLog";
import type { CEETournamentMatchRole } from "./CEETournamentAccess";
import { createId } from "./CEETournamentIds";
import type { CEETournamentScene } from "./CEETournamentRuntime";

/** 观众只能读全场消息。队聊保留发送时的收件人，练习房换座不能接收上一位的消息。 */
export interface CEETournamentChatEntry {
  message: CEETournamentChatMessage;
  recipients: ReadonlySet<string> | null;
}

type Chat = CEETournamentMatchView["chat"];

function channelOf(
  { state, match }: CEETournamentScene,
  role: CEETournamentMatchRole
): Chat["channel"] {
  if (role.referee || role.director) return "all";
  if (!role.seatId || state.loading || state.broken) return null;
  return !match.result && state.play?.question?.phase === "guessing" ? "team" : "all";
}

export function ceeTournamentChatView(
  scene: CEETournamentScene,
  role: CEETournamentMatchRole,
  clientIssue: CEETournamentMatchView["clientIssue"]
): Chat {
  const { record, match, state } = scene;
  const player =
    role.seatId && !clientIssue ? record.members.find((m) => m.id === role.seatId) : null;
  const team =
    player && ceeTournamentLineupOf(record, match).find((s) => s.memberId === player.id)?.entrantId;
  const messages = state.chat.flatMap(({ message, recipients }) =>
    recipients === null ||
    role.referee ||
    role.director ||
    (player?.accountId && team === message.entrantId && recipients.has(player.accountId))
      ? [message]
      : []
  );
  return { channel: clientIssue ? null : channelOf(scene, role), messages };
}

export function sendCEETournamentChat(
  scene: CEETournamentScene,
  role: CEETournamentMatchRole,
  payload: CEETournamentPayload<"cee.tournament.chat">
): void {
  const { record, match, state, now, practice } = scene;
  if (payload.matchId !== match.id) throw new AppError("MATCH_CHANGED", "对局已经切换，请重新发送");
  const channel = channelOf(scene, role);
  const member = record.members.find((m) => m.id === role.memberId);
  if (!member?.accountId || !channel)
    throw new AppError("FORBIDDEN", "只有本场选手、裁判和导播可以发言");
  if (channel !== payload.channel)
    throw new AppError("INVALID_PHASE", "聊天范围已经改变，请确认后重发");
  const text = acceptChatText(payload.text, {
    maxLength: CEE_TOURNAMENT_LIMITS.chatLength,
    emptyError: { code: "EMPTY_MESSAGE", message: "请输入聊天内容" },
  });
  const lineup = ceeTournamentLineupOf(record, match);
  const entrantId = lineup.find((s) => s.memberId === role.seatId)?.entrantId ?? null;
  const occupant = practice?.occupant(member.id);
  const message: CEETournamentChatMessage = {
    id: createId(),
    createdAt: now,
    text,
    channel,
    entrantId,
    memberId: member.id,
    label: occupant?.kind === "account" ? occupant.label : member.label,
    role: role.referee ? "referee" : role.director ? "director" : "player",
  };
  const teammates = new Set(lineup.filter((s) => s.entrantId === entrantId).map((s) => s.memberId));
  const recipients =
    channel === "team"
      ? new Set(
          record.members.flatMap(({ id, accountId }) =>
            accountId && teammates.has(id) ? [accountId] : []
          )
        )
      : null;
  state.chat = [...state.chat.slice(1 - CHAT_LIMIT), { message, recipients }];
}
