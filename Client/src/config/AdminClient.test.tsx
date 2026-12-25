import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferred } from "@/test/Deferred";
import { STORY_PROFILE } from "@/stories/fixtures/Account";
import { resetAccountStoreForTest, useAccountStore } from "@/stores/UseAccountStore";
import { adminRoute, prefetchAdminPage } from "./AdminClient";

const { api, chunk } = vi.hoisted(() => ({
  api: {
    account: { me: vi.fn() },
    feedback: { listMine: vi.fn() },
    admin: { stats: { overview: vi.fn() } },
  },
  chunk: { requested: vi.fn(), arrived: null as Promise<void> | null },
}));
vi.mock("@/lib/Api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/Api")>()),
  api,
}));
vi.mock("@/pages/AdminPage", async () => {
  chunk.requested();
  await chunk.arrived;
  return { default: () => null };
});

const signedIn = (role: "admin" | "user") =>
  useAccountStore.setState({ status: "signedIn", profile: { ...STORY_PROFILE, role } });

beforeEach(() => {
  api.account.me.mockResolvedValue({ ...STORY_PROFILE, role: "admin" });
  api.feedback.listMine.mockResolvedValue({ unread: 0 });
  api.admin.stats.overview.mockResolvedValue({});
  return () => {
    vi.resetAllMocks();
    resetAccountStoreForTest();
  };
});

describe("打开后台", () => {
  it("直接打开：分块还没到，会话查询与概览已经在路上", async () => {
    const arrived = deferred();
    chunk.arrived = arrived.promise;
    const lazy = adminRoute.lazy as () => Promise<{ Component?: unknown }>;
    const page = lazy();
    expect(api.account.me).toHaveBeenCalledTimes(1);
    expect(api.admin.stats.overview).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(chunk.requested).toHaveBeenCalled());

    arrived.resolve();
    expect((await page).Component).toBeTypeOf("function");
    // 页面挂上之后照常问一次会话，拿到的是已经在路上的那次。
    await useAccountStore.getState().load();
    expect(api.account.me).toHaveBeenCalledTimes(1);
  });

  it("从入口悬停：管理员取一次概览，反复移上去也只有一次", async () => {
    signedIn("admin");
    prefetchAdminPage();
    prefetchAdminPage();
    await vi.waitFor(() => expect(api.admin.stats.overview).toHaveBeenCalledTimes(1));
    expect(api.account.me).not.toHaveBeenCalled();
  });

  it("不是管理员时悬停不碰后台接口", () => {
    signedIn("user");
    prefetchAdminPage();
    expect(api.admin.stats.overview).not.toHaveBeenCalled();
  });
});
