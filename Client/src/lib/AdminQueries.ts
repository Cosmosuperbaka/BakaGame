import type { InferContractRouterInputs } from "@orpc/contract";
import type { ApiContract, FeedbackStatus, RecordedGameKind } from "@bakagame/shared";
import { api } from "@/lib/Api";
import { clearQueries, ensureQuery, type Query } from "@/lib/QueryCache";
import { useAccountStore } from "@/stores/UseAccountStore";

/**
 * 管理后台的全部读取：键与取数函数只在这里定义，面板与预取用同一份，键才对得上。
 * 写操作与它们影响的键见 `lib/AdminWrites`。首屏包会引用本文件，不要从这里引入任何组件。
 */

export type AdminInput = InferContractRouterInputs<ApiContract>["admin"];

const STALE_MS = 30_000;

/** 各列表的每页条数与默认筛选：首屏预取的就是这一页，面板的初始状态也从这里取。 */
export const ADMIN_PAGE_SIZE = 20;
export const AUDIT_PAGE_SIZE = 30;
export const OVERVIEW_DAYS = 14;
export const QUEUE_STATUS = "open" satisfies FeedbackStatus;

/** 键的前缀。写操作之后按它失效，所以同一类读取要共用一个前缀。 */
export const adminKeys = {
  overview: "overview",
  sentry: "sentry",
  rooms: "rooms",
  users: "users/list",
  user: "users/detail",
  feedbackList: "feedback/list",
  feedback: "feedback/detail",
  antiCheatList: "antiCheat/list",
  antiCheatHistory: "antiCheat/history",
  games: "games/list",
  game: "games/detail",
  tournaments: "tournaments/list",
  tournament: "tournaments/detail",
  statusEvents: "statusEvents",
  settings: "settings",
  bangumiMirror: "bangumiMirror",
  audit: "audit",
} as const;

/** 键与参数的书写顺序无关：同样的筛选换个顺序写不该变成两条缓存。 */
const inputKey = (input: object): string =>
  JSON.stringify(Object.entries(input).sort(([a], [b]) => (a < b ? -1 : 1)));

/** 按参数分别缓存的读取。 */
const byInput =
  <I extends object, T>(name: string, fetch: (input: I) => Promise<T>) =>
  (input: I): Query<T> => ({
    key: `${name}/${inputKey(input)}`,
    fetch: () => fetch(input),
    staleMs: STALE_MS,
  });

/** 按 ID 读单条详情。 */
const byId =
  <T>(name: string, fetch: (id: string) => Promise<T>, staleMs = STALE_MS) =>
  (id: string): Query<T> => ({ key: `${name}/${id}`, fetch: () => fetch(id), staleMs });

/** 没有参数的读取。 */
const single =
  <T>(key: string, fetch: () => Promise<T>, staleMs = STALE_MS) =>
  (): Query<T> => ({ key, fetch, staleMs });

