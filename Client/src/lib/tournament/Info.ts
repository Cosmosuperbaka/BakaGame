import type { CEETournamentInfo } from "@bakagame/shared";

// ==================== 赛事信息 ====================

export const INFO_SECTIONS = ["basic", "time", "registration", "visibility"] as const;
export type InfoSection = (typeof INFO_SECTIONS)[number];
export const INFO_SECTION_TEXT: Record<InfoSection, string> = {
  basic: "标题与公告",
  time: "时间",
  registration: "报名",
  visibility: "谁看得到",
};

interface InfoProblem {
  section: InfoSection;
  message: string;
}
/** 还不能存的地方，次序同页面上的几段。照要交上去的样子看：不收报名时，收起来的截止时间不算数。 */
export function infoProblems(info: CEETournamentInfo): InfoProblem[] {
  const { title, startAt, endAt, registration } = readyInfo(info);
  const problems: InfoProblem[] = [];
  if (!title) problems.push({ section: "basic", message: "给赛事起个标题" });
  if (startAt >= endAt) problems.push({ section: "time", message: "结束时间要晚于开始时间" });
  if (registration.until !== null && registration.until > endAt)
    problems.push({ section: "registration", message: "报名截止不能晚于赛事结束" });
  return problems;
}

/** 要交上去的样子：标题去掉两头的空格；不收报名就没有截止时刻。 */
export const readyInfo = (info: CEETournamentInfo): CEETournamentInfo => ({
  ...info,
  title: info.title.trim(),
  registration:
    info.registration.mode === "closed" ? { ...info.registration, until: null } : info.registration,
});
