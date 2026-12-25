import type { ReactElement, ReactNode } from "react";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { DataRouteObject } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_IDS, GAME_ROUTES } from "@bakagame/shared/values";
import { GAME_CLIENT } from "@/config/GameClient";

const captureClientException = vi.hoisted(() => vi.fn());
vi.mock("@/lib/Sentry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/Sentry")>()),
  captureClientException,
}));
vi.mock("framer-motion", () => ({
  MotionConfig: ({ children }: { children: ReactNode }) => children,
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
  motion: {
    div: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => (
      <div {...props}>{children}</div>
    ),
    span: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => (
      <span {...props}>{children}</span>
    ),
  },
}));
// 打开 /admin 会顺带问会话与概览，这里只看路由出口，不让请求真的发出去。
vi.mock("@/lib/Api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/Api")>()),
  api: {
    account: { me: async () => null },
    admin: { stats: { overview: () => Promise.reject(new Error("403")) } },
  },
}));
vi.mock("@/components/ui/Tooltip", () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/VersionUpdateNotice", () => ({ VersionUpdateNotice: () => null }));
vi.mock("@/layouts/RootLayout", async () => ({
  RootLayout: (await import("react-router")).Outlet,
}));
vi.mock("@/pages/LandingPage", () => ({ default: () => <h1>landing-page</h1> }));
vi.mock("@/pages/NotFoundPage", () => ({ default: () => <h1>not-found-page</h1> }));
vi.mock("@/layouts/SonGuessrLayout", async () => ({
  default: (await import("react-router")).Outlet,
}));
vi.mock("@/pages/SonGuessrRoomPage", () => ({
  default: ({ solo }: { solo?: boolean }) => <h1>{solo ? "song-solo-room" : "song-room"}</h1>,
}));
vi.mock("@/pages/StatusPage", () => ({
  default: () => {
    throw new Error("page-render-boom");
  },
}));
// 分块下载失败发生在浏览器的动态导入里：让 admin 页面模块加载即抛错来模拟（自愈重载由预加载失败事件
// 触发，见 ChunkRecovery 的用例；这里只看自愈之后仍然失败时的路由出口）。
vi.mock("@/pages/AdminPage", () => {
  throw new Error("Failed to fetch dynamically imported module: /a.js");
});

import { shellKey } from "../esa/shell-key.mjs";
import App from "./App";
import { createAppRouter } from "./AppRouter";

describe("路由错误出口", () => {
  let router: ReturnType<typeof createAppRouter> | undefined;
  const reload = vi.fn();

  beforeEach(() => {
    captureClientException.mockClear();
    reload.mockClear();
    window.sessionStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    router?.dispose();
    router = undefined;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const renderAt = (path: string) => {
    window.history.replaceState({}, "", path);
    router = createAppRouter();
    // 路由已按当前地址建好，再换掉 location 以便观察重载；jsdom 的 reload 不可直接监视。
    vi.stubGlobal("location", { ...window.location, reload });
    return render(<App router={router} />);
  };

  it("页面渲染抛错时上报并显示站内回退界面，而不是路由库默认报错页", async () => {
    renderAt("/status");

    expect(await screen.findByRole("button", { name: "刷新页面" })).toBeInTheDocument();
    expect(screen.queryByText(/Unexpected Application Error/i)).toBeNull();
    // 上报在回退界面挂载后的副作用里，按钮出现时未必已经执行。
    await waitFor(() =>
      expect(captureClientException).toHaveBeenCalledWith(
        expect.objectContaining({ message: "page-render-boom" })
      )
    );
  });

  it("分块加载失败（自愈之后仍失败）时显示站内回退界面并如实上报", async () => {
    renderAt("/admin");

    expect(await screen.findByRole("button", { name: "刷新页面" })).toBeInTheDocument();
    // 模块工厂抛出的错误被测试框架包了一层，原始错误在 cause 里。
    await waitFor(() =>
      expect(captureClientException).toHaveBeenCalledWith(
        expect.objectContaining({
          cause: expect.objectContaining({
            message: expect.stringContaining("Failed to fetch dynamically"),
          }),
        })
      )
    );
    // 路由层本身不再触发重载：自愈只在预加载失败事件里做。
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ["/songuessr/solo", "song-solo-room"],
    ["/songuessr/room/1234", "song-room"],
  ])("猜歌房间路由 %s 渲染对应的页面形态", async (path, text) => {
    renderAt(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  // 乱码地址静默跳回首页，等于告诉抓取器「这里有一张首页」（软 404）；要明说页面不存在，地址也留在原处。
  it("全局未知路径渲染页面不存在，不跳回首页", async () => {
    renderAt("/no-such-page");
    expect(await screen.findByText("not-found-page")).toBeInTheDocument();
    expect(screen.queryByText("landing-page")).toBeNull();
    expect(router?.state.location.pathname).toBe("/no-such-page");
  });
});

describe("玩法路由由登记表生成", () => {
  let router: ReturnType<typeof createAppRouter> | undefined;

  afterEach(() => {
    router?.dispose();
    router = undefined;
  });

  const childrenAtRoot = () => {
    window.history.replaceState({}, "", "/");
    router = createAppRouter();
    return router.routes[0]?.children ?? [];
  };

  const pathOf = (route: { index?: boolean; path?: string }) =>
    route.index === true ? "/" : route.path;

  it("三款按登记表顺序排在首页与站点页之间，站点页与旧入口的去向不变", () => {
    expect(childrenAtRoot().map(pathOf)).toEqual([
      "/",
      ...GAME_IDS.map((game) => GAME_ROUTES[game].base),
      "/admin",
      "/replay/:id",
      "/abouts",
      "/status",
      "/animecharguessr",
      "*",
    ]);
  });

  // 线上按地址表给页面外壳，没登记的直接回 404：漏了的页面在站内能进，刷新和转发出去的链接却说页面不存在。
  it("路由表里的每个地址，线上的外壳地址表都认得", () => {
    const addressesOf = (routes: DataRouteObject[], base = ""): string[] =>
      routes
        .filter(({ path }) => path !== "*")
        .flatMap(({ path = "", children = [] }) => {
          const address = path.startsWith("/") ? path : `${base}/${path}`;
          return [address.replace(/:\w+/g, "x1"), ...addressesOf(children, address)];
        });
    const addresses = addressesOf(childrenAtRoot());
    expect(addresses).toEqual(expect.arrayContaining(["/replay/x1", "/cee/room/x1"]));
    expect(addresses.filter((address) => shellKey(address) === null)).toEqual([]);
    for (const unknown of ["/replay", "/replay/x1/more", "/no-such-page"])
      expect(shellKey(unknown)).toBeNull();
  });

  it("每款的子路由就是登记表里的那几条，末位兜底退回本款大厅", () => {
    const children = childrenAtRoot();
    for (const game of GAME_IDS) {
      const route = children.find((child) => child.path === GAME_ROUTES[game].base);
      expect(typeof route?.lazy).toBe("function");
      expect(route?.children?.map(pathOf)).toEqual([...GAME_CLIENT[game].routes.map(pathOf), "*"]);
      const fallback = route?.children?.at(-1);
      expect(
        (fallback?.element as ReactElement<{ to: string; replace?: boolean }>).props
      ).toMatchObject({ to: GAME_ROUTES[game].base, replace: true });
    }
  });
});
