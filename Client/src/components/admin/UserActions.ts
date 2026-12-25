import type { AdminUser, AdminUserDetail, ManualBadgeKind } from "@bakagame/shared";
import { BADGE_LABELS } from "@bakagame/shared/values";
import { formatMoment } from "@/lib/AdminFormat";
import { adminWrites } from "@/lib/AdminWrites";
import { serverNow } from "@/stores/UseServerClock";

/** 用户详情里点了要先确认的写操作。 */
export type UserActionKind = "revoke" | "role" | ManualBadgeKind;

export interface UserActionSpec {
  title: string;
  description: string;
  confirmLabel: string;
  /** 授予徽章是正向操作，确认钮不用危险色。 */
  destructive: boolean;
  /** 成功后在详情里显示的一句话。 */
  success: string;
  run: () => Promise<unknown>;
}

/** 「永久封禁」「封禁到 1 月 7 日 20:00」；到期的要等本人下次登录才真正解除，账号上还挂着。 */
export const banTermOf = ({ banExpires }: Pick<AdminUser, "banExpires">) => {
  if (!banExpires) return "永久封禁";
  return Date.parse(banExpires) > serverNow() ? `封禁到 ${formatMoment(banExpires)}` : "封禁已到期";
};

/** 主理人徽章与服务端的主理人判定同源（按配置的主理人账号自动授予）。 */
const isOwnerAccount = (user: AdminUserDetail) =>
  user.badges.some((badge) => badge.kind === "owner");

export interface UserLimits {
  revoke: boolean;
  role: boolean;
  /** 封禁或解封。 */
  ban: boolean;
  /** 有操作做不了时，为什么。 */
  note: string | null;
}

/** 服务端一定会拒绝的操作不摆出来，用一句话说明；规则与 `AdminService` 相同。 */
export function userLimits(user: AdminUserDetail, self: boolean): UserLimits {
  if (self)
    return {
      revoke: true,
      role: false,
      ban: false,
      note: "这是你自己的账号，不能封禁，也不能改管理员身份。",
    };
  if (isOwnerAccount(user))
    return {
      revoke: false,
      role: false,
      ban: false,
      note: "主理人的账号，别人不能封禁、强制下线或取消管理员。",
    };
  if (user.role === "admin")
    return { revoke: true, role: true, ban: false, note: "要封禁管理员，得先取消管理员身份。" };
  // 封禁时登录已经全部清掉，再强制下线没有东西可清。
  if (user.banned)
    return { revoke: false, role: false, ban: true, note: "解封之后才能设为管理员。" };
  return { revoke: true, role: true, ban: true, note: null };
}

/** 授予、收回各种徽章会带来什么变化。 */
const BADGE_EFFECTS: Record<ManualBadgeKind, { grant: string; revoke: string }> = {
  contributor: {
    grant: "的个人资料上会多一枚「贡献者」，所有人都看得到。",
    revoke: "的个人资料上不再有「贡献者」，正戴着的话也会摘下来。",
  },
  builder: {
    grant: "可以自己创建锦标赛的赛事，个人资料上也会多一枚「共建者」。",
    revoke: "不能再创建新的赛事，已经建好的照常进行；正戴着这枚徽章的话也会摘下来。",
  },
};

/** 点下按钮的那一刻按当时的账号状态定下确认框的文案与动作，退场动画里不随刷新后的数据变样。 */
export function userActionSpec(
  kind: UserActionKind,
  user: AdminUserDetail,
  self: boolean
): UserActionSpec {
  const who = `「${user.name}」`;
  if (kind === "revoke")
    return {
      title: "强制下线",
      description: `${who}在所有设备上的登录都会失效，要重新登录才能继续用这个账号${self ? "，包括你现在用的这一台" : ""}。`,
      confirmLabel: "强制下线",
      destructive: true,
      success: `${who}在所有设备上都下线了。`,
      run: () => adminWrites.revokeSessions({ userId: user.id }),
    };
  if (kind === "role") {
    const promote = user.role !== "admin";
    return {
      title: promote ? "设为管理员" : "取消管理员",
      description: promote
        ? `${who}将能进入这个后台，封禁用户、关闭房间、改功能开关。`
        : `${who}会马上失去后台的全部权限，账号本身不受影响。`,
      confirmLabel: promote ? "设为管理员" : "取消管理员",
      destructive: true,
      success: promote ? `已把${who}设为管理员。` : `已取消${who}的管理员身份。`,
      run: () => adminWrites.setUserRole({ userId: user.id, role: promote ? "admin" : "user" }),
    };
  }
  const grant = !user.badges.some((badge) => badge.kind === kind);
  const label = BADGE_LABELS[kind];
  return {
    title: `${grant ? "授予" : "收回"}${label}徽章`,
    description: `${who}${BADGE_EFFECTS[kind][grant ? "grant" : "revoke"]}`,
    confirmLabel: grant ? "授予" : "收回",
    destructive: !grant,
    success: grant ? `已授予${who}${label}徽章。` : `已收回${who}的${label}徽章。`,
    run: () =>
      (grant ? adminWrites.grantBadge : adminWrites.revokeBadge)({ userId: user.id, badge: kind }),
  };
}
