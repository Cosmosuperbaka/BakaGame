import { createElement } from "react";
import type { Decorator } from "@storybook/react-vite";
import type {
  AccountProfile,
  AdminAntiCheatReview,
  AdminFeedback,
  AdminFeedbackDetail,
  AdminOverview,
  AdminRoom,
  AdminRuntimeSetting,
  AdminTournament,
  AdminTournamentDetail,
  AdminUser,
  AdminUserDetail,
  PublicStatusEvent,
} from "@bakagame/shared";
import { RUNTIME_SETTING_COPY } from "@bakagame/shared/values";
import { presetAccount, stubApi, type StubReply } from "./Account";
import { ADMIN_GAME_RECORDS } from "./AdminGameRecords";

// ==================== 管理后台各面板故事的假数据与假接口 ====================
// 全部虚构：昵称、QQ 号、房间号都是编的，不对应任何真实账号。截图脚本把「当前时间」固定在
// 2027-01-01 12:00（北京时间），这里的时刻都落在它之前的几天里，跨天、跨月都有。

const at = (iso: string) => `${iso}+08:00`;
const ms = (iso: string) => Date.parse(at(iso));
const DAY = 86_400_000;

const ADMIN_PROFILE: AccountProfile = {
  id: "u-admin",
  name: "站长小布丁",
  qqNumber: "100001",
  image: null,
  showQq: false,
  role: "admin",
  badges: [{ kind: "owner", serial: null }],
  equippedBadge: "owner",
  nameChangedAt: null,
  createdAt: at("2026-06-01T09:00:00"),
};

/** 昵称上限 24 个字，人名出现的地方都按顶满的长度看一遍。 */
export const LONG_NAME = "这个昵称真的起得非常非常非常长长到列表里放不下啦";

const NAMES = [
  "小布丁",
  "一个昵称起得非常非常长以至于表格放不下的玩家",
  "路人甲",
  "Kotone_Fujita",
  "猫猫",
  "今天也要早睡",
  "番剧考古学家",
  "Q",
  "听前奏就能猜出来的人",
  "月见",
  "anonymous_tester_2026",
  "芝士雪豹",
  "白开水",
  "OP 收藏家",
  "夜猫子",
  "柚子茶",
  "Lain",
  "第三人称",
  "冷笑话大王",
  "末班车",
];

const ref = (index: number) => ({
  id: `u-${index + 1}`,
  name: NAMES[index % NAMES.length],
  qqNumber: String(800_000 + index * 137),
  image: null,
});

// ---------- 用户 ----------

export const ADMIN_USERS: AdminUser[] = Array.from({ length: 57 }, (_, index) => {
  const base = ref(index);
  const banned = index === 2 || index === 9;
  return {
    ...base,
    role: index === 0 || index === 5 ? "admin" : "user",
    banned,
    banReason: banned ? "多次在聊天里刷屏广告" : null,
    banExpires: index === 2 ? at("2027-01-07T20:00:00") : null,
    showQq: index % 3 === 0,
    badges:
      index === 0
        ? [
            { kind: "owner", serial: null },
            { kind: "contributor", serial: null },
            { kind: "pioneer", serial: 1 },
          ]
        : index < 12
          ? [{ kind: "pioneer", serial: index + 1 }]
          : [],
    equippedBadge: index === 0 ? "owner" : index < 12 ? "pioneer" : null,
    createdAt: new Date(ms("2026-12-31T23:40:00") - index * 31 * 3_600_000).toISOString(),
  };
});

const pageOf = <T>(items: T[], input: unknown, limit = 20) => {
  const { offset = 0, limit: size = limit } = (input ?? {}) as { offset?: number; limit?: number };
  return { items: items.slice(offset, offset + size), total: items.length };
};

const GAMES = ["song", "faker", "cee"] as const;

/** 用户详情：信息很全（三枚徽章、封禁中、一串对局）。 */
export const ADMIN_USER_FULL: AdminUserDetail = {
  ...ADMIN_USERS[1],
  banned: true,
  banReason: "在多个房间重复发布同一条引流链接，警告两次未改",
  banExpires: at("2027-01-30T18:00:00"),
  badges: [
    { kind: "contributor", serial: null },
    { kind: "pioneer", serial: 7 },
  ],
  equippedBadge: "contributor",
  recentGames: Array.from({ length: 8 }, (_, index) => ({
    id: `g-u-${index}`,
    game: GAMES[index % 3],
    roomId: `R${String(48_213 + index * 97)}`,
    roundCount: [12, 3, 1, 25, 8, 6, 2, 40][index],
    startedAt: at(`2026-12-${String(30 - index).padStart(2, "0")}T21:00:00`),
    endedAt: at(`2026-12-${String(30 - index).padStart(2, "0")}T21:47:00`),
    players: [],
  })),
  feedbackCount: 4,
};

