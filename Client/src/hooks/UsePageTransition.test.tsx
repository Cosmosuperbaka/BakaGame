import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense, lazy } from "react";
import { MemoryRouter, Outlet, createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import {
  PageBuildChanged,
  usePageLinkClick,
  usePageNavigate,
  usePageTransitionDirection,
  usePageTransitionEnds,
  useSharedElementName,
} from "./UsePageTransition";

/** 浏览器拍快照那一刻的状态：旧页在调用 startViewTransition 时、新页在更新回调完成时。 */
interface Capture {
  direction: string | undefined;
  transition: string | undefined;
  names: Record<string, string | null>;
}

const nameOf = (node: HTMLElement) => node.style.viewTransitionName || null;

function snapshot(): Capture {
  const names: Record<string, string | null> = {};
  for (const node of document.querySelectorAll<HTMLElement>("[data-shared]"))
    names[node.dataset.shared!] = nameOf(node);
  return {
    direction: document.documentElement.dataset.pageDirection,
    transition: document.documentElement.dataset.pageTransition,
    names,
  };
}

function stubViewTransition() {
  const captures: { old?: Capture; new?: Capture } = {};
  const start = vi.fn((update: () => unknown) => {
    captures.old = snapshot();
    const done = Promise.resolve()
      .then(update)
      .then(() => {
        captures.new = snapshot();
      });
    return { finished: done, ready: done, updateCallbackDone: done, skipTransition: vi.fn() };
  });
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  return { start, captures };
}

function Shared({
  id,
  partner,
}: {
  id: string;
  partner?: string | ((pathname: string) => boolean) | false;
}) {
  const name = useSharedElementName("title", partner);
  return <span data-shared={id} style={{ viewTransitionName: name }} />;
}

function Frame({ children }: { children: React.ReactNode }) {
  usePageTransitionDirection();
  return <>{children}</>;
}

function Go({ to, label }: { to: string; label: string }) {
  const navigate = usePageNavigate();
  return (
    <button type="button" onClick={() => void navigate(to)}>
      {label}
    </button>
  );
}

function renderRouter(initial: string) {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <Frame>
            <p>landing</p>
            <Shared id="card-a" partner="/a" />
            <Shared id="card-b" partner="/b" />
            <Shared id="card-pred" partner={(path) => path.startsWith("/a/")} />
            <Go to="/a" label="进入 A" />
            <Go to="/a/sub" label="进入 A 子页" />
            <Go to="/abouts" label="打开关于项目" />
            <Go to="/abouts/changelog" label="打开更新日志" />
          </Frame>
        ),
      },
      {
        path: "/a",
        element: (
          <Frame>
            <p>lobby-a</p>
            <Shared id="lobby-title" partner="/" />
            <Go to="/" label="返回主页" />
          </Frame>
        ),
      },
      {
        path: "/a/sub",
        element: (
          <Frame>
            <p>sub-a</p>
            <Shared id="sub-title" partner="/" />
            <Go to="/" label="从子页返回" />
          </Frame>
        ),
      },
      {
        path: "/abouts/changelog",
        element: (
          <Frame>
            <p>changelog</p>
          </Frame>
        ),
      },
      {
        path: "/abouts",
        element: (
          <Frame>
            <p>credits</p>
            <Go to="/" label="离开关于项目" />
          </Frame>
        ),
      },
    ],
    { initialEntries: [initial] }
  );
  render(<App router={router} />);
}

afterEach(() => {
  delete (document as { startViewTransition?: unknown }).startViewTransition;
  delete document.documentElement.dataset.pageDirection;
  delete document.documentElement.dataset.pageTransition;
});

