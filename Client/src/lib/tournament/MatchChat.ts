import type { CEETournamentChatMessage, CEETournamentMatchView } from "@bakagame/shared";

// ==================== 锦标赛对局聊天纯逻辑 ====================
// 可见范围与可写频道一律以服务端 `match.chat` 为准，客户端不做权限推断或消息隐藏。

export type TournamentChatChannel = CEETournamentChatMessage["channel"];

export interface TournamentChatDraft {
  text: string;
  /** 撰写这条草稿时锁定的目标频道；清空草稿后释放。 */
  composedChannel: TournamentChatChannel | null;
}

export interface TournamentChatGuard {
  from: TournamentChatChannel;
  to: TournamentChatChannel;
}

export interface TournamentChatScopeDescriptor {
  badge: string;
  hint: string;
  placeholder: string;
  readOnly: boolean;
}

export interface TournamentChatMessageMeta {
  isSelf: boolean;
  roleBadge: string | null;
  entrantName: string | null;
}

export const CHAT_ROLE_LABEL: Record<CEETournamentChatMessage["role"], string> = {
  player: "选手",
  referee: "裁判",
  director: "导播",
};

export const EMPTY_CHAT_DRAFT: TournamentChatDraft = {
  text: "",
  composedChannel: null,
};

/**
 * 更新草稿文本并锁定撰写频道：已有非空草稿时绝不随阶段切换静默改写 `composedChannel`，
 * 避免队聊草稿在题目结算后误发到全场。
 */
export function editChatDraft(
  draft: TournamentChatDraft,
  nextText: string,
  currentChannel: TournamentChatChannel | null
): TournamentChatDraft {
  if (!nextText.trim()) return { text: nextText, composedChannel: null };
  return {
    text: nextText,
    composedChannel: draft.composedChannel ?? currentChannel,
  };
}

/** 显式确认将当前草稿切换为新的目标频道。 */
export function adoptChatChannel(
  draft: TournamentChatDraft,
  nextChannel: TournamentChatChannel | null
): TournamentChatDraft {
  return {
    ...draft,
    composedChannel: draft.text.trim() ? nextChannel : null,
  };
}

/** 当非空草稿锁定的频道与服务端当前允许发言的频道不一致时，返回守卫信息以拦截误发。 */
export function chatDraftGuard(
  draft: TournamentChatDraft,
  currentChannel: TournamentChatChannel | null
): TournamentChatGuard | null {
  if (!draft.text.trim() || !draft.composedChannel || !currentChannel) return null;
  if (draft.composedChannel === currentChannel) return null;
  return { from: draft.composedChannel, to: currentChannel };
}

/** 按服务端给出的 `match.chat.channel` 生成当前可见范围提示与占位文案。 */
export function chatScopeDescriptor(
  match: Pick<CEETournamentMatchView, "chat" | "duties" | "seatId" | "clientIssue" | "practice">
): TournamentChatScopeDescriptor {
  const { channel } = match.chat;
  if (channel === "team") {
    return {
      badge: "队内",
      hint: "仅队友、当场裁判与导播可见",
      placeholder: "发给队友（当场裁判与导播可见）…",
      readOnly: false,
    };
  }
  if (channel === "all") {
    const isStaff = match.duties.includes("referee") || match.duties.includes("director");
    return {
      badge: "全场",
      hint: isStaff ? "裁判与导播发言全场可见" : "当前阶段全场互见",
      placeholder: isStaff ? "向全场发言…" : "全场发言…",
      readOnly: false,
    };
  }
  return {
    badge: "只读",
    hint:
      match.seatId !== null && !match.practice && match.clientIssue
        ? "使用官方客户端入场后可发言"
        : "观众仅可查看公开消息",
    placeholder: "",
    readOnly: true,
  };
}

/** 同一席位可先后坐过不同账号。只有旧消息缺少本人标记时，才按成员编号回退。 */
export function isOwnChatMessage(
  message: Pick<CEETournamentChatMessage, "mine" | "memberId">,
  seatId: string | null,
  selfMemberId: string | null
) {
  return message.mine ?? (message.memberId === seatId || message.memberId === selfMemberId);
}

/** 派生单条消息的发送者归属、工作人员身份徽标与队聊队名。 */
export function chatMessageMeta(
  message: CEETournamentChatMessage,
  match: Pick<CEETournamentMatchView, "seatId" | "entrants">,
  selfMemberId: string | null = null
): TournamentChatMessageMeta {
  const isSelf = isOwnChatMessage(message, match.seatId, selfMemberId);
  const roleBadge = message.role === "player" ? null : CHAT_ROLE_LABEL[message.role];
  const entrantName =
    message.entrantId !== null
      ? (match.entrants.find((entry) => entry.id === message.entrantId)?.name ?? null)
      : null;
  return { isSelf, roleBadge, entrantName };
}

/** 本地 24 小时制 HH:mm 时间戳。 */
export function formatChatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}