/** 用户详情：信息很少（刚注册、没徽章、没对局）。 */
export const ADMIN_USER_SPARSE: AdminUserDetail = {
  ...ADMIN_USERS[56],
  badges: [],
  equippedBadge: null,
  recentGames: [],
  feedbackCount: 0,
};

/** 用户详情：查看自己的账号（站长本人，不能封禁或改角色）。 */
export const ADMIN_USER_SELF: AdminUserDetail = {
  ...ADMIN_USERS[0],
  id: ADMIN_PROFILE.id,
  name: ADMIN_PROFILE.name,
  recentGames: ADMIN_USER_FULL.recentGames.slice(0, 3),
  feedbackCount: 0,
};

/** 用户详情：主理人账号（别人看它时，强制下线与取消管理员禁用）。 */
export const ADMIN_USER_OWNER: AdminUserDetail = {
  ...ADMIN_USERS[0],
  role: "admin",
  badges: [{ kind: "owner", serial: null }],
  equippedBadge: "owner",
  recentGames: ADMIN_USER_FULL.recentGames.slice(0, 2),
  feedbackCount: 0,
};

// ---------- 概览 ----------

const DAYS = Array.from({ length: 30 }, (_, index) => {
  const date = new Date(ms("2026-12-02T12:00:00") + index * 86_400_000);
  return date.toISOString().slice(0, 10);
});

export const ADMIN_OVERVIEW: AdminOverview = {
  users: { total: 12_486, admins: 2, banned: 17, newToday: 38 },
  feedback: { open: 9, processing: 3, resolved: 142, closed: 27 },
  antiCheatOpen: 3,
  live: {
    faker: { rooms: 4, onlinePlayers: 23 },
    song: { rooms: 11, onlinePlayers: 57 },
    cee: { rooms: 2, onlinePlayers: 6 },
  },
  daily: DAYS.map((day, index) => {
    const wave = Math.round(Math.sin(index / 2) * 300);
    return {
      day,
      visitors: 1_800 + wave + index * 41,
      signedInVisitors: 420 + Math.round(wave / 3),
      views: 9_000 + wave * 7 + index * 230,
      newUsers: index === 24 ? 312 : 20 + (index % 9) * 3,
      games: { faker: 30 + (index % 7), song: 120 + index * 3, cee: index % 4 },
      roundPlayers: 2_100 + wave * 2,
    };
  }),
  pages: [
    { path: "/songuessr/room", views: 48_210 },
    { path: "/", views: 30_115 },
    { path: "/songuessr", views: 21_640 },
    { path: "/whoisfaker/room", views: 12_904 },
    { path: "/songuessr/solo", views: 9_377 },
    { path: "/whoisfaker", views: 6_812 },
    { path: "/cee", views: 6_300 },
    { path: "/abouts/changelog", views: 812 },
    { path: "/status", views: 95 },
    { path: "other", views: 41 },
  ],
};

const overviewFor = (input: unknown) => {
  const days = (input as { days?: number } | undefined)?.days ?? 14;
  return { ...ADMIN_OVERVIEW, daily: ADMIN_OVERVIEW.daily.slice(-days) };
};

export const ADMIN_SENTRY = {
  configured: true,
  errors24h: 1_284,
  unresolvedIssues: 23,
  issues: [
    {
      id: "s-1",
      shortId: "WEB-3F2",
      title: "TypeError: Cannot read properties of undefined (reading 'lyrics') in SongLyricPlayer",
      culprit: "SongLyricPlayer",
      level: "error",
      count: 932,
      userCount: 211,
      lastSeen: at("2027-01-01T11:52:00"),
      permalink: "https://sentry.example.com/issues/1/",
      project: "web",
    },
    {
      id: "s-2",
      shortId: "SERVER-1A",
      title: "上游搜索超时",
      culprit: null,
      level: "warning",
      count: 40,
      userCount: 12,
      lastSeen: at("2026-12-31T23:10:00"),
      permalink: null,
      project: "server",
    },
    {
      id: "s-3",
      shortId: "SERVER-9C",
      title: "数据库连接池耗尽",
      culprit: null,
      level: "fatal",
      count: 2,
      userCount: 0,
      lastSeen: at("2026-12-29T03:00:00"),
      permalink: "https://sentry.example.com/issues/3/",
      project: "server",
    },
  ],
  transactions: [
    {
      name: "POST /api/rpc/admin/stats/overview",
      project: "server",
      count: 120,
      p75: 84,
      p95: 412,
    },
    { name: "GET /api/song/search", project: "server", count: 18_402, p75: 230, p95: 1_870 },
    {
      name: "WS /ws/songuessr/room/{roomId}/very/long/transaction/name/that/keeps/going",
      project: "server",
      count: 9,
      p75: null,
      p95: 31_200,
    },
  ],
  warnings: ["网站这边的接口耗时没取到（HTTP 403）"],
  fetchedAt: at("2027-01-01T11:58:00"),
};

