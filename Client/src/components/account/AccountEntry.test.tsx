import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prefetchAdminPage } from "@/config/AdminClient";
import { STORY_PROFILE } from "@/stories/fixtures/Account";
import { useAccountStore } from "@/stores/UseAccountStore";
import { AccountButton, AccountDialogs, MatchHistoryButton } from "./AccountEntry";

vi.mock("@/config/AdminClient", () => ({ prefetchAdminPage: vi.fn() }));
const listReplays = vi.hoisted(() => vi.fn(async () => ({ items: [], total: 0 })));
vi.mock("@/lib/Api", async (actual) => ({
  ...(await actual<typeof import("@/lib/Api")>()),
  api: { replays: { list: listReplays } },
}));

const signOut = vi.fn<() => Promise<void>>();
const originalSignOut = useAccountStore.getState().signOut;

beforeEach(() => {
  listReplays.mockClear();
  useAccountStore.setState({ status: "signedIn", profile: STORY_PROFILE, signOut });
});

afterEach(() => {
  useAccountStore.setState({ status: "loading", profile: null, signOut: originalSignOut });
  signOut.mockReset();
});

const openMenu = async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <AccountButton />
    </MemoryRouter>
  );
  await user.click(screen.getByRole("button", { name: /账号菜单/ }));
  return user;
};

describe("账号菜单", () => {
  it("管理员悬停或聚焦后台入口就提前取，只是打开菜单不取", async () => {
    useAccountStore.setState({ profile: { ...STORY_PROFILE, role: "admin" } });
    await openMenu();
    const entry = await screen.findByRole("button", { name: "管理后台" });
    expect(prefetchAdminPage).not.toHaveBeenCalled();
    fireEvent.pointerEnter(entry);
    expect(prefetchAdminPage).toHaveBeenCalledTimes(1);
    fireEvent.focus(entry);
    expect(prefetchAdminPage).toHaveBeenCalledTimes(2);
  });

  it("普通用户没有后台入口", async () => {
    await openMenu();
    expect(await screen.findByRole("button", { name: "退出登录" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "管理后台" })).toBeNull();
  });

  it("退出登录失败时菜单里给出提示，按钮恢复可点，重试成功后提示消失", async () => {
    signOut.mockRejectedValueOnce(new Error("network"));
    const user = await openMenu();

    await user.click(await screen.findByRole("button", { name: "退出登录" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("退出登录失败");
    expect(screen.getByRole("button", { name: "退出登录" })).toBeEnabled();

    signOut.mockResolvedValueOnce();
    await user.click(screen.getByRole("button", { name: "退出登录" }));
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("大厅我的对局入口", () => {
  it("游客与加载中不渲染，已登录点击后打开弹窗并默认筛选对应游戏", async () => {
    useAccountStore.setState({ status: "guest", profile: null });
    render(
      <MemoryRouter>
        <MatchHistoryButton game="song" />
        <AccountDialogs />
      </MemoryRouter>
    );
    expect(screen.queryByRole("button", { name: "我的对局" })).toBeNull();

    act(() => useAccountStore.setState({ status: "loading", profile: null }));
    expect(screen.queryByRole("button", { name: "我的对局" })).toBeNull();

    act(() => useAccountStore.setState({ status: "signedIn", profile: STORY_PROFILE }));
    fireEvent.click(screen.getByRole("button", { name: "我的对局" }));
    const dialog = await screen.findByRole("dialog", { name: "我的对局" });
    expect(within(dialog).getByRole("button", { name: "猜歌" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(listReplays).toHaveBeenCalledWith(
      { game: "song", limit: 20, offset: 0 },
      expect.anything()
    );
  });
});
