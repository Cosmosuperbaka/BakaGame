import type { CEECompetitionClues, CEERoomSnapshot, CEESettings } from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";

/**
 * 自动保存在发出命令的那一刻核对：Store 里当前快照仍是草稿所属的房间、且仍在等待阶段才允许提交。
 * 回调里的 `enabled` 证明不了这一点——防抖窗口内房主点了开始或退房，组件卸载冲刷出的仍是旧草稿，
 * 命令却会落到新阶段或新房间的连接上。返回当前快照；不满足时返回 `null`，调用方丢弃这次保存。
 */
export function waitingSnapshotOf(roomId: string): CEERoomSnapshot | null {
  const snapshot = useCEEStore.getState().snapshot;
  return snapshot?.roomId === roomId && snapshot.phase === "waiting" ? snapshot : null;
}

/** 把比赛线索换成给定的一份；关闭就是去掉这一项，不留空值。 */
export function withClues(
  settings: CEESettings,
  clues: CEECompetitionClues | null | undefined
): CEESettings {
  const rest = { ...settings };
  delete rest.competitionClues;
  return clues ? { ...rest, competitionClues: clues } : rest;
}

/**
 * 写进下次建房记忆的设置。MCP 接入与比赛线索只为这一间房开启：不进记忆，
 * 新房间沿用上次设置时也以它自己的现值为准（见 `restoreCEESettings`）。
 */
export const rememberedSettings = (settings: CEESettings): CEESettings =>
  withClues({ ...settings, syncMode: false, allowAgents: false }, null);