export const ADMIN_SENTRY_OFF = {
  configured: false,
  errors24h: null,
  unresolvedIssues: null,
  issues: [],
  transactions: null,
  warnings: [],
  fetchedAt: null,
};

// ---------- 房间 ----------

const player = (
  index: number,
  patch: Partial<AdminRoom["players"][number]> = {}
): AdminRoom["players"][number] => ({
  id: `p-${index}`,
  name: NAMES[index % NAMES.length],
  online: index % 5 !== 3,
  membership: "active",
  host: false,
  bot: false,
  userId: index % 2 ? `u-${index}` : null,
  ...patch,
});

export const ADMIN_ROOMS: AdminRoom[] = [
  {
    game: "song",
    roomId: "R48213",
    name: "周五晚上一起猜 2010 年代番剧 OP，欢迎新人，进来先看公告别直接开麦",
    phase: "playing",
    visibility: "public",
    hasPassword: false,
    hidden: false,
    roundNumber: 17,
    createdAt: at("2026-12-31T21:02:00"),
    lastActiveAt: at("2027-01-01T11:59:00"),
    players: [
      player(0, { host: true, name: LONG_NAME }),
      player(1),
      player(2),
      player(3),
      player(4, { membership: "spectator" }),
      player(5),
      player(6, { bot: true, name: "人机·小八" }),
      player(7),
      player(8, { membership: "kicked" }),
      player(9),
      player(10),
      player(11),
    ],
  },
  {
    game: "faker",
    roomId: "F1029",
    name: "卧底局",
    phase: "description",
    visibility: "private",
    hasPassword: true,
    hidden: true,
    roundNumber: 2,
    createdAt: at("2027-01-01T10:15:00"),
    lastActiveAt: at("2027-01-01T11:40:00"),
    players: [player(12, { host: true }), player(13), player(14), player(15)],
  },
  {
    game: "cee",
    roomId: "C77",
    name: "CEE 增强房",
    phase: "waiting",
    visibility: "public",
    hasPassword: false,
    hidden: false,
    roundNumber: 0,
    createdAt: at("2027-01-01T11:55:00"),
    lastActiveAt: at("2027-01-01T11:55:00"),
    players: [],
  },
];

// ---------- 状态公告 ----------

const LONG_BODY =
  "部分地区访问网易云音乐接口超时，猜歌房间的曲目加载会失败并自动跳过。我们已经切换到备用线路，正在观察成功率；" +
  "如果你在房间里连续遇到跳过，可以先换用 QQ 音乐曲库。".repeat(3);

/** 前三条进行中：一条标题与正文都很长的故障、一条拖过了预计时间的维护、一条还没到时间的维护。 */
export const ADMIN_STATUS_EVENTS: PublicStatusEvent[] = [
  {
    id: 303,
    kind: "maintenance",
    title: "数据库升级",
    body: "升级期间不能登录，开着的房间照常玩。",
    status: "scheduled",
    components: ["backend", "rooms"],
    startedAt: ms("2027-01-03T02:00:00"),
    plannedEndAt: ms("2027-01-03T04:00:00"),
    resolvedAt: null,
    updatedAt: ms("2027-01-01T10:00:00"),
  },
  {
    id: 302,
    kind: "incident",
    title: "网易云音乐接口大面积超时，猜歌房间曲目加载失败并会自动跳过到下一首",
    body: LONG_BODY,
    status: "investigating",
    components: ["netease", "rooms", "search", "dataset", "bangumi"],
    startedAt: ms("2026-12-31T20:00:00"),
    plannedEndAt: null,
    resolvedAt: null,
    updatedAt: ms("2026-12-31T20:00:00"),
  },
  {
    id: 301,
    kind: "maintenance",
    title: "重建搜索索引",
    body: "期间搜索结果可能不全。",
    status: "in_progress",
    components: ["search"],
    startedAt: ms("2026-12-31T08:00:00"),
    plannedEndAt: ms("2026-12-31T10:00:00"),
    resolvedAt: null,
    updatedAt: ms("2026-12-31T08:05:00"),
  },
  ...Array.from({ length: 23 }, (_, index): PublicStatusEvent => {
    const maintenance = index % 3 === 1;
    const startedAt = ms("2026-12-29T22:40:00") - index * 26 * 3_600_000;
    return {
      id: 300 - index,
      kind: maintenance ? "maintenance" : "incident",
      title:
        index === 2
          ? "部分玩家在移动网络下进房后反复掉线重连，聊天与猜测要等很久才显示出来"
          : maintenance
            ? `数据库例行维护（第 ${index} 次）`
            : `搜索结果更新得慢（第 ${index + 1} 次）`,
      body: "影响范围有限，已恢复。",
      status: maintenance ? "done" : "resolved",
      components: index % 4 === 2 ? [] : ["search"],
      startedAt,
      plannedEndAt: maintenance ? startedAt + 2 * 3_600_000 : null,
      resolvedAt: startedAt + (45 + index * 17) * 60_000,
      updatedAt: startedAt,
    };
  }),
];

