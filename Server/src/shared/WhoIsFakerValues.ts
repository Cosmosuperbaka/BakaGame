import type { WhoIsFakerRole, RoundWinner, RoundHistoryEntry } from "./WhoIsFaker";

// ==================== 谁是卧底（WhoIsFaker）纯值 ====================
// 客户端从这里取值；本文件不得引入任何 schema 构造模块。

/**
 * 弃票在 VoteRecord 里占用一个保留的 targetId：
 * 弃票同样是一次已完成的投票，必须计入「谁还没投」的判定，
 * 因此不能用「没有记录」来表示。计票时不计入任何玩家的得票。
 */
export const ABSTAIN_TARGET_ID = "abstain";

// 角色中文名
export const FAKER_ROLE_LABELS: Record<WhoIsFakerRole, string> = {
  civilian: "平民",
  undercover: "卧底",
  angel: "天使",
  blank: "白板",
};

// 胜利者中文名
export const FAKER_WINNER_LABELS: Record<RoundWinner, string> = {
  good: "好人阵营胜利",
  undercover: "卧底阵营胜利",
  blank: "白板胜利",
  aborted: "游戏中断",
};

export const FAKER_REMOVAL_REASON_TEXT: Record<
  Extract<RoundHistoryEntry, { kind: "removal" }>["reason"],
  string
> = {
  left: "主动离开",
  timeout: "离线超时被移出",
  kicked: "被房主移出",
  disconnected: "掉线后被出题人移出",
};
