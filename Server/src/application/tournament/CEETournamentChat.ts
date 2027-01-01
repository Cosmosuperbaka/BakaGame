import { CHAT_LIMIT } from "../../config/Constants";
import { AppError } from "../../domain/Errors";
import { ceeTournamentLineupOf } from "../../domain/tournament/CEETournamentArrangement";
import type { CEETournamentMemberRecord } from "../../domain/tournament/CEETournamentRecord";
import {
  CEE_TOURNAMENT_LIMITS,
  type CEETournamentChatMessage,
  type CEETournamentMatchView,
  type CEETournamentPayload,
} from "../../shared/CEETournament";
import { acceptChatText } from "../room/ChatLog";
import { ceeTournamentCrewOf, type CEETournamentMatchRole } from "./CEETournamentAccess";
import { createId } from "./CEETournamentIds";
import type { CEETournamentScene } from "./CEETournamentRuntime";

/** 发送时按账号记下两类资格。工作人员入座或选手离座时，不能把原身份的历史带过去。 */
export interface CEETournamentChatEntry {
  message: CEETournamentChatMessage;
  /** 只供投影确认本人回显，不下发账号编号。 */
  senderAccountId: string;
  recipients: { teammates: ReadonlySet<string>; crew: ReadonlySet<string> } | null;
}

const accountsOf = (members: readonly CEETournamentMemberRecord[]) =>
  new Set(members.flatMap(({ accountId }) => (accountId ? [accountId] : [])));

type Chat = CEETournamentMatchView["chat"];

function seatSessionIdOf({ practice }: CEETournamentScene, role: CEETournamentMatchRole) {
  const occupant = role.seatId ? practice?.occupant(role.seatId) : undefined;
  return occupant?.kind === "account" ? occupant.seatSessionId : undefined;
}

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
  const staff = role.referee || role.director;
  const accountId =
    (staff || role.seatId) && !clientIssue
      ? scene.roster.members.find((m) => m.id === role.memberId)?.accountId
      : null;
  const team =
    role.seatId &&
    ceeTournamentLineupOf(record, match).find((s) => s.memberId === role.seatId)?.entrantId;
  const messages = state.chat.flatMap(({ message, recipients, senderAccountId }) =>
    recipients === null ||
    (accountId &&
      (staff
        ? recipients.crew.has(accountId)
        : team === message.entrantId && recipients.teammates.has(accountId)))
      ? [accountId === senderAccountId ? { ...message, mine: true } : message]
      : []
  );
  const seatSessionId = seatSessionIdOf(scene, role);
  return {
    channel: clientIssue ? null : channelOf(scene, role),
    ...(seatSessionId && { seatSessionId }),
    messages,
  };
}

export function sendCEETournamentChat(
  scene: CEETournamentScene,
  role: CEETournamentMatchRole,
  payload: CEETournamentPayload<"cee.tournament.chat">
): void {
  const { record, match, state, now, practice } = scene;
  if (payload.matchId !== match.id) throw new AppError("MATCH_CHANGED", "对局已经切换，请重新发送");
  const channel = channelOf(scene, role);
  const member = scene.roster.members.find((m) => m.id === role.memberId);
  if (!member?.accountId || !channel)
    throw new AppError("FORBIDDEN", "只有本场选手、裁判和导播可以发言");
  if (channel !== payload.channel || payload.seatSessionId !== seatSessionIdOf(scene, role))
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
    mine: false,
    entrantId,
    memberId: member.id,
    label: occupant?.kind === "account" ? occupant.label : member.label,
    role: role.referee ? "referee" : role.director ? "director" : "player",
  };
  const teammates = new Set(lineup.filter((s) => s.entrantId === entrantId).map((s) => s.memberId));
  const recipients =
    channel === "team"
      ? {
          teammates: accountsOf(record.members.filter(({ id }) => teammates.has(id))),
          // 只看指派与席位。暂时离线的工作人员回来后仍能看到任内的消息。
          crew: accountsOf([
            ...ceeTournamentCrewOf(scene.roster, match, "referee"),
            ...ceeTournamentCrewOf(scene.roster, match, "director"),
          ]),
        }
      : null;
  state.chat = [
    ...state.chat.slice(1 - CHAT_LIMIT),
    { message, senderAccountId: member.accountId, recipients },
  ];
}
