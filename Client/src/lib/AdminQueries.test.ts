import { admin, profile, signIn } from "@/test/AdminKit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferred } from "@/test/Deferred";
import { useAccountStore } from "@/stores/UseAccountStore";
import { ADMIN_TABS, adminQueries, prefetchAdminColdStart, prefetchAdminTab } from "./AdminQueries";
import { ensureQuery, readQuery } from "./QueryCache";

const overviewKey = adminQueries.overview().key;
const cached = () => readQuery(overviewKey).data;

describe("键", () => {
  it("同样的筛选不论书写顺序都是同一个键，内容不同则不是", () => {
    const { users } = adminQueries;
    expect(users({ limit: 20, offset: 0, role: "admin" }).key).toBe(
      users({ role: "admin", offset: 0, limit: 20 }).key
    );
    expect(users({ limit: 20, offset: 0, role: "admin" }).key).not.toBe(
      users({ limit: 20, offset: 20, role: "admin" }).key
    );
    expect(users({ limit: 20, offset: 0, banned: true }).key).not.toBe(
      users({ limit: 20, offset: 0, banned: false }).key
    );
  });
});

describe("换账号", () => {
  beforeEach(() => {
    useAccountStore.setState({ status: "loading", profile: null });
  });

  it("从还不知道是谁到确认是管理员：提前取好的留着", async () => {
    await ensureQuery(adminQueries.overview());
    signIn("admin");
    expect(cached()).not.toBeNull();
    // 同一个人改了昵称不算换人。
    useAccountStore.getState().setProfile({ ...profile("admin"), name: "新名字" });
    expect(cached()).not.toBeNull();
  });

  it.each([
    ["换成另一位管理员", () => signIn("admin", "u-admin-2")],
    ["退出登录", () => useAccountStore.setState({ status: "guest", profile: null })],
    ["被取消管理员", () => signIn("user")],
  ])("%s：已有的清空，在途的回来也不算数", async (_name, change) => {
    signIn("admin");
    await ensureQuery(adminQueries.overview());
    const late = deferred<[]>();
    admin.rooms.list.mockReturnValue(late.promise);
    const request = ensureQuery(adminQueries.rooms());

    change();
    expect(cached()).toBeNull();
    late.resolve([]);
    await request;
    expect(readQuery(adminQueries.rooms().key).data).toBeNull();
  });

  it("发现不是管理员：冷启动提前发的那次作废", async () => {
    const late = deferred<object>();
    admin.stats.overview.mockReturnValue(late.promise);
    const request = ensureQuery(adminQueries.overview());
    signIn("user");
    late.resolve({});
    await request;
    expect(cached()).toBeNull();
  });
});

describe("预取的门槛", () => {
  it.each([
    ["还不知道是谁", () => useAccountStore.setState({ status: "loading", profile: null })],
    ["没登录", () => useAccountStore.setState({ status: "guest", profile: null })],
    ["不是管理员", () => signIn("user")],
    ["账号系统没启用", () => useAccountStore.setState({ status: "unavailable", profile: null })],
  ])("%s时一个请求都不发", async (_name, prepare) => {
    prepare();
    await Promise.all(ADMIN_TABS.map(prefetchAdminTab));
    for (const { list } of [admin.rooms, admin.users, admin.feedback, admin.games, admin.audit])
      expect(list).not.toHaveBeenCalled();
    expect(admin.stats.overview).not.toHaveBeenCalled();
  });

  it("失败时不拒绝、不留错误", async () => {
    admin.audit.list.mockRejectedValue(new Error("断网"));
    await expect(prefetchAdminTab("audit")).resolves.toBeUndefined();
    expect(readQuery(adminQueries.audit({ limit: 30, offset: 0 }).key)).toMatchObject({
      data: null,
      error: null,
    });
  });
});

describe("直接打开后台", () => {
  const load = vi.fn<() => Promise<void>>();
  beforeEach(() => {
    const original = useAccountStore.getState().load;
    load.mockResolvedValue();
    useAccountStore.setState({ load });
    return () => useAccountStore.setState({ load: original });
  });

  it("还不知道是谁：会话查询与概览同时发出", () => {
    useAccountStore.setState({ status: "loading", profile: null });
    prefetchAdminColdStart();
    expect(load).toHaveBeenCalledTimes(1);
    expect(admin.stats.overview).toHaveBeenCalledTimes(1);
  });

  it("已知不是管理员：只问会话，不碰后台接口", () => {
    signIn("user");
    prefetchAdminColdStart();
    expect(admin.stats.overview).not.toHaveBeenCalled();
  });

  it("被服务端按身份拒绝时与没发过一样", async () => {
    useAccountStore.setState({ status: "loading", profile: null });
    admin.stats.overview.mockRejectedValue(new Error("403"));
    prefetchAdminColdStart();
    await ensureQuery(adminQueries.overview());
    expect(readQuery(overviewKey)).toMatchObject({ data: null, error: null });
  });
});
