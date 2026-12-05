import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountProfile } from "@bakagame/shared";
import { setCloudSyncEnabled } from "@/lib/CloudSyncPreference";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useAccountBootstrap } from "./UseAccountBootstrap";

const { startCloudSync, stopCloudSync } = vi.hoisted(() => {
  const stopCloudSync = vi.fn();
  return { startCloudSync: vi.fn(() => stopCloudSync), stopCloudSync };
});

vi.mock("@/lib/CloudSync", () => ({ startCloudSync }));

vi.mock("@/lib/VisitReport", () => ({
  reportVisit: vi.fn(),
  visitSection: () => "home",
}));

const initialAccountState = useAccountStore.getState();

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;

afterEach(() => {
  useAccountStore.setState(initialAccountState, true);
  startCloudSync.mockClear();
  stopCloudSync.mockClear();
});

describe("useAccountBootstrap cloud sync switch", () => {
  it("关闭后不启动同步，重新开启才启动，再关闭立即停止", async () => {
    setCloudSyncEnabled(false);
    useAccountStore.setState({
      status: "signedIn",
      profile: { id: "user-1" } as AccountProfile,
      load: vi.fn(async () => {}),
    });

    renderHook(() => useAccountBootstrap(), { wrapper });
    expect(startCloudSync).not.toHaveBeenCalled();

    act(() => setCloudSyncEnabled(true));
    await waitFor(() => expect(startCloudSync).toHaveBeenCalledTimes(1));
    expect(startCloudSync).toHaveBeenCalledWith("user-1");
    expect(stopCloudSync).not.toHaveBeenCalled();

    act(() => setCloudSyncEnabled(false));
    expect(stopCloudSync).toHaveBeenCalledTimes(1);
  });
  it("懒加载完成前退出，不会为旧账号启动同步", async () => {
    setCloudSyncEnabled(true);
    useAccountStore.setState({
      status: "signedIn",
      profile: { id: "old-user" } as AccountProfile,
      load: vi.fn(async () => {}),
    });

    const { unmount } = renderHook(() => useAccountBootstrap(), { wrapper });
    unmount();
    await act(() => vi.dynamicImportSettled());
    expect(startCloudSync).not.toHaveBeenCalled();
  });
});
