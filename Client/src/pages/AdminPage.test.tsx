import { admin, alice, overview, profile, review, runIdle, signIn } from "@/test/AdminKit";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_TABS, type AdminTab } from "@/lib/AdminQueries";
import { MIRROR_HEALTHY } from "@/stories/fixtures/BangumiMirror";
import { deferred } from "@/test/Deferred";
import { useAccountStore } from "@/stores/UseAccountStore";
import AdminPage from "./AdminPage";

/** 页面之外的导航：浏览器的后退键，与去别的页面。 */
function Browser() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => void navigate(-1)}>
        后退
      </button>
      <button type="button" onClick={() => void navigate("/")}>
        去首页
      </button>
    </>
  );
}

const renderAdmin = (path = "/admin") => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Browser />
      <Routes>
        <Route path="/" element={null} />
        <Route path="/admin" element={<AdminPage />} />
      </Routes>
    </MemoryRouter>
  );
  return userEvent.setup();
};

/** 每个标签的名字（面板标题与它相同）与首屏用到的接口。 */
const PANELS: Record<AdminTab, { name: string; request: ReturnType<typeof vi.fn> }> = {
  overview: { name: "概览", request: admin.stats.overview },
  rooms: { name: "房间", request: admin.rooms.list },
  games: { name: "对局", request: admin.games.list },
  tournaments: { name: "赛事", request: admin.tournaments.list },
  users: { name: "用户", request: admin.users.list },
  feedback: { name: "反馈", request: admin.feedback.list },
  anticheat: { name: "反作弊", request: admin.antiCheat.list },
  statusEvents: { name: "状态公告", request: admin.statusEvents.list },
  runtime: { name: "功能开关", request: admin.settings.list },
  bangumi: { name: "番剧数据", request: admin.bangumiMirror.status },
  audit: { name: "操作记录", request: admin.audit.list },
};
// 标签与标题后面都可能跟着数字，按开头认。
const named = (key: AdminTab) => new RegExp(`^${PANELS[key].name}`);
const tabOf = (key: AdminTab) => screen.getByRole("tab", { name: named(key) });
const headingOf = (key: AdminTab) => screen.findByRole("heading", { level: 2, name: named(key) });

/** 等眼下这一轮请求都回来。 */
const settled = () => act(async () => {});

beforeEach(() => {
  admin.bangumiMirror.status.mockResolvedValue(MIRROR_HEALTHY);
});

describe("门禁", () => {
  it("游客看到登录提示，普通用户看到无权限，都不请求后台接口", async () => {
    useAccountStore.setState({ status: "guest", profile: null });
    renderAdmin();
    expect(screen.getByRole("heading", { name: "请先登录" })).toBeInTheDocument();
    act(() => useAccountStore.setState({ status: "signedIn", profile: profile("user") }));
    expect(screen.getByRole("heading", { name: "没有访问权限" })).toBeInTheDocument();
    await runIdle();
    for (const { request } of Object.values(PANELS)) expect(request).not.toHaveBeenCalled();
  });

  it("管理员默认进入概览；认不出的 ?tab= 也回概览", async () => {
    renderAdmin("/admin?tab=nope");
    expect(await headingOf("overview")).toBeInTheDocument();
    expect(tabOf("overview")).toHaveAttribute("aria-selected", "true");
  });

  it.each(ADMIN_TABS)("?tab=%s 直接打开对应面板", async (key) => {
    renderAdmin(`/admin?tab=${key}`);
    expect(await headingOf(key)).toBeInTheDocument();
    expect(tabOf(key)).toHaveAttribute("aria-selected", "true");
  });

  it("换成另一位管理员登录：上一位的数据与打开过的标签都不留", async () => {
    const events = renderAdmin("/admin?tab=users");
    await events.type(await screen.findByLabelText("QQ 号或昵称"), "ali");
    const next = deferred<{ items: []; total: number }>();
    admin.users.list.mockReturnValue(next.promise);
    act(() => signIn("admin", "u-admin-2"));
    expect(screen.queryByRole("button", { name: /Alice/ })).toBeNull();
    expect(screen.getByLabelText("QQ 号或昵称")).toHaveValue("");
    await act(async () => next.resolve({ items: [], total: 0 }));
    expect(await screen.findByText("还没有用户")).toBeInTheDocument();
  });
});