const statusEventsFor = (input: unknown) => {
  const { kind, active } = (input ?? {}) as { kind?: string; active?: boolean };
  return pageOf(
    ADMIN_STATUS_EVENTS.filter(
      (event) =>
        (!kind || event.kind === kind) && (!active || !["resolved", "done"].includes(event.status))
    ),
    input
  );
};

// ---------- 赛事 ----------

const TOURNAMENT_TITLES = [
  "元旦猜角色大师赛",
  "一个名字起得非常非常长、把所有冠名商都写进去了的年度总决赛暨线下见面会",
  "社团新人杯",
  "周末十六人大乱斗",
  "单人瑞士轮第三季",
  "番剧考古邀请赛",
];

/** 前两个正在打，第三个还没开始，其余都结束了；隔几个有一个不公开的，最早的几个是往届记录。 */
export const ADMIN_TOURNAMENTS: AdminTournament[] = Array.from({ length: 24 }, (_, index) => {
  const startAt = ms("2026-12-31T14:00:00") + (index === 2 ? 9 : index < 2 ? 0 : -index * 6) * DAY;
  const phase = index < 2 ? "running" : index === 2 ? "upcoming" : "finished";
  const chronicle =
    index < 18 ? null : { precision: index === 18 ? ("day" as const) : ("year" as const) };
  return {
    id: `t${index + 1}`,
    title:
      index < TOURNAMENT_TITLES.length
        ? TOURNAMENT_TITLES[index]!
        : `${TOURNAMENT_TITLES[index % TOURNAMENT_TITLES.length]}（第 ${index} 届）`,
    official: index % 5 === 0,
    chronicle,
    visibility: index % 7 === 4 ? "link" : index % 7 === 5 ? "members" : "public",
    registration: index % 3 === 0 ? "open" : index % 3 === 1 ? "invite" : "closed",
    phase,
    players: chronicle ? null : 8 + ((index * 5) % 40),
    champions: phase === "finished" ? [NAMES[(index * 3) % NAMES.length]!] : [],
    owner: index === 9 ? null : ref(index % 5),
    startAt: new Date(startAt).toISOString(),
    endAt: new Date(startAt + 2 * DAY).toISOString(),
    createdAt: new Date(startAt - 8 * DAY).toISOString(),
  };
});
const tournamentDetailOf = (tournament: AdminTournament): AdminTournamentDetail => ({
  ...tournament,
  revision: 7,
  matches: tournament.phase === "upcoming" || tournament.chronicle ? 0 : 14,
  finishedMatches: tournament.chronicle
    ? 0
    : { upcoming: 0, running: 5, finished: 14 }[tournament.phase],
  info: {
    title: tournament.title,
    notice: "每队两人，打完一局休息五分钟。\n奖品赛后一周内寄出。",
    startAt: Date.parse(tournament.startAt),
    endAt: Date.parse(tournament.endAt),
    visibility: tournament.visibility,
    registration: { mode: tournament.registration, until: null, approval: true },
  },
});
const tournamentFor = (input: unknown) => {
  const { tournamentId } = input as { tournamentId: string };
  return tournamentDetailOf(
    ADMIN_TOURNAMENTS.find(({ id }) => id === tournamentId) ?? ADMIN_TOURNAMENTS[0]!
  );
};
const tournamentsFor = (input: unknown) => {
  const {
    query = "",
    finished,
    official,
  } = (input ?? {}) as {
    query?: string;
    finished?: boolean;
    official?: boolean;
  };
  return pageOf(
    ADMIN_TOURNAMENTS.filter(
      (tournament) =>
        (tournament.id === query || tournament.title.includes(query)) &&
        (finished === undefined || (tournament.phase === "finished") === finished) &&
        (official === undefined || tournament.official === official)
    ),
    input
  );
};

// ---------- 反馈 ----------

/** 问题与建议各几条，按类型轮着取。 */
const FEEDBACK_TITLES = {
  bug: ["房间密码输错没有提示", "切到后台再回来就听不到歌了", "头像偶尔显示成一个字"],
  suggestion: ["希望谁是卧底可以自定义词库", "猜歌能不能加日语歌", "想把常用的房间设置存下来"],
};
const FEEDBACK_PAGES = ["/songuessr/room/R48213", null, "/whoisfaker", "/cee/room/C702", "/"];

