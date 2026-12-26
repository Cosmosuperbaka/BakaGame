import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerRestartOverlay, SERVER_RESTART_SLOW_MS } from "./ServerRestartOverlay";

afterEach(() => {
  vi.useRealTimers();
});

describe("ServerRestartOverlay", () => {
  it("phase 为空时不挂载任何对话框", () => {
    render(<ServerRestartOverlay phase={null} connected={false} inRoom onGoHome={() => {}} />);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("按房内与大厅、等待与恢复显示对应文案", () => {
    const view = render(
      <ServerRestartOverlay phase="waiting" connected inRoom onGoHome={() => {}} />
    );
    expect(screen.getByRole("alertdialog", { name: "服务器正在重启" })).toHaveAttribute(
      "aria-busy",
      "true"
    );
    expect(screen.getByText(/对局状态已自动保存/)).toBeInTheDocument();
    expect(screen.getByText("正在保存状态并等待服务重启…")).toBeInTheDocument();

    view.rerender(
      <ServerRestartOverlay phase="waiting" connected={false} inRoom onGoHome={() => {}} />
    );
    expect(screen.getByText("等待服务重新上线…")).toBeInTheDocument();

    view.rerender(<ServerRestartOverlay phase="restoring" connected inRoom onGoHome={() => {}} />);
    expect(screen.getByRole("alertdialog", { name: "正在恢复房间" })).toBeInTheDocument();
    expect(screen.getByText("已重新连接，马上回来…")).toBeInTheDocument();

    view.rerender(
      <ServerRestartOverlay phase="waiting" connected={false} inRoom={false} onGoHome={() => {}} />
    );
    expect(screen.getByText(/重启通常只需几秒钟/)).toBeInTheDocument();

    view.rerender(
      <ServerRestartOverlay phase="restoring" connected inRoom={false} onGoHome={() => {}} />
    );
    expect(screen.getByRole("alertdialog", { name: "正在恢复连接" })).toBeInTheDocument();
  });

  it("禁止通过 Esc 或点击遮罩关闭", () => {
    render(<ServerRestartOverlay phase="waiting" connected={false} inRoom onGoHome={() => {}} />);
    const dialog = screen.getByRole("alertdialog", { name: "服务器正在重启" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(dialog).toBeInTheDocument();
    const overlay = dialog.previousElementSibling;
    if (overlay) fireEvent.pointerDown(overlay);
    expect(screen.getByRole("alertdialog", { name: "服务器正在重启" })).toBeInTheDocument();
  });

  it("超过等待阈值后展开兜底入口，刷新与返回首页按钮触发回调，phase 归空后撤下", async () => {
    vi.useFakeTimers();
    const onReload = vi.fn();
    const onGoHome = vi.fn();
    const view = render(
      <ServerRestartOverlay
        phase="waiting"
        connected={false}
        inRoom
        onGoHome={onGoHome}
        onReload={onReload}
      />
    );

    expect(screen.queryByRole("button", { name: "刷新页面" })).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(SERVER_RESTART_SLOW_MS - 1);
    });
    expect(screen.queryByRole("button", { name: "刷新页面" })).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    fireEvent.click(screen.getByRole("button", { name: "刷新页面" }));
    fireEvent.click(screen.getByRole("button", { name: "返回首页" }));
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(onGoHome).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
    view.rerender(
      <ServerRestartOverlay phase={null} connected inRoom onGoHome={onGoHome} onReload={onReload} />
    );
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });
});