describe("标签之间来回切", () => {
  it("切回看过的标签不重新请求，筛选、翻到的页都还在", async () => {
    admin.users.list.mockResolvedValue({ items: [alice], total: 57 });
    const events = renderAdmin("/admin?tab=users");
    await screen.findByRole("list", { name: "用户" });
    await events.click(screen.getByRole("radio", { name: "管理员" }));
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 21–40 条，共 57 条")).toBeInTheDocument();
    const calls = admin.users.list.mock.calls.length;

    await events.click(tabOf("rooms"));
    expect(await headingOf("rooms")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "用户" })).toBeNull();

    await events.click(tabOf("users"));
    expect(screen.getByRole("list", { name: "用户" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "管理员" })).toBeChecked();
    expect(screen.getByText("第 21–40 条，共 57 条")).toBeInTheDocument();
    await settled();
    expect(admin.users.list.mock.calls.length).toBe(calls);
    expect(admin.rooms.list).toHaveBeenCalledTimes(1);
  });

  it("从概览点进去的只看待处理，不沿用上次留下的筛选", async () => {
    const events = renderAdmin("/admin?tab=feedback&status=resolved");
    await headingOf("feedback");
    await events.click(tabOf("overview"));
    await events.click(await screen.findByRole("button", { name: /4\s*条反馈/ }));
    await headingOf("feedback");
    expect(screen.getByRole("radio", { name: "待处理" })).toBeChecked();
    expect(admin.feedback.list).toHaveBeenLastCalledWith({ status: "open", limit: 20, offset: 0 });
  });

  it("隔久了切回来：先看到旧数据，同时在后台换新", async () => {
    const events = renderAdmin("/admin?tab=users");
    await screen.findByRole("button", { name: /Alice/ });
    await events.click(tabOf("rooms"));
    await headingOf("rooms");

    const later = Date.now() + 10 * 60_000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    const next = deferred<{ items: (typeof alice)[]; total: number }>();
    admin.users.list.mockReturnValue(next.promise);
    await events.click(tabOf("users"));
    expect(screen.getByRole("button", { name: /Alice/ })).toBeInTheDocument();
    expect(admin.users.list).toHaveBeenCalledTimes(2);
    await act(async () => next.resolve({ items: [{ ...alice, name: "Carol" }], total: 1 }));
    expect(screen.getByRole("button", { name: /Carol/ })).toBeInTheDocument();
  });

  it("藏起来的标签不会自己刷新：写操作只让它变旧，回去时才重取", async () => {
    admin.rooms.close.mockResolvedValue({ ok: true });
    admin.rooms.list.mockResolvedValue([
      {
        game: "faker",
        roomId: "1234",
        name: "周末局",
        phase: "waiting",
        visibility: "public",
        hasPassword: false,
        hidden: false,
        roundNumber: 0,
        createdAt: "2026-10-13T00:00:00.000Z",
        lastActiveAt: "2026-10-13T00:05:00.000Z",
        players: [],
      },
    ]);
    const events = renderAdmin("/admin?tab=audit");
    await headingOf("audit");
    await events.click(tabOf("rooms"));
    await events.click(await screen.findByRole("button", { name: "关闭房间" }));
    const dialog = await screen.findByRole("dialog");
    await events.click(within(dialog).getByRole("button", { name: "关闭房间" }));
    await waitFor(() => expect(admin.rooms.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(admin.audit.list).toHaveBeenCalledTimes(1);

    await events.click(tabOf("audit"));
    await waitFor(() => expect(admin.audit.list).toHaveBeenCalledTimes(2));
  });

  it("导航上的待处理数跟着概览走：没读到就不写，处理掉一条就少一条", async () => {
    const first = deferred<typeof overview>();
    admin.stats.overview.mockReturnValue(first.promise);
    admin.antiCheat.list.mockResolvedValue({ items: [review], total: 1 });
    admin.antiCheat.history.mockResolvedValue({
      windowDays: 30,
      rounds: 1,
      avgGuesses: 4,
      firstGuessHits: 0,
      avgCv: null,
      maxScore: 4,
    });
    admin.antiCheat.setStatus.mockResolvedValue({ ok: true });
    const events = renderAdmin("/admin?tab=anticheat");
    expect(tabOf("anticheat")).toHaveAccessibleName("反作弊");
    await runIdle();
    await act(async () => first.resolve(overview));
    expect(tabOf("anticheat")).toHaveAccessibleName(/6\s*条待处理/);
    expect(tabOf("feedback")).toHaveAccessibleName(/4\s*条待处理/);

    admin.stats.overview.mockResolvedValue({ ...overview, antiCheatOpen: 0 });
    await events.click(await screen.findByRole("button", { name: /Bob/ }));
    await events.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "放行" })
    );
    await waitFor(() => expect(tabOf("anticheat")).toHaveAccessibleName("反作弊"));
  });

  it("概览换了天数再刷新：导航与概览上的待处理数仍是同一个数", async () => {
    const events = renderAdmin();
    await headingOf("overview");
    await events.click(screen.getByRole("radio", { name: "30 天" }));
    await waitFor(() => expect(admin.stats.overview).toHaveBeenLastCalledWith({ days: 30 }));
    await settled();
    admin.stats.overview.mockResolvedValue({ ...overview, antiCheatOpen: 9 });
    await events.click(screen.getByRole("button", { name: "刷新" }));
    expect(await screen.findByRole("button", { name: /9\s*条可疑记录/ })).toBeInTheDocument();
    expect(tabOf("anticheat")).toHaveAccessibleName(/9\s*条待处理/);
  });

  it("开着弹窗时离开标签：弹窗跟着走，回来停在列表上", async () => {
    const events = renderAdmin();
    await headingOf("overview");
    // 从概览点过去会留下历史记录，浏览器的后退键因此能在弹窗开着时切走标签。
    admin.antiCheat.list.mockResolvedValue({ items: [review], total: 1 });
    await events.click(await screen.findByRole("button", { name: /6\s*条可疑记录/ }));
    await events.click(await screen.findByRole("button", { name: /Bob/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    fireEvent.click(screen.getByText("后退"));
    expect(await headingOf("overview")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();

    await events.click(tabOf("anticheat"));
    expect(await screen.findByRole("list", { name: "可疑记录" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("各标签各记滚动位置：切回来停在原处，第一次打开的从头看起", async () => {
    const events = renderAdmin("/admin?tab=users");
    await screen.findByRole("list", { name: "用户" });
    // 页面最外层就是滚动容器。
    const main = screen.getByRole("main");
    let scroller = main;
    while (scroller.parentElement?.parentElement !== document.body)
      scroller = scroller.parentElement as HTMLElement;
    scroller.scrollTop = 480;
    fireEvent.scroll(scroller);

    await events.click(tabOf("rooms"));
    await headingOf("rooms");
    expect(scroller.scrollTop).toBe(0);
    await events.click(tabOf("users"));
    await headingOf("users");
    expect(scroller.scrollTop).toBe(480);
  });

  it("窄屏标签栏横滑时，直链进入的当前标签被挪进可见范围", async () => {
    // jsdom 没有布局：只给标签栏滚动容器与当前标签各一个矩形，其余元素都是零矩形。
    const rect = (left: number, right: number) =>
      ({
        left,
        right,
        top: 0,
        bottom: 40,
        width: right - left,
        height: 40,
        x: left,
        y: 0,
      }) as DOMRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute("role") === "tab" && this.dataset.state === "active")
          return rect(600, 640);
        if (this.querySelector(':scope > [role="tablist"]')) return rect(0, 340);
        return rect(0, 0);
      });
    try {
      renderAdmin("/admin?tab=audit");
      expect(
        await screen.findByRole("tab", { name: "操作记录", selected: true })
      ).toBeInTheDocument();
      const scroller = screen.getByRole("tablist").parentElement as HTMLElement;
      // 640 - 340 + 32 的余量。
      expect(scroller.scrollLeft).toBe(332);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("提前取好", () => {
  it.each(ADMIN_TABS.filter((key) => key !== "overview"))(
    "指针移到 %s 上就取它的首屏，点开后面板直接用这份、不再请求",
    async (key) => {
      const events = renderAdmin();
      await headingOf("overview");
      const { request } = PANELS[key];
      expect(request).not.toHaveBeenCalled();
      fireEvent.pointerEnter(tabOf(key));
      expect(request).toHaveBeenCalledTimes(1);
      await settled();

      await events.click(tabOf(key));
      expect(await headingOf(key)).toBeInTheDocument();
      await settled();
      expect(request).toHaveBeenCalledTimes(1);
      expect(within(screen.getByRole("tabpanel")).queryByText("加载中")).toBeNull();
    }
  );

  it("键盘聚焦到标签上同样会取", async () => {
    renderAdmin();
    await headingOf("overview");
    fireEvent.focus(tabOf("audit"));
    expect(admin.audit.list).toHaveBeenCalledTimes(1);
  });

  it("预取失败不留痕：不报错，真正打开时重新请求", async () => {
    admin.audit.list.mockRejectedValueOnce(new Error("断网"));
    renderAdmin();
    await headingOf("overview");
    fireEvent.pointerEnter(tabOf("audit"));
    await settled();
    expect(screen.queryByRole("alert")).toBeNull();

    // 直接派发点击：userEvent 会先补一次 pointerenter，分不清是谁发的请求。
    fireEvent.mouseDown(tabOf("audit"));
    expect(await screen.findByText("还没有操作记录")).toBeInTheDocument();
    expect(admin.audit.list).toHaveBeenCalledTimes(2);
  });

  it("概览到手后趁空闲逐个取其余标签：一次一个，报错监控不在其列", async () => {
    const first = deferred<typeof overview>();
    const rooms = deferred<[]>();
    admin.stats.overview.mockReturnValue(first.promise);
    admin.rooms.list.mockReturnValue(rooms.promise);
    renderAdmin();
    await runIdle();
    // 概览还没到，别的都不动。
    expect(admin.rooms.list).not.toHaveBeenCalled();

    await act(async () => first.resolve(overview));
    // 概览自己也排在队里，它是新鲜的，这一次空闲不产生请求。
    await runIdle();
    expect(admin.stats.overview).toHaveBeenCalledTimes(1);
    await runIdle();
    expect(admin.rooms.list).toHaveBeenCalledTimes(1);

    // 房间还没回来，再空闲也不发下一个。
    await runIdle();
    expect(admin.games.list).not.toHaveBeenCalled();
    await act(async () => rooms.resolve([]));
    await runIdle();
    expect(admin.games.list).toHaveBeenCalledTimes(1);
    expect(admin.users.list).not.toHaveBeenCalled();

    for (let round = 0; round < ADMIN_TABS.length; round += 1) await runIdle();
    for (const { request } of Object.values(PANELS)) expect(request).toHaveBeenCalledTimes(1);
    // 报错监控只有概览面板自己读的那一次。
    expect(admin.stats.sentry).toHaveBeenCalledTimes(1);
  });

  it("直接打开别的标签：报错监控一次都不读，概览照样取好", async () => {
    renderAdmin("/admin?tab=users");
    await headingOf("users");
    for (let round = 0; round <= ADMIN_TABS.length; round += 1) await runIdle();
    expect(admin.stats.overview).toHaveBeenCalledTimes(1);
    expect(admin.audit.list).toHaveBeenCalledTimes(1);
    expect(admin.stats.sentry).not.toHaveBeenCalled();
  });

  it("概览读不出来时不再往下试", async () => {
    admin.stats.overview.mockRejectedValue(new Error("断网"));
    renderAdmin();
    await screen.findByText("概览没有读出来");
    await runIdle();
    expect(admin.rooms.list).not.toHaveBeenCalled();
  });

  it("离开后台就停下，剩下的不再取", async () => {
    renderAdmin();
    await headingOf("overview");
    await runIdle();
    fireEvent.click(screen.getByText("去首页"));
    expect(screen.queryByRole("tablist")).toBeNull();
    for (let round = 0; round < 3; round += 1) await runIdle();
    expect(admin.rooms.list).not.toHaveBeenCalled();
  });
});
