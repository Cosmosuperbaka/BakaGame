import { RUNTIME_SETTING_COPY, badgeLabelOf } from "@bakagame/shared/values";
import { GAME_LABELS } from "@/lib/GameLabels";
import { ANTI_CHEAT_REVIEW_LABELS } from "@/lib/AntiCheatCopy";
import { FEEDBACK_STATUS_LABELS } from "@/lib/FeedbackLabels";
import { STATUS_EVENT_STATUS_LABELS } from "@/lib/SystemStatus";
import { formatRoughSpan } from "@/lib/Time";

/**
 * 把一条操作记录说成一句话。记录是当时写下的快照，早先的可能缺字段：
 * 缺了哪一段就不说哪一段，不留空引号，也不把存储里的写法带到界面上。
 */

/** 一句话里的一段：普通文字，或要加重的人名。相邻两段直接相接，该有的空格已经写在文字里。 */
export type AuditPart = string | { name: string };

export interface AuditRecord {
  actor: { id: string; name: string } | null;
  action: string;
  targetId: string;
  detail: Record<string, unknown> | null;
  createdAt: string;
}

/** 操作人后面的那一截：都从文字说起，才接得上操作人。 */
type Clause = [string, ...AuditPart[]];

/** 从表里取一个中文名；键不是文字、或不在表里时给 null。 */
const labelIn = (labels: Record<string, string>, key: unknown): string | null =>
  typeof key === "string" && Object.hasOwn(labels, key) ? labels[key]! : null;

const textOf = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** 记录里的人：当时的名字没记下来就只说「一位用户」。 */
const personOf = ({ detail }: AuditRecord): AuditPart => {
  const name = textOf(detail?.name);
  return name ? { name } : "一位用户";
};

/** 人名与后面的字之间留一个空格，读得出名字到哪里为止；「一位用户」这类本来就是话的不留。 */
const after = (person: AuditPart, text: string): AuditPart[] => [
  person,
  typeof person === "string" ? text : ` ${text}`,
];
const around = (before: string, person: AuditPart, text = ""): Clause => [
  typeof person === "string" ? before : `${before} `,
  ...(text ? after(person, text) : [person]),
];

/** 「猜歌房间 4821」：房间的记录对象写作 `游戏:房号`。 */
const roomOf = ({ targetId }: AuditRecord): string | null => {
  const split = targetId.indexOf(":");
  const game = labelIn(GAME_LABELS, targetId.slice(0, Math.max(split, 0)));
  const roomId = targetId.slice(split + 1).trim();
  return game && roomId ? `${game}房间 ${roomId}` : null;
};

/** 封了多久按期限与记录时刻算；没有期限是永久，没记期限则两样都不说。 */
const banLengthOf = ({ detail, createdAt }: AuditRecord): "forever" | string | null => {
  const expiresAt = detail?.expiresAt;
  if (expiresAt === null) return "forever";
  if (typeof expiresAt !== "string") return null;
  const length = Date.parse(expiresAt) - Date.parse(createdAt);
  // 期限与记录时刻先后差着几毫秒，不归到整点会算出「6 天 23 小时」。
  return length > 0
    ? formatRoughSpan(Math.max(1, Math.round(length / 3_600_000)) * 3_600_000)
    : null;
};

const ban = (entry: AuditRecord): Clause => {
  const length = banLengthOf(entry);
  const reason = textOf(entry.detail?.reason);
  const rest = [
    length && length !== "forever" ? `，${length}` : "",
    reason ? `，因为「${reason}」` : "",
  ].join("");
  return [
    ...around(length === "forever" ? "永久封禁了" : "封禁了", personOf(entry)),
    ...(rest ? [rest] : []),
  ];
};

const setRole = (entry: AuditRecord): Clause => {
  const person = personOf(entry);
  if (entry.detail?.to === "admin") return around("把", person, "设为管理员");
  if (entry.detail?.to === "user") return around("取消了", person, "的管理员身份");
  return around("改了", person, "的身份");
};

