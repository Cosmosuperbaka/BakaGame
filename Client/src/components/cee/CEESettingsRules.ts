import type { CEEDirectoryResult, CEESettings } from "@bakagame/shared";

export const offOr = (value: number, text: string) => (value === 0 ? "关闭" : text);

/** 从哪里出题的摘要；房间设置与赛事规则共用。 */
export const scopeSummary = (settings: CEESettings) => [
  settings.useIndex
    ? `目录 ${settings.indexId ?? "未填"}`
    : `${settings.startYear}–${settings.endYear} ${settings.useSubjectPerYear ? "每年" : ""}前 ${settings.topNSubjects} 部`,
  settings.mainCharacterOnly ? "仅主角" : `每部 ${settings.characterNum} 人`,
  settings.addedSubjects.length ? `追加 ${settings.addedSubjects.length} 部` : "",
];
/** 两个折叠组收起时的摘要。 */
export function summaries(settings: CEESettings) {
  return {
    // 这个面板只在房间确实开着反作弊时出现（建房那一刻决定，之后改不了），摘要无需再判开关。
    antiCheat: ["已开启：仅客户端、需登录"],
    question: [
      settings.answerMode === "manual" ? "指定出题人" : "随机出题",
      ...scopeSummary(settings),
    ],
    guess: [
      `${settings.maxAttempts} 次机会`,
      settings.timeLimit ? `每次 ${settings.timeLimit} 秒` : "不限行动时间",
      settings.syncMode ? "同步模式" : "",
      settings.nonstopMode ? "血战模式" : "",
      settings.globalPick ? "角色 BP" : "",
      // 比赛线索不给标签，标签 BP 随之不起作用，摘要只留前者。
      settings.competitionClues ? "比赛线索" : settings.tagBan ? "标签 BP" : "",
    ],
  };
}
/** 目录同步完给操作人的一句话。 */
export const directorySyncNotice = ({ subjectIds, missingSubjectIds }: CEEDirectoryResult) =>
  `已同步 ${subjectIds.length} 部作品${missingSubjectIds.length ? `，缺失 ${missingSubjectIds.length} 部` : ""}`;
/** 草稿能否保存：年份倒挂、目录未填或目录还没同步入库时先停住并给出原因。房间会自动保存，赛事规则由主办方点保存。 */
export function settingsValidationMessage(
  draft: CEESettings,
  syncedIndexId: number | null,
  syncFirst = "目录需要先同步，同步后自动保存"
): string {
  if (draft.startYear > draft.endYear) return "起始年份不能晚于结束年份";
  if (draft.useIndex && !draft.indexId) return "请填写 Bangumi 目录编号";
  if (draft.useIndex && draft.indexId !== syncedIndexId) return syncFirst;
  return "";
}
