import { createElement } from "react";
import { act, render, renderHook, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { rememberTournamentLobby } from "@/lib/tournament/Lobby";
import {
  SHELL_BACK_CHANGE_EVENT,
  SHELL_BACK_EVENT,
  SHELL_BACK_NAVIGATE_EVENT,
  SHELL_BACK_PROBE_EVENT,
  useShellBack,
  useShellParentBack,
} from "./UseShellBack";

const pressBack = () => {
  const event = new CustomEvent(SHELL_BACK_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event;
};

const probe = () => {
  const event = new CustomEvent(SHELL_BACK_PROBE_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("useShellBack", () => {
  it("接手返回：回调执行并取消事件，壳据此不再后退", () => {
    const onBack = vi.fn();
    renderHook(() => useShellBack(onBack));
    const event = pressBack();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("停用或卸载后不接手，返回照常往上一页走", () => {
    const onBack = vi.fn();
    const { rerender, unmount } = renderHook(({ enabled }) => useShellBack(onBack, enabled), {
      initialProps: { enabled: false },
    });
    expect(pressBack().defaultPrevented).toBe(false);
    rerender({ enabled: true });
    expect(pressBack().defaultPrevented).toBe(true);
    unmount();
    expect(pressBack().defaultPrevented).toBe(false);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("同一次返回只交给一个接手方", () => {
    const first = vi.fn();
    const second = vi.fn();
    renderHook(() => useShellBack(first));
    renderHook(() => useShellBack(second));
    pressBack();
    expect(first.mock.calls.length + second.mock.calls.length).toBe(1);
  });

  it("询问只回答会不会接手，不执行回调", () => {
    const onBack = vi.fn();
    const { rerender, unmount } = renderHook(({ enabled }) => useShellBack(onBack, enabled), {
      initialProps: { enabled: true },
    });
    expect(probe()).toBe(true);
    expect(onBack).not.toHaveBeenCalled();
    rerender({ enabled: false });
    expect(probe()).toBe(false);
    rerender({ enabled: true });
    unmount();
    expect(probe()).toBe(false);
  });

  it("挂上与撤下接手方时提醒壳重新询问", () => {
    const changes = vi.fn();
    window.addEventListener(SHELL_BACK_CHANGE_EVENT, changes);
    try {
      const { rerender, unmount } = renderHook(({ enabled }) => useShellBack(vi.fn(), enabled), {
        initialProps: { enabled: false },
      });
      expect(changes).not.toHaveBeenCalled();
      rerender({ enabled: true });
      expect(changes).toHaveBeenCalledTimes(1);
      unmount();
      expect(changes).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener(SHELL_BACK_CHANGE_EVENT, changes);
    }
  });
});

function ParentBackHost() {
  useShellParentBack();
  return null;
}

describe("useShellParentBack", () => {
  it("监听默认导航事件跳回上级页面，且不响应 probe", async () => {
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/cee/tournament/ABCD/match/M1"] },
        createElement(ParentBackHost),
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: "/cee/tournament/ABCD/match/M1",
            element: createElement("p", null, "对局页"),
          }),
          createElement(Route, {
            path: "/cee/tournament/ABCD/bracket",
            element: createElement("p", null, "赛事对阵图"),
          })
        )
      )
    );
    expect(probe()).toBe(false);
    const navEvent = new CustomEvent(SHELL_BACK_NAVIGATE_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(navEvent);
    });
    expect(navEvent.defaultPrevented).toBe(true);
    expect(await screen.findByText("赛事对阵图")).toBeInTheDocument();
  });

  it("在首页不拦截导航事件", () => {
    render(createElement(MemoryRouter, { initialEntries: ["/"] }, createElement(ParentBackHost)));
    const navEvent = new CustomEvent(SHELL_BACK_NAVIGATE_EVENT, { cancelable: true });
    window.dispatchEvent(navEvent);
    expect(navEvent.defaultPrevented).toBe(false);
  });

  it("从非默认大厅页签进入赛事后按系统返回回到原页签", async () => {
    rememberTournamentLobby("finished");
    try {
      const {
        MemoryRouter: Router,
        Route: R,
        Routes: Rs,
        useLocation,
      } = await import("react-router");
      function Where() {
        const location = useLocation();
        return createElement(
          "output",
          { "data-testid": "where" },
          location.pathname + location.search
        );
      }
      render(
        createElement(
          Router,
          { initialEntries: ["/cee/tournament/ABCD"] },
          createElement(ParentBackHost),
          createElement(Where),
          createElement(
            Rs,
            null,
            createElement(R, {
              path: "/cee/tournament/ABCD",
              element: createElement("p", null, "赛事页"),
            }),
            createElement(R, { path: "/cee/tournament", element: createElement("p", null, "大厅") })
          )
        )
      );
      const navEvent = new CustomEvent(SHELL_BACK_NAVIGATE_EVENT, { cancelable: true });
      act(() => {
        window.dispatchEvent(navEvent);
      });
      expect(navEvent.defaultPrevented).toBe(true);
      expect(await screen.findByText("大厅")).toBeInTheDocument();
      expect(screen.getByTestId("where")).toHaveTextContent("/cee/tournament?tab=finished");
    } finally {
      rememberTournamentLobby("running");
    }
  });
});