describe("usePageNavigate", () => {
  it("退出房间后大厅子组件尚未到达，先提交加载画面并结束原生过渡", async () => {
    const { captures } = stubViewTransition();
    let finish!: () => void;
    const Lobby = lazy(
      () =>
        new Promise<{ default: () => React.ReactNode }>((resolve) => {
          finish = () => resolve({ default: () => <p>大厅已就绪</p> });
        })
    );
    const router = createMemoryRouter(
      [
        {
          element: (
            <Frame>
              <Suspense fallback={<p>大厅加载中</p>}>
                <Outlet />
              </Suspense>
            </Frame>
          ),
          children: [
            { path: "/cee/room/1234", element: <Go to="/cee" label="退出房间" /> },
            { path: "/cee", element: <Lobby /> },
          ],
        },
      ],
      { initialEntries: ["/cee/room/1234"] }
    );
    render(<App router={router} />);
    await userEvent.click(screen.getByRole("button", { name: "退出房间" }));
    try {
      await waitFor(() => expect(captures.new?.direction).toBe("back"));
      expect(screen.getByText("大厅加载中")).toBeInTheDocument();
    } finally {
      finish();
    }
    expect(await screen.findByText("大厅已就绪")).toBeInTheDocument();
  });

  it("前进到更深一层：方向为 forward，两页只给另一端是本次过渡的候选命名", async () => {
    const { start, captures } = stubViewTransition();
    renderRouter("/");

    await userEvent.click(screen.getByRole("button", { name: "进入 A" }));
    expect(await screen.findByText("lobby-a")).toBeInTheDocument();
    await waitFor(() => expect(captures.new).toBeDefined());

    expect(start).toHaveBeenCalledTimes(1);
    // 旧页：去往 /a 的卡片命名，另一张卡片不命名，免得重名或在不相干的过渡里单独淡出。
    expect(captures.old).toEqual({
      direction: "forward",
      transition: undefined,
      names: { "card-a": "title", "card-b": null, "card-pred": null },
    });
    // 新页：大厅标题与之同名，两者读作同一个元素。
    expect(captures.new).toEqual({
      direction: "forward",
      transition: undefined,
      names: { "lobby-title": "title" },
    });
  });

  it("关于项目页双方都带 credits 形态，方向告诉 CSS 该升起还是落回", async () => {
    const { captures } = stubViewTransition();
    renderRouter("/");

    await userEvent.click(screen.getByRole("button", { name: "打开关于项目" }));
    expect(await screen.findByText("credits")).toBeInTheDocument();
    await waitFor(() => expect(captures.new).toBeDefined());

    expect(captures.old).toMatchObject({ direction: "forward", transition: "credits" });
    expect(captures.new).toMatchObject({ direction: "forward", transition: "credits" });
  });

  it("直达关于页的独立标签地址（版本号入口）也走 credits 形态", async () => {
    const { captures } = stubViewTransition();
    renderRouter("/");

    await userEvent.click(screen.getByRole("button", { name: "打开更新日志" }));
    expect(await screen.findByText("changelog")).toBeInTheDocument();
    await waitFor(() => expect(captures.new).toBeDefined());

    expect(captures.old).toMatchObject({ direction: "forward", transition: "credits" });
    expect(captures.new).toMatchObject({ direction: "forward", transition: "credits" });
  });

  it("离开关于项目页：方向为 back，过渡结束后撤掉形态标记", async () => {
    const { captures } = stubViewTransition();
    renderRouter("/abouts");

    await userEvent.click(screen.getByRole("button", { name: "离开关于项目" }));
    expect(await screen.findByText("landing")).toBeInTheDocument();
    await waitFor(() => expect(captures.new).toBeDefined());

    expect(captures.old).toMatchObject({ direction: "back", transition: "credits" });
    expect(captures.new).toMatchObject({ direction: "back", transition: "credits" });
    await waitFor(() => expect(document.documentElement.dataset.pageTransition).toBeUndefined());
  });

  it("回到更浅一层：方向为 back，过渡结束后撤掉方向与命名", async () => {
    const { captures } = stubViewTransition();
    renderRouter("/a");

    await userEvent.click(screen.getByRole("button", { name: "返回主页" }));
    expect(await screen.findByText("landing")).toBeInTheDocument();
    await waitFor(() => expect(captures.new).toBeDefined());

    expect(captures.old).toEqual({
      direction: "back",
      transition: undefined,
      names: { "lobby-title": "title" },
    });
    expect(captures.new).toEqual({
      direction: "back",
      transition: undefined,
      names: { "card-a": "title", "card-b": null, "card-pred": null },
    });
    await waitFor(() => expect(document.documentElement.dataset.pageDirection).toBeUndefined());
    expect(snapshot().names).toEqual({ "card-a": null, "card-b": null, "card-pred": null });
  });

  it("partner 支持谓词函数，从子路径返回时仍准确配对共享元素", async () => {
    const { captures } = stubViewTransition();
    renderRouter("/a/sub");

    await userEvent.click(screen.getByRole("button", { name: "从子页返回" }));
    expect(await screen.findByText("landing")).toBeInTheDocument();
    await waitFor(() => expect(captures.new).toBeDefined());

    expect(captures.old).toEqual({
      direction: "back",
      transition: undefined,
      names: { "sub-title": "title" },
    });
    expect(captures.new).toEqual({
      direction: "back",
      transition: undefined,
      names: { "card-a": null, "card-b": null, "card-pred": "title" },
    });
  });

  it("不支持 View Transitions 的环境直接换页，不留方向标记", async () => {
    renderRouter("/");

    await userEvent.click(screen.getByRole("button", { name: "进入 A" }));
    expect(await screen.findByText("lobby-a")).toBeInTheDocument();
    expect(document.documentElement.dataset.pageDirection).toBeUndefined();
    expect(document.documentElement.dataset.pageTransition).toBeUndefined();
  });
});