export const adminQueries = {
  overview: (days = OVERVIEW_DAYS) => ({
    key: `${adminKeys.overview}/${days}`,
    fetch: () => api.admin.stats.overview({ days }),
    staleMs: STALE_MS,
  }),
  // 服务端自己缓存一分钟，问得再勤也是同一份。
  sentry: single(adminKeys.sentry, () => api.admin.stats.sentry(), 60_000),
  // 房间随时在变，隔一会儿切回来就该换新。
  rooms: (game: RecordedGameKind | "" = "") => ({
    key: `${adminKeys.rooms}/${game}`,
    fetch: () => api.admin.rooms.list(game ? { game } : {}),
    staleMs: 10_000,
  }),
  users: byInput(adminKeys.users, (input: AdminInput["users"]["list"]) =>
    api.admin.users.list(input)
  ),
  user: byId(adminKeys.user, (userId) => api.admin.users.get({ userId })),
  feedbackList: byInput(adminKeys.feedbackList, (input: AdminInput["feedback"]["list"]) =>
    api.admin.feedback.list(input)
  ),
  feedback: byId(adminKeys.feedback, (id) => api.admin.feedback.get({ id })),
  antiCheatList: byInput(adminKeys.antiCheatList, (input: AdminInput["antiCheat"]["list"]) =>
    api.admin.antiCheat.list(input)
  ),
  antiCheatHistory: byId(adminKeys.antiCheatHistory, (id) => api.admin.antiCheat.history({ id })),
  games: byInput(adminKeys.games, (input: AdminInput["games"]["list"]) =>
    api.admin.games.list(input)
  ),
  // 打完的对局不会再变。
  game: byId(adminKeys.game, (id) => api.admin.games.get({ id }), Infinity),
  tournaments: byInput(adminKeys.tournaments, (input: AdminInput["tournaments"]["list"]) =>
    api.admin.tournaments.list(input)
  ),
  // 保存时要带上读到的版本，每次打开都先核对一遍有没有更新的。
  tournament: byId(
    adminKeys.tournament,
    (tournamentId) => api.admin.tournaments.get({ tournamentId }),
    0
  ),
  statusEvents: byInput(adminKeys.statusEvents, (input: AdminInput["statusEvents"]["list"]) =>
    api.admin.statusEvents.list(input)
  ),
  settings: single(adminKeys.settings, async () => (await api.admin.settings.list()).items),
  bangumiMirror: single(adminKeys.bangumiMirror, () => api.admin.bangumiMirror.status()),
  audit: byInput(adminKeys.audit, (input: AdminInput["audit"]["list"]) =>
    api.admin.audit.list(input)
  ),
};

const firstPage = { limit: ADMIN_PAGE_SIZE, offset: 0 };

/** 每个标签一打开就要的那一份数据，预取按它来；报错监控那条最慢，不在此列。 */
const FIRST_SCREEN = {
  overview: () => adminQueries.overview(),
  rooms: () => adminQueries.rooms(),
  games: () => adminQueries.games(firstPage),
  tournaments: () => adminQueries.tournaments(firstPage),
  users: () => adminQueries.users(firstPage),
  feedback: () => adminQueries.feedbackList({ ...firstPage, status: QUEUE_STATUS }),
  anticheat: () => adminQueries.antiCheatList({ ...firstPage, status: QUEUE_STATUS }),
  statusEvents: () => adminQueries.statusEvents(firstPage),
  runtime: () => adminQueries.settings(),
  bangumi: () => adminQueries.bangumiMirror(),
  audit: () => adminQueries.audit({ limit: AUDIT_PAGE_SIZE, offset: 0 }),
} satisfies Record<string, () => Query<unknown>>;

/** 后台标签，即 `?tab=` 的取值。 */
export type AdminTab = keyof typeof FIRST_SCREEN;

export const ADMIN_TABS = Object.keys(FIRST_SCREEN) as AdminTab[];

/** 登录的是管理员时给出账号 ID，不是则为 null；首屏还没问出是谁时为 undefined。 */
const currentAdmin = (): string | null | undefined => {
  const { status, profile } = useAccountStore.getState();
  if (status === "loading") return undefined;
  return status === "signedIn" && profile?.role === "admin" ? profile.id : null;
};

let owner = currentAdmin();

// 换人、退出登录或被取消管理员时，上一个人的数据与在途结果都不能留。
// 从「还不知道是谁」到「就是管理员」不算换人：冷启动提前取的那份概览正是给他的。
useAccountStore.subscribe(() => {
  const next = currentAdmin();
  if (next === owner) return;
  const revealed = owner === undefined && typeof next === "string";
  owner = next;
  if (!revealed) clearQueries();
});

/**
 * 提前取某个标签的首屏。只在已知是管理员时发；失败不留痕，真正打开时照常请求。
 * 返回的 Promise 在这次请求落定（或根本不用取）时兑现，从不拒绝。
 */
export const prefetchAdminTab = (tab: AdminTab): Promise<void> =>
  currentAdmin() ? ensureQuery<unknown>(FIRST_SCREEN[tab]()) : Promise.resolve();

/**
 * 直接打开后台时，会话查询与概览同时发出，不等前者回来：那时还不知道是谁，服务端会按身份拒绝，
 * 401 / 403 与没发过一样。已知不是管理员就不发。
 */
export const prefetchAdminColdStart = (): void => {
  void useAccountStore.getState().load();
  if (currentAdmin() !== null) void ensureQuery(adminQueries.overview());
};
