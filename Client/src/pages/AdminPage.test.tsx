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

/** 每个标签的名字、面板标题与它首屏用到的接口。 */
const PANELS: Record<
  AdminTab,
  { tab: string; heading: RegExp; request: ReturnType<typeof vi.fn> }
> = {
  overview: { tab: "概览", heading: /^站点概览/, request: admin.stats.overview },
  rooms: { tab: "房间", heading: /^实时房间/, request: admin.rooms.list },
  games: { tab: "对局", heading: /^对局记录/, request: admin.games.list },
  users: { tab: "用户", heading: /^用户/, request: admin.users.list },
  feedback: { tab: "反馈", heading: /^反馈/, request: admin.feedback.list },
  anticheat: { tab: "反作弊复核", heading: /^反作弊复核/, request: admin.antiCheat.list },
  statusEvents: { tab: "状态事件", heading: /^状态事件/, request: admin.statusEvents.list },
  runtime: { tab: "运行期旋钮", heading: /^运行期旋钮/, request: admin.settings.list },
  bangumi: { tab: "Bangumi 镜像", heading: /^Bangumi 镜像/, request: admin.bangumiMirror.status },
  audit: { tab: "审计", heading: /^审计日志/, request: admin.audit.list },
};
const tabOf = (key: AdminTab) => screen.getByRole("tab", { name: PANELS[key].tab });
const headingOf = (key: AdminTab) =>
  screen.findByRole("heading", { level: 2, name: PANELS[key].heading });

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
    await events.type(await screen.findByLabelText("搜索"), "ali");
    const next = deferred<{ items: []; total: number }>();
    admin.users.list.mockReturnValue(next.promise);
    act(() => signIn("admin", "u-admin-2"));
    expect(screen.queryByRole("button", { name: /Alice/ })).toBeNull();
    expect(screen.getByLabelText("搜索")).toHaveValue("");
    await act(async () => next.resolve({ items: [], total: 0 }));
    expect(await screen.findByText("没有符合条件的用户")).toBeInTheDocument();
  });
});

describe("标签之间来回切", () => {
  it("切回看过的标签不重新请求，筛选、翻到的页都还在", async () => {
    admin.users.list.mockResolvedValue({ items: [alice], total: 57 });
    const events = renderAdmin("/admin?tab=users");
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("21–40 / 57")).toBeInTheDocument();
    const calls = admin.users.list.mock.calls.length;

    await events.click(tabOf("rooms"));
    expect(await headingOf("rooms")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "用户列表" })).toBeNull();

    await events.click(tabOf("users"));
    expect(screen.getByRole("table", { name: "用户列表" })).toBeInTheDocument();
    expect(screen.getByText("21–40 / 57")).toBeInTheDocument();
    await settled();
    expect(admin.users.list.mock.calls.length).toBe(calls);
    expect(admin.rooms.list).toHaveBeenCalledTimes(1);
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
    const events = renderAdmin();
    await headingOf("overview");
    await events.click(tabOf("rooms"));
    await events.click(await screen.findByRole("button", { name: "关闭房间" }));
    const dialog = await screen.findByRole("dialog");
    await events.click(within(dialog).getByRole("button", { name: "关闭房间" }));
    await waitFor(() => expect(admin.rooms.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(admin.stats.overview).toHaveBeenCalledTimes(1);

    await events.click(tabOf("overview"));
    await waitFor(() => expect(admin.stats.overview).toHaveBeenCalledTimes(2));
  });

  it("开着弹窗时离开标签：弹窗跟着走，回来停在列表上", async () => {
    const events = renderAdmin();
    await headingOf("overview");
    // 概览里的「去复核」会留下历史记录，浏览器的后退键因此能在弹窗开着时切走标签。
    admin.antiCheat.list.mockResolvedValue({ items: [review], total: 1 });
    await events.click(await screen.findByRole("button", { name: "去复核" }));
    await events.click(await screen.findByRole("button", { name: "Bob" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    fireEvent.click(screen.getByText("后退"));
    expect(await headingOf("overview")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();

    await events.click(tabOf("anticheat"));
    expect(await screen.findByRole("table", { name: "复核队列" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("各标签各记滚动位置：切回来停在原处，第一次打开的从头看起", async () => {
    const events = renderAdmin("/admin?tab=users");
    await screen.findByRole("table", { name: "用户列表" });
    const scroller = screen.getByRole("main").parentElement as HTMLElement;
    scroller.scrollTop = 480;
    fireEvent.scroll(scroller);

    await events.click(tabOf("rooms"));
    await headingOf("rooms");
    expect(scroller.scrollTop).toBe(0);
    await events.click(tabOf("users"));
    await headingOf("users");
    expect(scroller.scrollTop).toBe(480);
  });

  it("概览显示待复核条数，点去复核切到反作弊标签", async () => {
    const events = renderAdmin();
    const label = await screen.findByText("反作弊待复核");
    expect(
      within(label.parentElement as HTMLElement).getByText(String(overview.antiCheatOpen))
    ).toBeInTheDocument();
    await events.click(screen.getByRole("button", { name: "去复核" }));
    // 标题旁带队列总数，accessible name 是「反作弊复核 3」，按前缀匹配。
    expect(await headingOf("anticheat")).toBeInTheDocument();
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
      expect(await screen.findByRole("tab", { name: "审计", selected: true })).toBeInTheDocument();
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
    expect(await screen.findByText("没有审计记录")).toBeInTheDocument();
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
    await screen.findByText("概览加载失败");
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