const badgeOf = ({ detail }: AuditRecord): string => {
  // 徽章可能是后来下线的那种，表里没有就不点名。
  const label: string | undefined = badgeLabelOf({
    kind: detail?.badge as Parameters<typeof badgeLabelOf>[0]["kind"],
    serial: null,
  });
  return label ? `「${label}」徽章` : "一枚徽章";
};

const closeRoom = (entry: AuditRecord): Clause => {
  const name = textOf(entry.detail?.name);
  const players = entry.detail?.players;
  const room = roomOf(entry) ?? (name ? "房间" : "一个房间");
  const crowd = !Array.isArray(players)
    ? ""
    : players.length
      ? `，当时有 ${players.length} 人`
      : "，当时没有人";
  return [`关闭了${room}${name ? `「${name}」` : ""}${crowd}`];
};

const setFeedbackStatus = ({ detail }: AuditRecord): Clause => {
  const status = labelIn(FEEDBACK_STATUS_LABELS, detail?.to);
  return [status ? `把一条反馈标为${status}` : "改了一条反馈的状态"];
};

const setReviewStatus = ({ detail }: AuditRecord): Clause => {
  if (detail?.to === "open") return ["把一条反作弊记录退回待复核"];
  const status = labelIn(ANTI_CHEAT_REVIEW_LABELS, detail?.to);
  return [status ? `把一条反作弊记录标为${status}` : "改了一条反作弊记录的状态"];
};

const VERSION_SETTINGS = new Set(["clientMinDesktopVersion", "clientMinMobileVersion"]);

const updateSetting = ({ targetId, detail }: AuditRecord): Clause => {
  // 记录里可能是已经撤掉的开关。
  if (!Object.hasOwn(RUNTIME_SETTING_COPY, targetId)) return ["改了一项功能开关"];
  const { title } = RUNTIME_SETTING_COPY[targetId as keyof typeof RUNTIME_SETTING_COPY];
  const value = detail?.value;
  if (VERSION_SETTINGS.has(targetId)) {
    if (value === "") return [`取消了${title}的版本限制`];
    const version = textOf(value);
    return [`${version ? "把" : "改了"}${title}的最低版本${version ? `改成 ${version}` : ""}`];
  }
  if (value === "true") return [`打开了「${title}」`];
  if (value === "false") return [`关掉了「${title}」`];
  return [`改了「${title}」`];
};

/** 「公告「…」」；没记标题时说「一条公告」。 */
const noticeOf = ({ detail }: AuditRecord): string => {
  const title = textOf(detail?.title);
  return title ? `公告「${title}」` : "一条公告";
};

const updateNotice = (entry: AuditRecord): Clause => {
  const { from, to } = entry.detail ?? {};
  const status = from === to ? null : labelIn(STATUS_EVENT_STATUS_LABELS, to);
  return [status ? `把${noticeOf(entry)}改为${status}` : `修改了${noticeOf(entry)}`];
};

/** 「赛事「…」」；没记标题时说「一个赛事」。 */
const tournamentOf = ({ detail }: AuditRecord): string => {
  const title = textOf(detail?.title);
  return title ? `赛事「${title}」` : "一个赛事";
};

const createTournament = (entry: AuditRecord): Clause => {
  const { detail, actor } = entry;
  const owner = textOf(detail?.owner);
  const title = `新建了${detail?.official === true ? "官方" : ""}${tournamentOf(entry)}`;
  // 自己主办的不必再说一遍自己。
  return owner && owner !== actor?.name
    ? around(`${title}，交给`, { name: owner }, "主办")
    : [title];
};

/** 改动里记的是字段名，几个字段可能是同一回事。 */
const TOURNAMENT_CHANGES: Record<string, string> = {
  title: "标题",
  notice: "公告",
  startAt: "时间",
  endAt: "时间",
  registration: "报名方式",
  visibility: "谁看得到",
  official: "官方标记",
  owner: "创建者",
};
const updateTournament = (entry: AuditRecord): Clause => {
  const { detail } = entry;
  const changes: unknown[] = Array.isArray(detail?.changes) ? detail.changes : [];
  const parts = [
    ...new Set(changes.flatMap((change) => labelIn(TOURNAMENT_CHANGES, change) ?? [])),
  ];
  const [only] = parts.length === 1 ? changes : [];
  const owner = textOf(detail?.owner);
  if (only === "official")
    return [
      detail?.official === true
        ? `把${tournamentOf(entry)}标为官方`
        : `取消了${tournamentOf(entry)}的官方标记`,
    ];
  if (only === "owner" && owner) return around(`把${tournamentOf(entry)}转给`, { name: owner });
  return [`修改了${tournamentOf(entry)}${parts.length ? `的${parts.join("、")}` : ""}`];
};