export const ADMIN_FEEDBACK: AdminFeedback[] = Array.from({ length: 33 }, (_, index) => {
  const kind = index % 3 === 0 ? "bug" : "suggestion";
  const status = (["open", "processing", "resolved", "closed"] as const)[index % 4];
  const createdAt = ms("2027-01-01T09:00:00") - index * 19 * 3_600_000;
  return {
    id: `fb-${index}`,
    kind,
    title:
      index === 0
        ? "手机上结算页的「再来一局」按钮被底部导航挡住了一半，点了好几次都点不到，希望能修一下"
        : FEEDBACK_TITLES[kind][index % 3],
    status,
    createdAt: new Date(createdAt).toISOString(),
    lastReplyAt:
      status === "processing" || status === "resolved"
        ? new Date(createdAt + 5 * 3_600_000).toISOString()
        : null,
    user: index % 5 === 4 ? null : index === 8 ? { ...ref(index), name: LONG_NAME } : ref(index),
    page: FEEDBACK_PAGES[index % FEEDBACK_PAGES.length],
    sentryEventId: index === 0 ? "a1b2c3d4e5f60718293a4b5c6d7e8f90" : null,
  };
});

export const ADMIN_FEEDBACK_DETAIL: AdminFeedbackDetail = {
  ...ADMIN_FEEDBACK[0],
  status: "processing",
  content:
    "机型是一台 6.1 寸的手机，浏览器竖屏。\n\n结算页滚到底部以后，「再来一局」只露出上半截，下半截被系统手势条盖住。横屏没有这个问题。\n\n截图我发在群里了。",
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  replies: [
    {
      id: 1,
      content: "收到，已经复现，下个版本修。",
      assistantName: null,
      createdAt: at("2027-01-01T10:00:00"),
      author: { id: ADMIN_PROFILE.id, name: ADMIN_PROFILE.name, qqNumber: "100001", image: null },
    },
    {
      id: 2,
      content: "修复已经合入，更新后再看看。",
      assistantName: "GPT 6.3 Astra",
      createdAt: at("2027-01-01T11:30:00"),
      author: null,
    },
  ],
};

export const ADMIN_FEEDBACK_ANON: AdminFeedbackDetail = {
  ...ADMIN_FEEDBACK[4],
  content: "每次都要重新弄一遍有点麻烦，其它都挺好玩的。",
  userAgent: null,
  replies: [],
};

/** 第一条是带两次回复的完整详情，其余按列表里的那一条补上正文。 */
const feedbackFor = (input: unknown): AdminFeedbackDetail => {
  const id = (input as { id?: string } | undefined)?.id;
  if (id === ADMIN_FEEDBACK_DETAIL.id) return ADMIN_FEEDBACK_DETAIL;
  return { ...ADMIN_FEEDBACK_ANON, ...ADMIN_FEEDBACK.find((item) => item.id === id) };
};

// ---------- 反作弊复核 ----------

/**
 * 复核记录按服务端的真实规则编：间隔齐（+2）、几乎不搜就猜（+2）、每次搜的都不是要猜的（+2）、
 * 第一次就猜中（+1），满 3 分才会进来，所以可疑度只会是 3 到 5。
 */
const REVIEW_CASES: Array<Pick<AdminAntiCheatReview, "score" | "reasons" | "features">> = [
  {
    score: 5,
    reasons: ["节奏恒定（间隔变异系数 0.013）", "未检索直接猜（7/8 次）", "首次猜测即命中"],
    features: {
      intervals: [1210, 1190, 1220, 1180, 1200, 1210, 1190],
      cv: 0.013,
      noSearchGuesses: 7,
      unmatchedSearches: 0,
      guesses: 8,
      firstGuessCorrect: true,
    },
  },
  {
    score: 4,
    reasons: ["节奏恒定（间隔变异系数 0.041）", "检索全部落空（候选里没有本次角色 5 次）"],
    features: {
      intervals: [2400, 2500, 2300, 2540],
      cv: 0.041,
      noSearchGuesses: 0,
      unmatchedSearches: 5,
      guesses: 5,
      firstGuessCorrect: false,
    },
  },
  {
    score: 3,
    reasons: ["未检索直接猜（3/3 次）", "首次猜测即命中"],
    features: {
      intervals: [3400, 25_100],
      cv: null,
      noSearchGuesses: 3,
      unmatchedSearches: 0,
      guesses: 3,
      firstGuessCorrect: true,
    },
  },
];

export const ADMIN_REVIEWS: AdminAntiCheatReview[] = Array.from({ length: 27 }, (_, index) => ({
  id: `ac-${index}`,
  roomId: `C${700 + index}`,
  roundNumber: (index % 12) + 1,
  playerName: index === 1 ? LONG_NAME : NAMES[(index * 3) % NAMES.length],
  player: index % 4 === 2 ? null : ref(index),
  clientType: (["desktop", "mobile", "web"] as const)[index % 3],
  ...REVIEW_CASES[index % REVIEW_CASES.length],
  // 待复核的条数与概览里写的对得上。
  status: index < 3 ? "open" : index % 5 ? "cleared" : "actioned",
  createdAt: new Date(ms("2027-01-01T11:00:00") - index * 7 * 3_600_000).toISOString(),
}));

