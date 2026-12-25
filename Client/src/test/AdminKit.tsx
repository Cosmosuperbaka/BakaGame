import type { ReactElement } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, vi } from "vitest";
import type {
  AccountProfile,
  AdminAntiCheatReview,
  AdminOverview,
  AdminUser,
} from "@bakagame/shared";
import { resetAccountStoreForTest, useAccountStore } from "@/stores/UseAccountStore";
import { AddressBar } from "@/test/AddressBar";

/**
 * 管理后台各测试文件共用的支架：接口桩、已登录的管理员与空闲回调的开关。
 *
 * 用例文件要**最先**导入它：接口模块在这里被换成桩，先于它载入的面板拿到的还是真接口。
 * 每个用例前都会登录管理员、给全部读取接口一份缺省结果；用例只覆盖自己关心的那几个。
 * 只有一个面板用得到的假数据写在那个面板的测试里。
 */
const admin = vi.hoisted(() => ({
  stats: { overview: vi.fn(), sentry: vi.fn() },
  rooms: { list: vi.fn(), close: vi.fn(), kick: vi.fn() },
  users: {
    list: vi.fn(),
    get: vi.fn(),
    ban: vi.fn(),
    unban: vi.fn(),
    setRole: vi.fn(),
    revokeSessions: vi.fn(),
    grantBadge: vi.fn(),
    revokeBadge: vi.fn(),
  },
  feedback: { list: vi.fn(), get: vi.fn(), reply: vi.fn(), setStatus: vi.fn() },
  antiCheat: { list: vi.fn(), history: vi.fn(), setStatus: vi.fn() },
  games: { list: vi.fn(), get: vi.fn() },
  tournaments: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
  statusEvents: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
  audit: { list: vi.fn() },
  settings: { list: vi.fn(), set: vi.fn() },
  bangumiMirror: { status: vi.fn() },
}));

vi.mock("@/lib/Api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/Api")>()),
  api: { admin },
}));

export { admin };

export const profile = (role: AccountProfile["role"], id = "u-admin"): AccountProfile => ({
  id,
  name: "管理员",
  qqNumber: "90001",
  image: null,
  showQq: false,
  role,
  createdAt: "2026-10-01T00:00:00.000Z",
  badges: [],
  equippedBadge: null,
  nameChangedAt: null,
});

export const signIn = (role: AccountProfile["role"], id?: string) =>
  useAccountStore.setState({ status: "signedIn", profile: profile(role, id) });

export const overview: AdminOverview = {
  users: { total: 12, admins: 1, banned: 2, newToday: 3 },
  feedback: { open: 4, processing: 1, resolved: 0, closed: 0 },
  antiCheatOpen: 6,
  live: {
    faker: { rooms: 1, onlinePlayers: 5 },
    song: { rooms: 2, onlinePlayers: 3 },
    cee: { rooms: 0, onlinePlayers: 0 },
  },
  daily: [
    {
      day: "2026-10-13",
      visitors: 40,
      signedInVisitors: 6,
      views: 90,
      newUsers: 3,
      games: { faker: 2, song: 5, cee: 1 },
      roundPlayers: 30,
    },
  ],
  pages: [{ path: "/songuessr", views: 50 }],
};

/** 用户列表里的 Alice；详情另加最近对局与反馈条数。 */
export const alice: AdminUser = {
  id: "u-1",
  name: "Alice",
  qqNumber: "10001",
  image: null,
  role: "user",
  banned: false,
  banReason: null,
  banExpires: null,
  showQq: false,
  badges: [{ kind: "pioneer", serial: 42 }],
  equippedBadge: "pioneer",
  createdAt: "2026-10-02T00:00:00.000Z",
};

/** 复核队列里等着处理的一条。 */
export const review: AdminAntiCheatReview = {
  id: "rev-1",
  roomId: "ABCD",
  roundNumber: 3,
  playerName: "Bob",
  player: { id: "u-1", name: "Alice", qqNumber: "10001", image: null },
  clientType: "mobile",
  score: 4,
  reasons: ["节奏恒定（间隔变异系数 0.010）", "未检索直接猜（4/4 次）"],
  features: {
    intervals: [800, 790, 810],
    cv: 0.01,
    noSearchGuesses: 4,
    unmatchedSearches: 0,
    guesses: 4,
    firstGuessCorrect: false,
  },
  status: "open",
  createdAt: "2026-10-18T10:05:00.000Z",
};

/** 单独渲染一个面板，返回操作它的用户；`url` 用来模拟从别处带着筛选跳过来。 */
export const renderPanel = (panel: ReactElement, url = "/admin") => {
  render(
    <MemoryRouter initialEntries={[url]}>
      {panel}
      <AddressBar />
    </MemoryRouter>
  );
  return userEvent.setup();
};

/** 点开列表里的一行，返回弹出的详情。 */
export const openDetail = async (
  events: ReturnType<typeof userEvent.setup>,
  row: string | RegExp
) => {
  await events.click(await screen.findByRole("button", { name: row }));
  return screen.findByRole("dialog");
};

const idleTasks: Array<() => void> = [];

/** 放行一次「浏览器空闲」：缺省不会有空闲，空闲时才做的预取因此不会混进别的用例。 */
export const runIdle = () =>
  act(async () => {
    for (const task of idleTasks.splice(0)) task();
  });

beforeEach(() => {
  vi.stubGlobal("requestIdleCallback", (task: () => void) => idleTasks.push(task));
  const nothing = { items: [], total: 0 };
  admin.stats.overview.mockResolvedValue(overview);
  admin.stats.sentry.mockResolvedValue({
    configured: false,
    errors24h: null,
    unresolvedIssues: null,
    issues: [],
    transactions: null,
    warnings: [],
    fetchedAt: null,
  });
  admin.rooms.list.mockResolvedValue([]);
  admin.users.list.mockResolvedValue({ items: [alice], total: 1 });
  admin.users.get.mockResolvedValue({ ...alice, recentGames: [], feedbackCount: 0 });
  admin.feedback.list.mockResolvedValue(nothing);
  admin.antiCheat.list.mockResolvedValue(nothing);
  admin.games.list.mockResolvedValue(nothing);
  admin.tournaments.list.mockResolvedValue(nothing);
  admin.statusEvents.list.mockResolvedValue(nothing);
  admin.audit.list.mockResolvedValue(nothing);
  admin.settings.list.mockResolvedValue({ items: [] });
  signIn("admin");
});

afterEach(() => {
  vi.useRealTimers();
  // 只清调用记录会留下上一个用例写进去的实现，后面依赖缺省结果的用例会被悄悄污染。
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  idleTasks.length = 0;
  resetAccountStoreForTest();
});