describe("usePageTransitionEnds", () => {
  it("声明式路由（单元测试、Storybook）下不抛错，视为不在过渡中", () => {
    function Probe() {
      const ends = usePageTransitionEnds();
      return <p>{ends ? "transitioning" : "idle"}</p>;
    }
    render(
      <MemoryRouter>
        <Probe />
        <Shared id="solo" />
      </MemoryRouter>
    );
    expect(screen.getByText("idle")).toBeInTheDocument();
    expect(snapshot().names).toEqual({ solo: null });
  });
});

describe("usePageLinkClick", () => {
  function LinkProbe({ onNavigate }: { onNavigate?: () => boolean | void }) {
    const linkClick = usePageLinkClick();
    return (
      <a href="/cee" onClick={linkClick("/cee", onNavigate)}>
        去大厅
      </a>
    );
  }

  const renderProbe = (onNavigate?: () => boolean | void, changed = false) => {
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: (
            <PageBuildChanged value={changed}>
              <LinkProbe onNavigate={onNavigate} />
            </PageBuildChanged>
          ),
        },
        { path: "/cee", element: <h1>大厅</h1> },
      ],
      { initialEntries: ["/"] }
    );
    render(<App router={router} />);
    return router;
  };

  it("普通左键截下默认跳转，走站内导航", async () => {
    const router = renderProbe();
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    fireEvent(screen.getByRole("link", { name: "去大厅" }), event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(router.state.location.pathname).toBe("/cee"));
  });

  it.each([
    { online: true, allowed: true, native: true },
    { online: false, allowed: true, native: false },
    { online: true, allowed: false, native: false },
  ])(
    "发现新版本后按联网状态和页面许可选择导航 $online / $allowed",
    async ({ online, allowed, native }) => {
      const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
      try {
        const guard = vi.fn(() => allowed);
        const router = renderProbe(guard, true);
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
        fireEvent(screen.getByRole("link", { name: "去大厅" }), event);
        expect(guard).toHaveBeenCalledWith(online);
        expect(event.defaultPrevented).toBe(!native);
        await waitFor(() =>
          expect(router.state.location.pathname).toBe(allowed && !native ? "/cee" : "/")
        );
      } finally {
        connection.mockRestore();
      }
    }
  );

  // 中键与带修饰键的点击是「在新标签页打开」，交还浏览器按 href 处理。
  it.each([
    ["中键", { button: 1 }],
    ["Ctrl", { button: 0, ctrlKey: true }],
    ["Cmd", { button: 0, metaKey: true }],
    ["Shift", { button: 0, shiftKey: true }],
  ])("%s 点击不拦截、不站内导航", (_label, init) => {
    const router = renderProbe();
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
    fireEvent(screen.getByRole("link", { name: "去大厅" }), event);
    expect(event.defaultPrevented).toBe(false);
    expect(router.state.location.pathname).toBe("/");
  });

  it("onNavigate 返回 false 时只吞掉默认跳转，不导航", () => {
    const router = renderProbe(() => false);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    fireEvent(screen.getByRole("link", { name: "去大厅" }), event);
    expect(event.defaultPrevented).toBe(true);
    expect(router.state.location.pathname).toBe("/");
  });
});