const ADMIN_REVIEW_HISTORY = {
  windowDays: 30,
  rounds: 14,
  avgGuesses: 3.21,
  firstGuessHits: 9,
  avgCv: 0.084,
  maxScore: 5,
};

// ---------- 对局 ----------

export const ADMIN_GAMES = Array.from({ length: 47 }, (_, index) => ({
  id: `g-${index}`,
  game: GAMES[index % 3],
  roomId: index === 0 ? "R48213-周五番剧OP专场" : `R${48_000 + index * 13}`,
  roundCount: [17, 1, 6, 40, 3][index % 5],
  startedAt: new Date(ms("2027-01-01T10:00:00") - index * 11 * 3_600_000).toISOString(),
  endedAt: new Date(
    ms("2027-01-01T10:00:00") -
      index * 11 * 3_600_000 +
      (index % 5 === 3 ? 7_380_000 : 42_000 + index * 9_000)
  ).toISOString(),
  players: Array.from({ length: index === 0 ? 12 : (index % 6) + 1 }, (_, slot) => ({
    playerId: `p-${slot}`,
    userId: slot % 2 ? `u-${slot}` : null,
    name: NAMES[(index + slot) % NAMES.length],
    score: (12 - slot) * 37,
  })),
}));

/** 列表与用户详情里的一局各给对应游戏的详情，编号与房号跟着列表走。 */
const gameRecordFor = (input: unknown) => {
  const id = (input as { id?: string } | undefined)?.id;
  const listed = [...ADMIN_GAMES, ...ADMIN_USER_FULL.recentGames].find((item) => item.id === id);
  const record = ADMIN_GAME_RECORDS[listed?.game ?? "song"];
  return listed ? { ...record, id: listed.id, roomId: listed.roomId } : record;
};

// ---------- 操作记录 ----------

type AuditSeed = [action: string, targetId: string, detail: Record<string, unknown> | null];

const BAN_REASON = "连续三天在大厅刷广告，警告过两次还在发，换了昵称继续发";

/** 每种操作的真实形状，外加两条早先的：缺字段的，与现在已经没有的操作。 */
const AUDIT_SEEDS: AuditSeed[] = [
  ["runtimeSetting.update", "enableFakerEntry", { value: "false" }],
  ["user.ban", "u-3", { reason: BAN_REASON, expiresAt: "+168", name: LONG_NAME }],
  [
    "room.close",
    "song:4821",
    {
      name: "周五晚上一起猜 2010 年代番剧 OP，欢迎新人，不要剧透",
      phase: "playing",
      players: NAMES.slice(0, 12),
    },
  ],
  ["feedback.reply", "fb-1", { length: 18 }],
  ["feedback.setStatus", "fb-1", { from: "processing", to: "resolved" }],
  [
    "statusEvent.create",
    "incident",
    {
      title: ADMIN_STATUS_EVENTS[1].title,
      components: ["netease", "rooms"],
      startedAt: at("2026-12-31T20:00:00"),
      plannedEndAt: null,
    },
  ],
  [
    "statusEvent.update",
    "300",
    { from: "monitoring", to: "resolved", title: ADMIN_STATUS_EVENTS[3].title },
  ],
  ["antiCheat.setStatus", "rev-1", { to: "cleared" }],
  ["tournament.create", "t1", { title: TOURNAMENT_TITLES[0], official: true, owner: "一位主办方" }],
  [
    "tournament.update",
    "t2",
    { title: TOURNAMENT_TITLES[1], changes: ["notice", "startAt", "endAt"], official: false },
  ],
  ["tournament.remove", "t3", { title: "测试赛", phase: "upcoming", players: 0, owner: "Q" }],
  ["room.kick", "faker:1029", { playerId: "p-7", name: "路人甲", userId: "u-3" }],
  ["user.grantBadge", "u-8", { badge: "contributor", name: "Q" }],
  ["user.setRole", "u-6", { from: "user", to: "admin", name: "今天也要早睡" }],
  ["runtimeSetting.update", "clientMinDesktopVersion", { value: "0.1.2" }],
  ["user.ban", "u-10", { reason: "辱骂其他玩家", expiresAt: null, name: "月见" }],
  ["user.unban", "u-4", { name: "Kotone_Fujita" }],
  ["user.revokeSessions", "u-7", { name: "番剧考古学家" }],
  ["user.revokeBadge", "u-8", { badge: "contributor", name: "Q" }],
  ["statusEvent.update", "299", { from: "done", to: "done", title: "数据库例行维护" }],
  ["statusEvent.delete", "298", { title: "测试一下", kind: "incident" }],
  ["runtimeSetting.update", "clientMinMobileVersion", { value: "" }],
  ["user.ban", "u-21", { reason: "刷屏" }],
  ["legacy.unknownAction", "misc-1", { note: "旧版本写入的动作名" }],
];