const TOURNAMENT_THEN: Record<string, string> = {
  upcoming: "当时还没开始",
  running: "当时正在进行",
  finished: "当时已经结束",
};
const removeTournament = (entry: AuditRecord): Clause => {
  const { phase, players } = entry.detail ?? {};
  return [
    [
      `删除了${tournamentOf(entry)}`,
      labelIn(TOURNAMENT_THEN, phase),
      typeof players === "number" && players > 0 ? `有 ${players} 名选手` : null,
    ]
      .filter(Boolean)
      .join("，"),
  ];
};

/**
 * 每一种操作：筛选里的叫法，与它的那句话（不含操作人）。
 * 与服务端 `AdminService` 的写操作一一对应，顺序就是筛选下拉的顺序。
 */
const ACTIONS: Record<string, { label: string; say: (entry: AuditRecord) => Clause }> = {
  "user.ban": { label: "封禁", say: ban },
  "user.unban": { label: "解封", say: (entry) => around("解封了", personOf(entry)) },
  "user.setRole": { label: "任免管理员", say: setRole },
  "user.revokeSessions": {
    label: "强制下线",
    say: (entry) =>
      entry.actor?.id === entry.targetId
        ? ["让自己在所有设备上下线"]
        : around("让", personOf(entry), "在所有设备上下线"),
  },
  "user.grantBadge": {
    label: "授予徽章",
    say: (entry) => around("给", personOf(entry), `授予了${badgeOf(entry)}`),
  },
  "user.revokeBadge": {
    label: "收回徽章",
    say: (entry) => around("收回了", personOf(entry), `的${badgeOf(entry)}`),
  },
  "room.close": { label: "关闭房间", say: closeRoom },
  "room.kick": {
    label: "移出玩家",
    say: (entry) => around("把", personOf(entry), `移出了${roomOf(entry) ?? "房间"}`),
  },
  "feedback.reply": { label: "回复反馈", say: () => ["回复了一条反馈"] },
  "feedback.reattribute": { label: "更正回复署名", say: () => ["更正了一条反馈回复的署名"] },
  "feedback.setStatus": { label: "改反馈状态", say: setFeedbackStatus },
  "antiCheat.setStatus": { label: "处理反作弊记录", say: setReviewStatus },
  "tournament.create": { label: "新建赛事", say: createTournament },
  "tournament.update": { label: "修改赛事", say: updateTournament },
  "tournament.remove": { label: "删除赛事", say: removeTournament },
  "statusEvent.create": { label: "发布公告", say: (entry) => [`发布了${noticeOf(entry)}`] },
  "statusEvent.update": { label: "修改公告", say: updateNotice },
  "statusEvent.delete": { label: "删除公告", say: (entry) => [`删除了${noticeOf(entry)}`] },
  "runtimeSetting.update": { label: "改功能开关", say: updateSetting },
};

/** 筛选下拉的选项：只有真的会出现的操作。 */
export const AUDIT_ACTION_OPTIONS = Object.entries(ACTIONS).map(([value, { label }]) => ({
  value,
  label,
}));

/** 助手操作没有账号，沿用反馈审计时保存的署名。已注销的管理员不回推成助手。 */
export const auditSentence = (entry: AuditRecord): AuditPart[] => {
  const assistant = entry.action.startsWith("feedback.")
    ? textOf(entry.detail?.assistantName)
    : null;
  const name = entry.actor?.name ?? assistant;
  const actor: AuditPart = name ? { name } : "已注销的管理员";
  const [first, ...rest]: Clause = Object.hasOwn(ACTIONS, entry.action)
    ? ACTIONS[entry.action]!.say(entry)
    : ["做了一项旧版本的操作"];
  return [...after(actor, first), ...rest];
};
