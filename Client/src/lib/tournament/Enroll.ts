import type {
  CEETournamentRegistrationMode,
  CEETournamentSelfView,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_ID } from "@bakagame/shared/values";

// ==================== 报名走到哪一步 ====================

export type Enrollment =
  /** 已经是参赛选手。 */
  | "joined"
  /** 交了报名，等主办方审核。 */
  | "pending"
  | "rejected"
  /** 填了就能报名。 */
  | "apply"
  /** 要有一次性邀请码。 */
  | "invite"
  /** 主办方不收报名，名单由他定。 */
  | "closed"
  /** 过了截止时刻，或赛事已经结束。 */
  | "ended";

export function enrollmentOf(
  { applying, info }: Pick<CEETournamentView, "applying" | "info">,
  self: Pick<CEETournamentSelfView, "member"> | null
): Enrollment {
  switch (self?.member?.player) {
    case "approved":
      return "joined";
    case "pending":
      return "pending";
    case "rejected":
      return "rejected";
  }
  const { mode } = info.registration;
  if (applying) return mode === "invite" ? "invite" : "apply";
  return mode === "closed" ? "closed" : "ended";
}

/** 有没有报名或参赛身份可看：不收报名、也不在名单上的人没有，除非是拿着邀请码来的。 */
export const enrollmentShown = (step: Enrollment, code: string | null): boolean =>
  code !== null || (step !== "closed" && step !== "ended");

/** 退出以后还能怎么回来，照报名方式写。 */
export const REJOIN_TEXT: Record<CEETournamentRegistrationMode, string> = {
  open: "退出后想再参加要重新报名",
  invite: "退出后想再参加要用新的邀请码",
  closed: "退出后想再参加，要请主办方把你加回来",
};

/** 邀请码用不了的几种原因，按错误码；不在内的是没问到，可以再试。 */
export const DEAD_INVITE_TEXT: Partial<Record<string, string>> = {
  INVITE_USED: "这个邀请码已经用过了，每个只能用一次。想参加的话，找主办方再要一个。",
  INVITE_NOT_FOUND: "这个邀请码不对，或者已经被撤销。想参加的话，找主办方再要一个。",
  TOURNAMENT_APPLY_CLOSED: "现在不收报名，这个邀请码不能用来参赛。想参加的话，直接联系主办方。",
};

const { alphabet, inviteLength } = CEE_TOURNAMENT_ID;
const INVITE_SHAPE = new RegExp(`^[${alphabet}]{${inviteLength}}$`);
/** 抄来的邀请码常带着空格、横线和小写：统一成服务端认的写法。 */
export const cleanInvite = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/[\s\p{Pd}]/gu, "")
    .toUpperCase();
/** 位数或字符不对的不必去问服务端；写法没有问题为 null。 */
export const inviteProblem = (code: string): string | null =>
  INVITE_SHAPE.test(code) ? null : `邀请码是 ${inviteLength} 位字母和数字，看看有没有抄漏`;

/** 邀请链接带的参数：主页认出它就直接填好邀请码。 */
export const INVITE_PARAM = "invite";