export const ADMIN_AUDIT = Array.from({ length: 95 }, (_, index) => {
  const [action, targetId, detail] = AUDIT_SEEDS[index % AUDIT_SEEDS.length];
  const createdAt = ms("2027-01-01T11:30:00") - index * 157 * 60_000;
  // 期限写成「+小时数」，按这一条的时刻换算。
  const expiresAt = detail?.expiresAt;
  return {
    id: 5_000 - index,
    actor:
      index % 21 === 20
        ? null
        : index % 5 === 1
          ? { ...ref(5), name: LONG_NAME }
          : { ...ref(index % 2 ? 0 : 5), name: index % 2 ? "小布丁" : ADMIN_PROFILE.name },
    action,
    targetType: action.split(".")[0],
    targetId,
    detail:
      typeof expiresAt === "string"
        ? {
            ...detail,
            expiresAt: new Date(createdAt + Number(expiresAt) * 3_600_000).toISOString(),
          }
        : detail,
    createdAt: new Date(createdAt).toISOString(),
  };
});

const auditFor = (input: unknown) => {
  const action = (input as { action?: string } | undefined)?.action;
  return pageOf(
    action ? ADMIN_AUDIT.filter((entry) => entry.action === action) : ADMIN_AUDIT,
    input,
    30
  );
};

// ---------- 功能开关 ----------

/** 一项功能开关；名字与说明取共享的那一份，和服务端下发的一致。 */
export const runtimeSetting = (
  key: AdminRuntimeSetting["key"],
  patch: Partial<AdminRuntimeSetting> = {}
): AdminRuntimeSetting => ({
  key,
  ...RUNTIME_SETTING_COPY[key],
  envVar: null,
  kind: "boolean",
  defaultValue: "true",
  storedValue: null,
  effectiveValue: "true",
  updatedAt: null,
  updatedBy: null,
  ...patch,
});

/** 各种状态都有：没动过、改成了别的、改过又改回来、存的值读不懂；改动的人名字顶满 24 个字。 */
const ADMIN_SETTINGS: AdminRuntimeSetting[] = [
  runtimeSetting("clientMinDesktopVersion", {
    kind: "version",
    defaultValue: "0.1.0",
    storedValue: "0.1.2",
    effectiveValue: "0.1.2",
    updatedAt: at("2026-12-28T22:10:00"),
    updatedBy: LONG_NAME,
  }),
  runtimeSetting("clientMinMobileVersion", {
    kind: "version",
    defaultValue: "",
    storedValue: "abc",
    effectiveValue: "",
    updatedAt: at("2026-11-02T08:00:00"),
  }),
  runtimeSetting("enableGeneralUnblock"),
  runtimeSetting("enableAnonymousQqSearch"),
  runtimeSetting("enableFakerEntry", {
    storedValue: "false",
    effectiveValue: "false",
    updatedAt: at("2027-01-01T09:30:00"),
    updatedBy: LONG_NAME,
  }),
  runtimeSetting("enableSongSoloEntry"),
  runtimeSetting("enableSongMultiplayerEntry", {
    storedValue: "true",
    updatedAt: at("2026-12-31T22:10:00"),
    updatedBy: ADMIN_PROFILE.name,
  }),
  runtimeSetting("enableCeeMultiplayerEntry"),
  runtimeSetting("enableCeeRankedEntry"),
  runtimeSetting("enableCeeTournamentEntry"),
  runtimeSetting("enableTestRooms", { defaultValue: "false", effectiveValue: "false" }),
];

// ---------- 接口桩 ----------

/** 有数据时的全部后台接口；故事按需覆盖其中几项（如改成 "pending"、"error" 或空列表）。 */
const ADMIN_ROUTES: Record<string, StubReply> = {
  "admin/stats/overview": overviewFor,
  "admin/stats/sentry": ADMIN_SENTRY,
  "admin/antiCheat/list": (input: unknown) => {
    const status = (input as { status?: string } | undefined)?.status;
    return pageOf(
      status ? ADMIN_REVIEWS.filter((item) => item.status === status) : ADMIN_REVIEWS,
      input
    );
  },
  "admin/antiCheat/history": ADMIN_REVIEW_HISTORY,
  "admin/antiCheat/setStatus": null,
  "admin/rooms/list": ADMIN_ROOMS,
  "admin/rooms/close": null,
  "admin/rooms/kick": null,
  "admin/statusEvents/list": statusEventsFor,
  "admin/statusEvents/create": ADMIN_STATUS_EVENTS[1],
  "admin/statusEvents/update": ADMIN_STATUS_EVENTS[1],
  "admin/statusEvents/remove": { ok: true },
  "admin/users/list": (input: unknown) => {
    const {
      query = "",
      role,
      banned,
    } = (input ?? {}) as {
      query?: string;
      role?: string;
      banned?: boolean;
    };
    return pageOf(
      ADMIN_USERS.filter(
        (user) =>
          (!role || user.role === role) &&
          (banned === undefined || user.banned === banned) &&
          (user.qqNumber.startsWith(query) || user.name.includes(query))
      ),
      input
    );
  },
  "admin/users/revokeSessions": { ok: true },
  "admin/users/setRole": null,
  "admin/users/grantBadge": { ok: true },
  "admin/users/revokeBadge": { ok: true },
  "admin/users/ban": null,
  "admin/users/unban": null,
  "admin/users/get": (input: unknown) => {
    const id = (input as { userId?: string } | undefined)?.userId;
    if (id === ADMIN_USER_FULL.id) return ADMIN_USER_FULL;
    if (id === ADMIN_USER_SELF.id) return ADMIN_USER_SELF;
    if (id === ADMIN_USER_OWNER.id) return ADMIN_USER_OWNER;
    return { ...ADMIN_USER_SPARSE, ...ADMIN_USERS.find((user) => user.id === id) };
  },
  "admin/feedback/list": (input: unknown) => {
    const { status, kind, userId } = (input ?? {}) as {
      status?: string;
      kind?: string;
      userId?: string;
    };
    return pageOf(
      ADMIN_FEEDBACK.filter(
        (item) =>
          (!status || item.status === status) &&
          (!kind || item.kind === kind) &&
          (!userId || item.user?.id === userId)
      ),
      input
    );
  },
  "admin/feedback/get": feedbackFor,
  "admin/feedback/reply": (input: unknown) => {
    const detail = feedbackFor(input);
    const createdAt = at("2027-01-01T12:00:00");
    return {
      ...detail,
      status: detail.status === "open" ? "processing" : detail.status,
      lastReplyAt: createdAt,
      replies: [
        ...detail.replies,
        {
          id: 99,
          content: (input as { content: string }).content,
          assistantName: null,
          createdAt,
          author: { ...ref(0), id: ADMIN_PROFILE.id, name: ADMIN_PROFILE.name },
        },
      ],
    };
  },
  "admin/feedback/setStatus": (input: unknown) => {
    const { id, status } = input as { id: string; status: string };
    return { ...ADMIN_FEEDBACK.find((item) => item.id === id), status };
  },
  "admin/games/list": (input: unknown) => {
    const room = (input as { roomId?: string } | undefined)?.roomId;
    return pageOf(room ? ADMIN_GAMES.filter((item) => item.roomId === room) : ADMIN_GAMES, input);
  },
  "admin/games/get": gameRecordFor,
  "admin/tournaments/list": tournamentsFor,
  "admin/tournaments/get": tournamentFor,
  "admin/tournaments/create": (input: unknown) => {
    const { info, official } = input as Pick<AdminTournamentDetail, "info" | "official">;
    const created = tournamentDetailOf({ ...ADMIN_TOURNAMENTS[2]!, title: info.title, official });
    return { ...created, info, players: 0, createdAt: at("2027-01-01T12:00:00") };
  },
  "admin/tournaments/update": tournamentFor,
  "admin/tournaments/remove": { ok: true },
  "admin/audit/list": auditFor,
  "admin/settings/list": { items: ADMIN_SETTINGS },
  "admin/settings/set": (input: unknown) => {
    const { key, value } = input as { key: string; value: string };
    return {
      items: ADMIN_SETTINGS.map((item) =>
        item.key === key
          ? {
              ...item,
              storedValue: value,
              effectiveValue: value,
              updatedAt: at("2027-01-01T12:00:00"),
              updatedBy: ADMIN_PROFILE.name,
            }
          : item
      ),
    };
  },
  "admin/bangumiMirror/status": "pending",
};

/** 以管理员身份登录并桩住后台接口；`overrides` 覆盖个别接口。返回还原函数。 */
export function installAdmin(overrides: Record<string, StubReply> = {}): () => void {
  const restoreAccount = presetAccount({ status: "signedIn", profile: ADMIN_PROFILE });
  const restoreApi = stubApi({ ...ADMIN_ROUTES, ...overrides });
  return () => {
    restoreApi();
    restoreAccount();
  };
}

/** 面板放进与后台页同宽同内边距的容器里截图。 */
export const adminPanelFrame: Decorator = (Story) =>
  createElement(
    "div",
    { className: "mx-auto w-full max-w-6xl px-6 pb-10 pt-6 md:px-10" },
    createElement(Story)
  );
